"""Stand-in worker targets for the job-manager tests (no PySCF).

They are referenced as "fake_workers:<name>" and imported inside the spawned worker,
which inherits the test process's sys.path (pytest puts this directory on it).
"""

from __future__ import annotations

import os
import time

SCHEMA = "quantumblocks/compute-result/1"


def _result(request: dict, **extra) -> dict:
    return {"schema": SCHEMA, "status": "ok", "messages": [], "input": request, **extra}


def quick(request: dict, progress) -> tuple[dict, dict]:
    progress(stage="scf", cycle=1, energy_hartree=-1.0)
    progress({"stage": "scf", "cycle": 2}, energy_hartree=-1.1)
    return _result(request, scf={"energy_hartree": -1.1}), {"orbitals": 4}


def no_wavefunction(request: dict, progress) -> tuple[dict, None]:
    return _result(request), None


def sleepy(request: dict, progress) -> tuple[dict, dict]:
    seconds = float(request.get("sleep_s", 30))
    progress(stage="sleeping", seconds=seconds)
    time.sleep(seconds)
    return _result(request), {"orbitals": 1}


def chatty(request: dict, progress) -> tuple[dict, None]:
    for cycle in range(int(request.get("events", 1000))):
        progress(stage="scf", cycle=cycle)
    return _result(request), None


def boom(request: dict, progress) -> tuple[dict, None]:
    progress(stage="about-to-fail")
    raise ValueError("deliberate failure")


def hard_exit(request: dict, progress) -> tuple[dict, None]:
    os._exit(3)


def environment(request: dict, progress) -> tuple[dict, None]:
    import sys

    return _result(
        request,
        env={
            "OMP_NUM_THREADS": os.environ.get("OMP_NUM_THREADS"),
            "pyscf_imported_before_target": "pyscf" in sys.modules,
            "pid": os.getpid(),
        },
    ), None


def big(request: dict, progress) -> tuple[dict, bytes]:
    # Larger than any pipe buffer: the parent must read before the child can exit.
    return _result(request), bytes(8 * 1024 * 1024)
