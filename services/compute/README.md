# Compute service

Quantum-chemistry backend (docs/SPEC.md §5): PySCF for Tier B/C, tblite (GFN2-xTB) for Tier B'.
The contract (methods, jobs, API, result format) is
[docs/decisions/0007-compute-service.md](../../docs/decisions/0007-compute-service.md).

## Setup

Direct dependencies are pinned in `pyproject.toml`; transitive dependencies are pinned in
`constraints.txt`. Always install with the constraints file.

Windows (PowerShell):

```powershell
cd services/compute
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]" -c constraints.txt
$env:OMP_NUM_THREADS = "8"   # number of physical cores; see "Threads" below
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m quantumblocks_compute.environment
```

Linux / WSL2, including xTB:

```bash
cd services/compute
python3 -m venv .venv
.venv/bin/python -m pip install -e ".[dev,xtb]" -c constraints.txt
OMP_NUM_THREADS=$(nproc) .venv/bin/python -m pytest
```

tblite has no Windows build; see docs/decisions/0002-compute-runtime.md.

## Running

Start the HTTP API (binds 127.0.0.1:8765; there is no authentication):

```powershell
.\.venv\Scripts\python.exe -m quantumblocks_compute serve
.\.venv\Scripts\python.exe -m quantumblocks_compute serve --port 8766
```

Any non-loopback `--host` is refused unless `--allow-remote` is also given. Do not use it on an
untrusted network: anyone who can reach the port can submit jobs.

Run one job without the server and print the ComputeResult JSON on stdout (progress events go to
stderr as JSON lines; `--quiet` hides them):

```powershell
.\.venv\Scripts\python.exe -m quantumblocks_compute run request.json > result.json
```

Exit codes of `run`: 0 when a result was computed (including reports such as `dissociated` or
`scf-not-converged`), 1 for `failed`, `timeout` or `cancelled`, 2 for an invalid request.

Example `request.json`:

```json
{
  "kind": "molecule",
  "molecule": {
    "atoms": [
      {"symbol": "O", "position": [0, 0, 0.1173]},
      {"symbol": "H", "position": [0, 0.7572, -0.4692]},
      {"symbol": "H", "position": [0, -0.7572, -0.4692]}
    ],
    "charge": 0,
    "multiplicity": 1
  },
  "method": "b3lyp/def2-svp",
  "tasks": {"optimize": true, "frequencies": true, "ledger": true},
  "atom_multiplicities": {"O": 3, "H": 2},
  "time_limit_s": 600
}
```

## HTTP API

CORS allows only `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173` and
`http://127.0.0.1:4173`.

| Endpoint | Purpose | Errors |
|---|---|---|
| `GET /health` | Service version, Python / PySCF / pyberny / tblite versions, method availability, job counts | |
| `GET /methods` | Method catalog: labels, tiers, citations, validation summary, availability, element coverage | |
| `POST /jobs` | Submit a JobRequest; `202 {"id": ...}` | 422 invalid request |
| `GET /jobs/{id}` | JobStatus: `state`, progress `events`, `result` (ComputeResult) when finished | 404 |
| `DELETE /jobs/{id}` | Cancel a queued or running job; returns the JobStatus | 404, 409 already finished |
| `POST /jobs/{id}/orbital-grid` | Body `{index, spin: "alpha"\|"beta", size ≤ 72}`; one orbital of a finished job on a cube grid | 404, 409 not finished or no wavefunction, 422 |
| `POST /jobs/{id}/cube` | Same body and grid as `orbital-grid`; Gaussian cube text (`text/plain`): bohr, x outermost, z innermost, 6 values per line `%13.5E`, comment lines naming the orbital, method and units | 404, 409 not finished or no wavefunction, 422 |
| `GET /jobs/{id}/molden` | All orbitals of a finished job in Molden format (`text/plain`, PySCF writer): `[Atoms] (AU)`, `[GTO]`, `[5D7F]`/`[9G]`, `[MO]` with `Ene` in hartree, `Spin`, `Occup` | 404, 409 not finished, no wavefunction, or l ≥ 5 shells |

The cube and Molden endpoints feed the export bundles of ADR 0008. xTB jobs keep no
wavefunction, so they get 409.

Request validation (422): known element symbols (exact case), 1–200 atoms, finite coordinates in Å,
multiplicity ≥ 1 and consistent with the electron count, a method id from the catalog, exactly one
atom for `"kind": "atom"`, `atom_multiplicities` for every element when `tasks.ledger` is set,
`0 < time_limit_s ≤ 86400`. Unknown fields are rejected.

JobStatus `state` values: `queued`, `running`, `done`, `failed`, `timeout`, `cancelled`. The
ComputeResult `status` (inside `result`) is defined in ADR 0007; a job that ends without a
result (time limit, cancel, worker crash) gets a placeholder ComputeResult with that status, a
message, the full `method` block (id, label, tier, citations) and `program`; its calculation
sections are null.

## MathJSON evaluator

`quantumblocks_compute.mathjson.evaluate(expr, variables)` evaluates the `expr` trees of
`formulas.json` (ADR 0008): exactly the project subset of MathJSON, with the same semantics as
`packages/core/src/mathjson.ts` (empty `Sum` 0, empty `Product` 1, the symbols `i` and `e` and
unknown operators rejected). Standard library only. `tests/test_formulas_cross.py` checks every
test vector of `packages/core/test-vectors/formulas.json` to a relative 1e-10 and is skipped
while that file does not exist.

## Jobs

- Every job runs in its own process (`multiprocessing`, spawn mode) and reports progress through
  its own queue; `DELETE` terminates the process.
- Default time limit 600 s per job, set per request with `time_limit_s`.
- At most `max(1, physical cores // 4)` jobs run at once; the rest wait in a FIFO queue.
- A worker checks once a second that its parent (the server or the `run` command) is still
  alive, and exits when it is not, so a killed server leaves no orphaned workers.
- Results stay in memory only, at most 50 jobs, oldest finished job evicted first. Wavefunctions
  stay in the server process for orbital grids. Nothing is written to disk.

## Threads

Each worker sets `OMP_NUM_THREADS` (and the OpenBLAS / MKL equivalents) to
`max(1, physical cores // max concurrent jobs)` before PySCF is imported, so concurrent jobs
share the physical cores (`GET /health` reports it as `worker_threads`); `serve` sets the
physical core count for the server process, which evaluates orbital grids. With all logical threads, PySCF timings were erratic and up to 5 times slower
(ADR 0007). Set `OMP_NUM_THREADS` yourself when running the tests, which call PySCF directly.
