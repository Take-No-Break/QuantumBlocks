# Compute service

Quantum-chemistry backend (docs/SPEC.md §5): PySCF for Tier B/C, tblite (GFN2-xTB) for Tier B'.

## Setup (Windows, PowerShell)

```powershell
cd services/compute
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m quantumblocks_compute.environment
```

## Setup (Linux / WSL2, including xTB)

```bash
cd services/compute
python3 -m venv .venv
.venv/bin/pip install -e ".[dev,xtb]"
.venv/bin/pytest
```

tblite has no Windows build; see docs/decisions/0002-compute-runtime.md.
