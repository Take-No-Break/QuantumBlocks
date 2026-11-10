"""JobManager: spawned workers, progress, time limit, cancel, FIFO queue, eviction (ADR 0007)."""

from __future__ import annotations

import subprocess
import sys
import textwrap
import time
from pathlib import Path

import psutil
import pytest

from quantumblocks_compute import environment, jobs
from quantumblocks_compute.jobs import JobConflict, JobManager, JobNotFound, placeholder_result
from quantumblocks_compute.methods import method_reference

WAIT_S = 60.0  # generous: spawning a Python process on a busy CI runner can take seconds

REQUEST = {"kind": "molecule", "method": "hf/def2-svp"}


@pytest.fixture
def make_manager():
    managers: list[JobManager] = []

    def factory(target: str, **options) -> JobManager:
        options.setdefault("max_concurrent", 2)
        manager = JobManager(f"fake_workers:{target}", **options)
        managers.append(manager)
        return manager

    yield factory
    for manager in managers:
        manager.shutdown()


def wait_for_state(manager: JobManager, job_id: str, state: str, timeout_s: float = WAIT_S) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        status = manager.status(job_id)
        if status["state"] == state:
            return status
        time.sleep(0.02)
    raise AssertionError(f"job {job_id} did not reach {state}: {manager.status(job_id)['state']}")


def test_job_runs_and_reports_progress_result_and_wavefunction(make_manager) -> None:
    manager = make_manager("quick")
    job_id = manager.submit(REQUEST)
    status = manager.wait(job_id, WAIT_S)
    assert status["state"] == "done"
    assert status["result"]["status"] == "ok"
    assert status["result"]["input"] == REQUEST
    stages = [event["stage"] for event in status["events"]]
    assert stages == ["started", "scf", "scf"]
    assert status["events"][2] == {"stage": "scf", "cycle": 2, "energy_hartree": -1.1, "t_s": status["events"][2]["t_s"]}
    assert status["has_wavefunction"] is True
    assert manager.wavefunction(job_id) == {"orbitals": 4}
    assert status["elapsed_s"] is not None and status["finished_at"] is not None


def test_worker_sets_threads_before_importing_the_target(make_manager) -> None:
    manager = make_manager("environment", worker_threads=3)
    status = manager.wait(manager.submit(REQUEST), WAIT_S)
    env = status["result"]["env"]
    assert env["OMP_NUM_THREADS"] == "3"
    assert env["pyscf_imported_before_target"] is False
    assert status["events"][0]["threads"] == 3


def test_default_threads_share_the_physical_cores(make_manager) -> None:
    """ADR 0007: threads per worker = max(1, physical cores // max concurrent jobs)."""
    manager = make_manager("environment")  # max_concurrent=2
    expected = max(1, environment.physical_cores() // 2)
    assert manager.worker_threads == expected
    status = manager.wait(manager.submit(REQUEST), WAIT_S)
    assert status["result"]["env"]["OMP_NUM_THREADS"] == str(expected)


def test_worker_threads_formula(monkeypatch) -> None:
    for cores, jobs_at_once, expected in [(1, 1, 1), (4, 1, 4), (8, 2, 4), (16, 4, 4), (6, 4, 1), (2, 4, 1)]:
        monkeypatch.setattr(environment, "physical_cores", lambda cores=cores: cores)
        assert environment.worker_threads_for(jobs_at_once) == expected


def test_default_concurrency_is_a_quarter_of_physical_cores(monkeypatch) -> None:
    assert environment.physical_cores() == (psutil.cpu_count(logical=False) or 1)
    for cores, expected in [(1, 1), (3, 1), (4, 1), (8, 2), (16, 4)]:
        monkeypatch.setattr(environment, "physical_cores", lambda cores=cores: cores)
        assert environment.default_max_concurrent_jobs() == expected


def test_worker_exception_is_reported_as_failed(make_manager) -> None:
    manager = make_manager("boom")
    job_id = manager.submit(REQUEST)
    status = manager.wait(job_id, WAIT_S)
    assert status["state"] == "failed"
    assert status["result"]["status"] == "failed"
    assert "ValueError: deliberate failure" in status["result"]["messages"][0]
    assert "Traceback" in status["error"]
    with pytest.raises(JobConflict):
        manager.wavefunction(job_id)


def test_worker_crash_without_result_is_reported_as_failed(make_manager) -> None:
    manager = make_manager("hard_exit")
    status = manager.wait(manager.submit(REQUEST), WAIT_S)
    assert status["state"] == "failed"
    assert "exited with code 3" in status["result"]["messages"][0]


def test_large_result_is_received(make_manager) -> None:
    manager = make_manager("big")
    job_id = manager.submit(REQUEST)
    status = manager.wait(job_id, WAIT_S)
    assert status["state"] == "done"
    assert len(manager.wavefunction(job_id)) == 8 * 1024 * 1024


def test_time_limit_terminates_the_worker(make_manager) -> None:
    manager = make_manager("sleepy")
    job_id = manager.submit({**REQUEST, "sleep_s": 60}, time_limit_s=1.0)
    running = wait_for_state(manager, job_id, "running")
    pid = None
    deadline = time.monotonic() + WAIT_S
    while pid is None and time.monotonic() < deadline:
        events = manager.status(job_id)["events"]
        pid = next((e["pid"] for e in events if e["stage"] == "started"), None)
        time.sleep(0.02)
    status = manager.wait(job_id, WAIT_S)
    assert running["state"] == "running"
    assert status["state"] == "timeout"
    assert status["result"]["status"] == "timeout"
    assert "Time limit of 1 s" in status["result"]["messages"][0]
    assert pid is not None and not _alive(pid)


def test_cancel_running_job_kills_the_worker(make_manager) -> None:
    manager = make_manager("sleepy")
    job_id = manager.submit({**REQUEST, "sleep_s": 60})
    deadline = time.monotonic() + WAIT_S
    pid = None
    while pid is None and time.monotonic() < deadline:
        pid = next((e["pid"] for e in manager.status(job_id)["events"] if e["stage"] == "started"), None)
        time.sleep(0.02)
    assert pid is not None
    status = manager.cancel(job_id)
    assert status["state"] == "cancelled"
    assert status["result"]["status"] == "cancelled"
    assert not _alive(pid)
    with pytest.raises(JobConflict):
        manager.cancel(job_id)


def test_fifo_queue_respects_max_concurrent(make_manager) -> None:
    manager = make_manager("sleepy", max_concurrent=1)
    first = manager.submit({**REQUEST, "sleep_s": 1.0})
    second = manager.submit({**REQUEST, "sleep_s": 0.1})
    third = manager.submit({**REQUEST, "sleep_s": 0.1})
    assert manager.status(first)["state"] == "running"
    assert manager.status(second)["state"] == "queued"
    assert manager.status(third)["state"] == "queued"
    statuses = [manager.wait(job_id, WAIT_S) for job_id in (first, second, third)]
    assert [s["state"] for s in statuses] == ["done", "done", "done"]
    # FIFO: each job started only after the previous one finished.
    assert statuses[0]["finished_at"] <= statuses[1]["started_at"] <= statuses[1]["finished_at"] <= statuses[2]["started_at"]


def test_cancel_queued_job_never_starts_it(make_manager) -> None:
    manager = make_manager("sleepy", max_concurrent=1)
    first = manager.submit({**REQUEST, "sleep_s": 60})
    second = manager.submit({**REQUEST, "sleep_s": 0.1})
    status = manager.cancel(second)
    assert status["state"] == "cancelled"
    assert status["events"] == []
    assert "before it started" in status["result"]["messages"][0]
    manager.cancel(first)


def test_oldest_finished_jobs_are_evicted(make_manager) -> None:
    manager = make_manager("no_wavefunction", max_jobs=3, max_concurrent=4)
    ids = []
    for _ in range(5):
        ids.append(manager.submit(REQUEST))
        manager.wait(ids[-1], WAIT_S)
    for evicted in ids[:2]:
        with pytest.raises(JobNotFound):
            manager.status(evicted)
    for kept in ids[2:]:
        assert manager.status(kept)["state"] == "done"


def test_running_jobs_are_never_evicted(make_manager) -> None:
    manager = make_manager("sleepy", max_jobs=1, max_concurrent=2)
    first = manager.submit({**REQUEST, "sleep_s": 60})
    second = manager.submit({**REQUEST, "sleep_s": 60})
    assert manager.status(first)["state"] == "running"
    assert manager.status(second)["state"] == "running"


def test_progress_events_are_capped(make_manager) -> None:
    manager = make_manager("chatty")
    status = manager.wait(manager.submit({**REQUEST, "events": 1200}), WAIT_S)
    assert status["state"] == "done"
    assert len(status["events"]) == 500
    assert status["dropped_events"] == 1201 - 500  # 1200 SCF events plus "started"
    assert status["events"][-1]["cycle"] == 1199


def test_unknown_job_and_invalid_limits() -> None:
    manager = JobManager("fake_workers:quick", max_concurrent=1)
    with pytest.raises(JobNotFound):
        manager.status("missing")
    with pytest.raises(ValueError):
        manager.submit(REQUEST, time_limit_s=0)
    with pytest.raises(ValueError):
        manager.submit(REQUEST, time_limit_s=float("nan"))
    manager.shutdown()
    with pytest.raises(RuntimeError):
        manager.submit(REQUEST)


def test_shutdown_terminates_running_jobs(make_manager) -> None:
    manager = make_manager("sleepy", max_concurrent=1)
    running = manager.submit({**REQUEST, "sleep_s": 60})
    queued = manager.submit({**REQUEST, "sleep_s": 60})
    manager.shutdown()
    assert manager.status(running)["state"] == "cancelled"
    assert manager.status(queued)["state"] == "cancelled"


# ---------------------------------------------------------------------------------------------
# Placeholder results (cancel, timeout, crash) must carry the method and program blocks


def _assert_full_placeholder(result: dict, status: str) -> None:
    assert result["status"] == status
    assert result["schema"] == "quantumblocks/compute-result/1"
    assert result["method"] == method_reference("hf/def2-svp")
    assert set(result["method"]) == {"id", "label", "tier", "citations"}
    assert result["method"]["citations"]
    assert set(result["program"]) >= {"quantumblocks_compute", "pyscf", "pyberny", "python"}
    for section in ("geometry", "scf", "orbitals", "frequencies", "ledger", "stability"):
        assert result[section] is None
    assert result["timing_s"] == {}


def test_placeholder_result_has_method_and_program() -> None:
    _assert_full_placeholder(placeholder_result(REQUEST, "cancelled", "Cancelled."), "cancelled")
    unknown = placeholder_result({"method": "nope"}, "failed", "x")
    assert unknown["method"] == {"id": "nope", "label": "nope", "tier": None, "citations": []}


def test_cancelled_timeout_and_failed_jobs_have_full_placeholders(make_manager) -> None:
    manager = make_manager("sleepy", max_concurrent=1)
    running = manager.submit({**REQUEST, "sleep_s": 60})
    queued = manager.submit({**REQUEST, "sleep_s": 60})
    wait_for_state(manager, running, "running")
    _assert_full_placeholder(manager.cancel(queued)["result"], "cancelled")
    _assert_full_placeholder(manager.cancel(running)["result"], "cancelled")
    timed = manager.submit({**REQUEST, "sleep_s": 60}, time_limit_s=0.5)
    _assert_full_placeholder(manager.wait(timed, WAIT_S)["result"], "timeout")
    failing = make_manager("boom")
    _assert_full_placeholder(failing.wait(failing.submit(REQUEST), WAIT_S)["result"], "failed")


# ---------------------------------------------------------------------------------------------
# Orphan protection


def test_parent_check_detects_a_reused_pid() -> None:
    me = psutil.Process()
    assert jobs._parent_alive(me.pid, me.create_time())
    assert not jobs._parent_alive(me.pid, me.create_time() - 100.0)  # same pid, other process


PARENT_SCRIPT = """
import sys, time
sys.path.insert(0, {tests!r})
from quantumblocks_compute.jobs import JobManager

if __name__ == "__main__":
    manager = JobManager("fake_workers:sleepy", max_concurrent=1, worker_threads=1)
    job_id = manager.submit({{"kind": "molecule", "method": "hf/def2-svp", "sleep_s": 120}})
    while True:
        events = manager.status(job_id)["events"]
        pid = next((e["pid"] for e in events if e["stage"] == "started"), None)
        if pid is not None:
            print(pid, flush=True)
            break
        time.sleep(0.05)
    time.sleep(600)
"""


def test_worker_exits_when_the_server_is_killed(tmp_path) -> None:
    """The server dies without a graceful shutdown (killed): its worker must not live on as an
    orphan. The worker checks its parent once a second, so it ends within about 1-2 s."""
    script = tmp_path / "parent.py"
    script.write_text(textwrap.dedent(PARENT_SCRIPT.format(tests=str(Path(__file__).parent))), encoding="utf-8")
    parent = subprocess.Popen([sys.executable, str(script)], stdout=subprocess.PIPE, text=True)
    worker_pid = None
    try:
        worker_pid = int(parent.stdout.readline().strip())
        assert _alive(worker_pid)
        psutil.Process(parent.pid).kill()  # no graceful shutdown: no atexit, no daemon cleanup
        parent.wait(timeout=WAIT_S)
        killed = time.monotonic()
        while _alive(worker_pid) and time.monotonic() - killed < 10.0:
            time.sleep(0.05)
        elapsed = time.monotonic() - killed
        assert not _alive(worker_pid), "the worker survived its parent"
        assert elapsed < 3.5, f"the worker took {elapsed:.1f} s to exit"
    finally:
        if parent.poll() is None:
            parent.kill()
        parent.stdout.close()
        if worker_pid is not None and _alive(worker_pid):
            psutil.Process(worker_pid).kill()


def _alive(pid: int) -> bool:
    if not psutil.pid_exists(pid):
        return False
    try:
        return psutil.Process(pid).status() != psutil.STATUS_ZOMBIE
    except psutil.NoSuchProcess:
        return False
