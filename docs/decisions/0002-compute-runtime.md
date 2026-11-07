# 0002 — Compute runtime on Windows

- Status: accepted
- Date: 2026-11-07

## Context

The owner's PC runs Windows 11 with Python 3.14.5. WSL2 and Docker are not installed. The first draft of the spec assumed PySCF needs Linux.

Findings (2026-11-07):

- PyPI: `pyscf` 2.15.0 ships `py3-none-win_amd64`; `tblite` 0.8.0 ships Linux and macOS wheels only.
- On this PC, in a fresh virtual environment, PySCF 2.15.0 on Python 3.14.5 computed H₂O RHF/cc-pVDZ (−76.026766 Hartree) and an Fe UHF/def2-SVP quintet; both converged. The repository test reproduces the Szabo–Ostlund H₂/STO-3G reference energy (−1.1167 Hartree).

## Decision

- Tier B (PySCF) runs natively on Windows.
- Tier B' (GFN2-xTB via tblite) runs on Linux: WSL2 on the owner's PC, and the Linux CI runner. It is an optional extra (`pip install -e ".[xtb]"`) that is skipped on Windows.
- The compute service supports Python ≥ 3.12.

## Consequences

- Phase 4 can start without WSL2 for PySCF work; xTB features need WSL2, installed by the owner.
- The service must report which tiers are available (`python -m quantumblocks_compute.environment`) and the app must hide or disable unavailable methods instead of failing.
