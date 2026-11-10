"""Job manager: one spawned worker process per job (ADR 0007, "Jobs").

- Each job runs in its own process, started with ``multiprocessing`` in spawn mode.
- The worker reports progress through a per-job queue. A queue is never reused: it is
  created with the job and closed when the job ends, killed or not.
- Each job has a time limit (default 600 s). ``cancel`` terminates the process.
- At most ``max_concurrent`` jobs run at once (default ``max(1, physical cores // 4)``);
  the rest wait in a FIFO queue. Each worker gets ``max(1, physical cores // max_concurrent)``
  OpenMP threads, so that concurrent jobs together use about one thread per physical core.
- Orphan protection: the worker watches its parent process (pid plus creation time) once a
  second and exits with code 3 when the parent is gone, for example after the server was
  killed without a graceful shutdown.
- Finished jobs are kept in memory, at most ``max_jobs`` (default 50); the oldest finished
  job is evicted first. Nothing is written to disk.

Worker contract. The worker target is named as ``"module:function"`` and is imported in the
child only after ``OMP_NUM_THREADS`` has been set, so PySCF sees the thread count. It is
called as ``target(request, progress)`` and returns ``(result, wavefunction)``:

- ``request`` is the validated JobRequest as a plain dict (see ``api.JobRequest``).
- ``progress`` is a callable taking a dict and/or keyword fields, for example
  ``progress(stage="scf", cycle=3, energy_hartree=-76.02)``. ``stage`` should always be given.
- ``result`` is the ComputeResult dict (``"schema": "quantumblocks/compute-result/1"``).
- ``wavefunction`` is any picklable object, or None. It stays in the server process and is
  passed to ``orbitals.orbital_grid`` for ``POST /jobs/{id}/orbital-grid``.

The default target is ``quantumblocks_compute.runner:run_job``.
"""

from __future__ import annotations

import importlib
import itertools
import math
import multiprocessing
import os
import queue as queue_module
import threading
import time
import traceback
import uuid
from collections import OrderedDict, deque
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from quantumblocks_compute import __version__
from quantumblocks_compute.environment import default_max_concurrent_jobs, package_versions, worker_threads_for

RESULT_SCHEMA = "quantumblocks/compute-result/1"
DEFAULT_TARGET = "quantumblocks_compute.runner:run_job"
DEFAULT_TIME_LIMIT_S = 600.0
DEFAULT_MAX_JOBS = 50
MAX_EVENTS_PER_JOB = 500  # oldest progress events beyond this are dropped (SCF cycles add up)
JOIN_TIMEOUT_S = 5.0
PARENT_CHECK_INTERVAL_S = 1.0
ORPHAN_EXIT_CODE = 3

# Job states. "queued" and "running" are active; the others are final.
QUEUED, RUNNING, DONE, FAILED, TIMEOUT, CANCELLED = (
    "queued", "running", "done", "failed", "timeout", "cancelled",
)
ACTIVE_STATES = frozenset({QUEUED, RUNNING})


class JobNotFound(KeyError):
    """No job with this id (never submitted, or evicted)."""


class JobConflict(RuntimeError):
    """The job is not in a state that allows the operation."""


# ---------------------------------------------------------------------------------------------
# Child process side


def _resolve_target(target: str):
    module_name, _, attribute = target.partition(":")
    if not module_name or not attribute:
        raise ValueError(f"worker target must be 'module:function', got {target!r}")
    return getattr(importlib.import_module(module_name), attribute)


def _parent_alive(pid: int, create_time: float | None) -> bool:
    """Whether the process ``pid`` still exists and is the same process (same creation time)."""
    import psutil

    try:
        if not psutil.pid_exists(pid):
            return False
        if create_time is None:
            return True
        return abs(psutil.Process(pid).create_time() - create_time) < 1e-3
    except (psutil.NoSuchProcess, psutil.AccessDenied, ProcessLookupError):
        return False


def _process_create_time(pid: int) -> float | None:
    import psutil

    try:
        return psutil.Process(pid).create_time()
    except (psutil.NoSuchProcess, psutil.AccessDenied):
        return None


def start_parent_watchdog(
    parent_pid: int, parent_create_time: float | None, interval_s: float = PARENT_CHECK_INTERVAL_S
) -> threading.Thread:
    """Daemon thread that ends this process with ``os._exit(3)`` once the parent is gone.

    A worker is a daemon child of the server, but daemon children are only cleaned up when the
    server exits normally. When the server is killed (task manager, crash), the worker would
    keep computing as an orphan; this check ends it within about ``interval_s``.
    """

    def watch() -> None:
        while True:
            time.sleep(interval_s)
            if not _parent_alive(parent_pid, parent_create_time):
                os._exit(ORPHAN_EXIT_CODE)

    thread = threading.Thread(target=watch, name="quantumblocks-parent-watchdog", daemon=True)
    thread.start()
    return thread


def _worker_main(
    target: str,
    request: dict,
    channel,
    threads: int,
    parent_pid: int | None = None,
    parent_create_time: float | None = None,
) -> None:
    """Entry point of the spawned worker. Must stay importable without side effects."""
    from quantumblocks_compute.environment import set_thread_environment

    set_thread_environment(threads)  # before anything imports PySCF or NumPy
    if parent_pid is not None:
        start_parent_watchdog(parent_pid, parent_create_time)
    started = time.monotonic()

    def progress(event: dict | None = None, **fields: Any) -> None:
        payload = dict(event or {})
        payload.update(fields)
        payload.setdefault("stage", "progress")
        payload["t_s"] = round(time.monotonic() - started, 3)
        channel.put(("progress", payload))

    try:
        function = _resolve_target(target)
        progress(stage="started", pid=os.getpid(), threads=threads)
        result, wavefunction = function(request, progress)
        channel.put(("result", result, wavefunction))
    except BaseException as error:  # report everything, including KeyboardInterrupt in the child
        channel.put(("error", f"{type(error).__name__}: {error}", traceback.format_exc()))
    finally:
        channel.close()
        channel.join_thread()  # flush the result to the parent before the process exits


# ---------------------------------------------------------------------------------------------
# Parent process side


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _method_block(request: dict) -> dict:
    """The ``method`` section for a request, also when the method id is unknown."""
    from quantumblocks_compute.methods import method_reference

    method_id = str(request.get("method", "")) if isinstance(request, dict) else ""
    try:
        return method_reference(method_id)
    except ValueError:
        # Requests are validated before they reach the manager, so this is a fallback only.
        return {"id": method_id, "label": method_id or "unknown method", "tier": None, "citations": []}


def _program_block() -> dict:
    versions = package_versions()  # package metadata only: nothing is imported
    return {
        "quantumblocks_compute": __version__,
        "pyscf": versions.get("pyscf"),
        "pyberny": versions.get("pyberny"),
        "python": versions.get("python"),
    }


def placeholder_result(request: dict, status: str, message: str) -> dict:
    """The ComputeResult of a job that ended without one (timeout, cancel, crash).

    It always carries the ``method`` and ``program`` blocks (clients read them for every
    result); the calculation sections are present and null.
    """
    return {
        "schema": RESULT_SCHEMA,
        "status": status,
        "messages": [message],
        "method": _method_block(request),
        "program": _program_block(),
        "input": request,
        "geometry": None,
        "scf": None,
        "orbitals": None,
        "frequencies": None,
        "ledger": None,
        "stability": None,
        "timing_s": {},
    }


@dataclass
class Job:
    id: str
    request: dict
    time_limit_s: float
    sequence: int
    state: str = QUEUED
    created_at: str = field(default_factory=_now_iso)
    started_at: str | None = None
    finished_at: str | None = None
    started_monotonic: float | None = None
    finished_monotonic: float | None = None
    events: deque = field(default_factory=lambda: deque(maxlen=MAX_EVENTS_PER_JOB))
    dropped_events: int = 0
    result: dict | None = None
    wavefunction: Any = None
    error: str | None = None
    process: Any = None
    channel: Any = None

    def snapshot(self) -> dict:
        """JobStatus as returned by the API (a copy; safe to serialize outside the lock)."""
        if self.started_monotonic is None:
            elapsed = None
        else:
            end = self.finished_monotonic if self.finished_monotonic is not None else time.monotonic()
            elapsed = round(end - self.started_monotonic, 3)
        return {
            "id": self.id,
            "state": self.state,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "elapsed_s": elapsed,
            "time_limit_s": self.time_limit_s,
            "events": list(self.events),
            "dropped_events": self.dropped_events,
            "result": self.result,
            "has_wavefunction": self.wavefunction is not None,
            "error": self.error,
        }


class JobManager:
    """Runs compute jobs in spawned worker processes. Thread-safe."""

    def __init__(
        self,
        target: str = DEFAULT_TARGET,
        *,
        max_concurrent: int | None = None,
        max_jobs: int = DEFAULT_MAX_JOBS,
        default_time_limit_s: float = DEFAULT_TIME_LIMIT_S,
        worker_threads: int | None = None,
        poll_interval_s: float = 0.05,
    ) -> None:
        if max_jobs < 1:
            raise ValueError("max_jobs must be at least 1")
        self.target = target
        self.max_concurrent = max(1, max_concurrent if max_concurrent is not None else default_max_concurrent_jobs())
        self.max_jobs = max_jobs
        self.default_time_limit_s = default_time_limit_s
        self.worker_threads = (
            worker_threads if worker_threads is not None else worker_threads_for(self.max_concurrent)
        )
        self.poll_interval_s = poll_interval_s
        self._context = multiprocessing.get_context("spawn")
        self._lock = threading.RLock()
        self._jobs: OrderedDict[str, Job] = OrderedDict()  # insertion order = submission order
        self._waiting: deque[str] = deque()
        self._sequence = itertools.count()
        self._stop = threading.Event()
        self._monitor: threading.Thread | None = None
        self._pid = os.getpid()
        self._create_time = _process_create_time(self._pid)

    # -- public API ---------------------------------------------------------------------------

    def submit(self, request: dict, time_limit_s: float | None = None) -> str:
        limit = float(time_limit_s if time_limit_s is not None else self.default_time_limit_s)
        if not math.isfinite(limit) or limit <= 0:
            raise ValueError("time_limit_s must be a positive number")
        job = Job(id=uuid.uuid4().hex, request=request, time_limit_s=limit, sequence=next(self._sequence))
        with self._lock:
            if self._stop.is_set():
                raise RuntimeError("job manager is shut down")
            self._jobs[job.id] = job
            self._waiting.append(job.id)
            self._evict()
            self._start_waiting()
            self._ensure_monitor()
        return job.id

    def status(self, job_id: str) -> dict:
        with self._lock:
            return self._get(job_id).snapshot()

    def wavefunction(self, job_id: str) -> Any:
        """The stored wavefunction of a finished job. Raises JobConflict if there is none."""
        with self._lock:
            job = self._get(job_id)
            if job.state != DONE:
                raise JobConflict(f"job {job_id} is {job.state}, not done")
            if job.wavefunction is None:
                raise JobConflict(f"job {job_id} has no wavefunction")
            return job.wavefunction

    def cancel(self, job_id: str) -> dict:
        """Cancel a queued or running job. Raises JobConflict for a finished job."""
        with self._lock:
            job = self._get(job_id)
            if job.state not in ACTIVE_STATES:
                raise JobConflict(f"job {job_id} has already finished ({job.state})")
            if job.state == QUEUED:
                self._waiting.remove(job_id)
                self._finish(job, CANCELLED, placeholder_result(job.request, "cancelled", "Cancelled before it started."))
            else:
                self._kill(job)
                self._finish(job, CANCELLED, placeholder_result(job.request, "cancelled", "Cancelled while running."))
            self._start_waiting()
            return job.snapshot()

    def counts(self) -> dict[str, int]:
        with self._lock:
            counts: dict[str, int] = {}
            for job in self._jobs.values():
                counts[job.state] = counts.get(job.state, 0) + 1
            return counts

    def wait(self, job_id: str, timeout_s: float) -> dict:
        """Block until the job is final or the timeout passes; returns the last snapshot."""
        deadline = time.monotonic() + timeout_s
        while True:
            snapshot = self.status(job_id)
            if snapshot["state"] not in ACTIVE_STATES or time.monotonic() >= deadline:
                return snapshot
            time.sleep(self.poll_interval_s)

    def shutdown(self) -> None:
        """Terminate every running job and stop the monitor thread."""
        self._stop.set()
        with self._lock:
            for job in list(self._jobs.values()):
                if job.state == RUNNING:
                    self._kill(job)
                    self._finish(job, CANCELLED, placeholder_result(job.request, "cancelled", "Service shut down."))
                elif job.state == QUEUED:
                    self._finish(job, CANCELLED, placeholder_result(job.request, "cancelled", "Service shut down."))
            self._waiting.clear()
        monitor = self._monitor
        if monitor is not None and monitor is not threading.current_thread():
            monitor.join(timeout=JOIN_TIMEOUT_S)

    # -- internals (call with the lock held) ---------------------------------------------------

    def _get(self, job_id: str) -> Job:
        try:
            return self._jobs[job_id]
        except KeyError:
            raise JobNotFound(job_id) from None

    def _running(self) -> int:
        return sum(1 for job in self._jobs.values() if job.state == RUNNING)

    def _start_waiting(self) -> None:
        while self._waiting and self._running() < self.max_concurrent and not self._stop.is_set():
            self._start(self._jobs[self._waiting.popleft()])

    def _start(self, job: Job) -> None:
        channel = self._context.Queue()  # one queue per job, never reused
        process = self._context.Process(
            target=_worker_main,
            args=(self.target, job.request, channel, self.worker_threads, self._pid, self._create_time),
            name=f"quantumblocks-job-{job.id[:8]}",
            daemon=True,
        )
        job.channel, job.process = channel, process
        job.state = RUNNING
        job.started_at = _now_iso()
        job.started_monotonic = time.monotonic()
        try:
            process.start()
        except Exception as error:  # e.g. out of resources
            self._release(job)
            self._finish(job, FAILED, placeholder_result(job.request, "failed", f"Worker did not start: {error}"))

    def _kill(self, job: Job) -> None:
        process = job.process
        if process is not None and process.is_alive():
            process.terminate()
            process.join(JOIN_TIMEOUT_S)
            if process.is_alive():
                process.kill()
                process.join(JOIN_TIMEOUT_S)
        self._release(job)

    def _release(self, job: Job) -> None:
        """Drop the process and the queue. The queue is closed and never used again."""
        channel = job.channel
        if channel is not None:
            channel.cancel_join_thread()
            channel.close()
        if job.process is not None and not job.process.is_alive():
            try:
                job.process.close()
            except ValueError:
                pass
        job.channel = None
        job.process = None

    def _finish(self, job: Job, state: str, result: dict | None, wavefunction: Any = None, error: str | None = None) -> None:
        job.state = state
        job.result = result
        job.wavefunction = wavefunction
        job.error = error
        job.finished_at = _now_iso()
        job.finished_monotonic = time.monotonic()
        if job.started_monotonic is None:
            job.started_monotonic = job.finished_monotonic

    def _evict(self) -> None:
        excess = len(self._jobs) - self.max_jobs
        if excess <= 0:
            return
        for job_id in [jid for jid, job in self._jobs.items() if job.state not in ACTIVE_STATES][:excess]:
            del self._jobs[job_id]

    def _record(self, job: Job, payload: dict) -> None:
        if len(job.events) == job.events.maxlen:
            job.dropped_events += 1
        job.events.append(payload)

    def _drain(self, job: Job) -> tuple | None:
        """Read everything the worker has sent; return its final message, if any."""
        final = None
        while True:
            try:
                message = job.channel.get_nowait()
            except (queue_module.Empty, EOFError, OSError, ValueError):
                return final
            if message[0] == "progress":
                self._record(job, message[1])
            else:
                final = message

    def _poll(self, job: Job) -> None:
        final = self._drain(job)
        if final is None and not job.process.is_alive():
            # The process ended; anything it flushed before exiting is readable now.
            job.process.join(JOIN_TIMEOUT_S)
            time.sleep(self.poll_interval_s)
            final = self._drain(job)
        if final is not None:
            # Join before terminate: give a finished worker the chance to exit on its own.
            job.process.join(JOIN_TIMEOUT_S)
            self._kill(job)
            if final[0] == "result":
                _, result, wavefunction = final
                self._finish(job, DONE, result, wavefunction)
            else:
                _, message, trace = final
                self._finish(job, FAILED, placeholder_result(job.request, "failed", message), error=trace)
            return
        if not job.process.is_alive():
            exitcode = job.process.exitcode
            self._release(job)
            message = f"Worker process exited with code {exitcode} without a result."
            self._finish(job, FAILED, placeholder_result(job.request, "failed", message), error=message)
            return
        if time.monotonic() - job.started_monotonic > job.time_limit_s:
            self._kill(job)
            message = f"Time limit of {job.time_limit_s:g} s exceeded; the worker was terminated."
            self._finish(job, TIMEOUT, placeholder_result(job.request, "timeout", message))

    def _ensure_monitor(self) -> None:
        if self._monitor is None or not self._monitor.is_alive():
            self._monitor = threading.Thread(target=self._monitor_loop, name="quantumblocks-jobs", daemon=True)
            self._monitor.start()

    def _monitor_loop(self) -> None:
        while not self._stop.is_set():
            with self._lock:
                for job in [job for job in self._jobs.values() if job.state == RUNNING]:
                    try:
                        self._poll(job)
                    except Exception as error:  # never let one job stop the monitor
                        self._kill(job)
                        self._finish(job, FAILED, placeholder_result(job.request, "failed", f"Job monitor error: {error}"))
                self._evict()
                self._start_waiting()
            self._stop.wait(self.poll_interval_s)
