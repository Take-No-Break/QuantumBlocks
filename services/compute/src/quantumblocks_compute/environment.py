"""Report which compute tiers are available on this machine, and size the worker threads."""

from __future__ import annotations

import importlib.metadata
import os
import platform
import sys
from dataclasses import dataclass


@dataclass(frozen=True)
class TierStatus:
    tier: str
    package: str
    version: str | None

    @property
    def available(self) -> bool:
        return self.version is not None


def _version(package: str) -> str | None:
    try:
        return importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        return None


def tier_status() -> list[TierStatus]:
    """Installed packages for each compute tier (B: PySCF, B': tblite / GFN2-xTB)."""
    return [
        TierStatus("B", "pyscf", _version("pyscf")),
        TierStatus("B'", "tblite", _version("tblite")),
    ]


def package_versions() -> dict[str, str | None]:
    """Versions of the packages that shape a result, read from metadata (nothing is imported)."""
    return {
        "python": sys.version.split()[0],
        "pyscf": _version("pyscf"),
        "pyberny": _version("pyberny"),
        "tblite": _version("tblite"),
        "fastapi": _version("fastapi"),
        "uvicorn": _version("uvicorn"),
    }


def physical_cores() -> int:
    """Number of physical CPU cores (falls back to the logical count when it cannot be read)."""
    try:
        import psutil

        count = psutil.cpu_count(logical=False)
    except Exception:  # psutil missing or unable to read the topology
        count = None
    return max(1, count or os.cpu_count() or 1)


def default_max_concurrent_jobs() -> int:
    """ADR 0007: at most max(1, physical cores // 4) jobs run at once."""
    return max(1, physical_cores() // 4)


def worker_threads_for(max_concurrent_jobs: int) -> int:
    """ADR 0007: threads per worker = max(1, physical cores // max concurrent jobs).

    Concurrent jobs then share the physical cores instead of each one claiming all of them.
    """
    return max(1, physical_cores() // max(1, int(max_concurrent_jobs)))


def set_thread_environment(threads: int | None = None) -> int:
    """Set OMP_NUM_THREADS (and the BLAS equivalents) before PySCF or NumPy is imported.

    ADR 0007: never more threads than physical cores; with all logical threads PySCF timings
    were erratic and up to 5 times slower. Workers pass ``worker_threads_for(...)``; without an
    argument (the server process, for orbital grids) the physical core count is used.
    Returns the thread count that was set.
    """
    count = threads if threads is not None else physical_cores()
    for name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
        os.environ[name] = str(count)
    return count


def main() -> None:
    print(f"Python {sys.version.split()[0]} on {platform.system()} {platform.machine()}")
    for status in tier_status():
        state = status.version if status.available else "not installed"
        print(f"Tier {status.tier:<2} {status.package:<7} {state}")
    jobs = default_max_concurrent_jobs()
    print(
        f"Physical cores {physical_cores()}, max concurrent jobs {jobs}, "
        f"threads per worker {worker_threads_for(jobs)}"
    )


if __name__ == "__main__":
    main()
