# 0007 — Compute service: methods, jobs, API and result format

Date: 2026-11-10 · Status: accepted (implementation contract for Phase 4)

## Context

Phase 4 (SPEC §10) adds the Python compute service. It covers:

- Tier B atomic orbitals and molecular orbitals;
- geometry optimization;
- a computed energy ledger;
- a stability report.

PySCF runs natively on Windows (ADR 0002), and xTB needs Linux or WSL2. The acceptance criteria are:

- reference molecules agree with NIST CCCBDB within a stated tolerance;
- the ledger closure check passes;
- unstable test structures produce a report instead of an error.

## Decisions

### Dependencies

Licenses were read at the source on 2026-11-10, and an independent reviewer re-checked them. Details are in `docs/THIRD_PARTY.md`.

| Package | Version | License | Role |
|---|---|---|---|
| pyscf | 2.15.0 | Apache-2.0 | HF/DFT, gradients, Hessians |
| pyberny | 0.7.0 | MPL-2.0 (used unmodified) | Geometry optimization |
| fastapi | 0.162.0 | MIT | HTTP API |
| starlette | 1.10.0 | BSD-3-Clause | Web layer under FastAPI |
| pydantic / pydantic-core | 2.14.1 / 2.50.1 | MIT | Request and response models |
| uvicorn | 0.54.0 | BSD-3-Clause | ASGI server |
| httpx2 (dev) | 2.16.0 | BSD-3-Clause | FastAPI test client |

**Exception to the two-week rule.** PySCF 2.15.0 was released on 2026-11-05. It is the first PySCF release with a Windows wheel (2.14.0 and earlier ship only Linux and macOS wheels), and ADR 0002 depends on that wheel. It is kept as a documented exception.

**geomeTRIC stays out.** `pyscf[geomopt]` would pull in geomeTRIC, which is on hold (ADR 0003). pyberny is a direct dependency instead.

**Transitive dependencies** are pinned in `services/compute/constraints.txt`. Each pin is on or before the 2026-10-27 cutoff.

### Methods (`quantumblocks_compute.methods`)

| id | Tier | Description | Elements |
|---|---|---|---|
| `hf/def2-svp` | B | Restricted or unrestricted Hartree–Fock, def2-SVP | Z ≤ 86 |
| `b3lyp/def2-svp` | B | B3LYP (libxc ID 402), def2-SVP; the default, fast | Z ≤ 86 |
| `b3lyp/def2-tzvp` | B | B3LYP, def2-TZVP; more accurate, slower | Z ≤ 86 |
| `gfn2-xtb` | B′ | GFN2-xTB through tblite; only where tblite is installed (Linux or WSL2) | Z ≤ 86 |

- **Heavy elements:** def2 basis sets use the def2 effective core potentials for Z > 36.
- **Unsupported input:** for an element without basis-set coverage, the method is reported as unavailable for that molecule. It is never a crash.
- **Accuracy labels:** each method carries a validation summary. The numbers in it are the tolerances enforced by `tests/test_reference.py` against CCCBDB. No uncertainty is quoted from memory.

### Calculations

**SCF.**
- RKS or RHF is used for closed-shell singlets, and UKS or UHF otherwise. The spin is multiplicity − 1.
- Settings: grid level 3, `conv_tol` 1e-9, `max_cycle` 100, no chkfile.
- If the SCF does not converge, it falls back to second-order SCF (`.newton()`).
- Recorded with each result: `converged`, cycle count, ⟨S²⟩ against S(S+1), the internal stability check (`stable`) and, for restricted closed-shell solutions, the external RHF→UHF / RKS→UKS check (`stable_external`; `mf.stability(internal=True, external=True)`, implemented in PySCF 2.15 for RHF and for RKS through the triplet response kernel). If the external check cannot run for a method, `stable_external` is null and a warning says why.
- A result is never silently accepted: non-convergence gives the status `scf-not-converged`.

**Geometry optimization.**
- Uses the pyberny `kernel` with a callback that records every step.
- Fragments are found from covalent-radius connectivity (1.25 × the sum of radii) at the start geometry and after each step.
- If the structure is in **more fragments than at the start** for 3 consecutive steps while max |g| is below 5e-3, the optimization stops and is reported as dissociated. The comparison is with the start count, not with one fragment: a hydrogen-bonded or van der Waals complex (for example the water dimer) is several fragments by covalent connectivity from the start and must optimize normally.
- `fragments_initial` and `fragments_final` are reported as computed; survives optimization = `fragments_final ≤ fragments_initial` and no dissociation stop. A structure that starts as separate fragments without a bond between them (for example He···He at 1.5 Å) is never "dissociated"; it drifts apart until the optimizer converges or reaches its step limit.
- The step limit is 100.
- **Tight criteria before frequencies.** When frequencies are requested, the optimization uses tighter criteria (gradientmax 1.5e-4, gradientrms 1.0e-4, stepmax 6e-4, steprms 4e-4 in atomic units). With pyberny's defaults, a flat surface such as the water dimer stopped early and showed a spurious imaginary mode of about 69i cm⁻¹.
- **One restart along a small imaginary mode.** If an optimized structure still has an imaginary mode below 100i cm⁻¹, it is displaced along that mode (largest atom shift 0.1 Å), optimized again with the tight criteria, and the frequencies are recomputed. The result says so in `messages`. This turned the water dimer into a minimum, as expected. Larger imaginary modes are not restarted, so a genuine saddle point stays one (planar NH₃ at about 830i cm⁻¹). The 100 cm⁻¹ limit is a heuristic: a real transition state with a very small imaginary mode would be relaxed away. The message makes this visible.

**Frequencies.**
- An analytic Hessian, then `pyscf.hessian.thermo.harmonic_analysis`.
- **Imaginary modes** are counted only when |ν| > 20 cm⁻¹. Smaller imaginary values are reported separately as `near_zero_imaginary` (negative numbers, cm⁻¹) and not counted. Reason: at a true minimum, DFT integration-grid noise and finite SCF and optimization convergence leave a few i cm⁻¹ on the low modes, which must not turn a minimum into a "saddle point".
- **Stationary point required for minimum / saddle.** Frequencies at an input geometry that was not optimized are still computed and reported, but they classify minimum or saddle only if the input is already stationary: the gradient is computed there, and max |g| must be below 3e-4 Eh/bohr (slightly tighter than pyberny's default 4.5e-4). Otherwise `minimum` is `"not-computed"` and a message says why.
- Outputs: zero-point energy, and the thermal correction to H(298.15 K) from `thermo`.
- Frequencies are harmonic. Tests compare them with CCCBDB harmonic values where those exist.

**Free atoms** (for the ledger and for Tier B atomic orbitals).
- UKS or UHF in the ground-state multiplicity from `data/elements/*.json` (the request passes it in).

**Threads.** `OMP_NUM_THREADS` is set in each worker process before PySCF is imported, to `max(1, physical cores // max concurrent jobs)`, so that concurrent jobs together use about one thread per physical core. With 16 logical threads, timings were erratic and up to 5 times slower. `GET /health` reports the value as `worker_threads`.

### Computed energy ledger

**Process:** free neutral atoms in their ground states → the molecule as computed (the same method and basis throughout).

| Entry | Meaning |
|---|---|
| `electronic` | E(molecule) − Σ E(atoms): electronic binding (negative = energy out) |
| `zero-point` | +ZPE of the molecule, when frequencies were computed |
| `thermal-298` | Thermal correction to H(298.15 K) for the molecule minus that of the atoms (5/2 RT per atom), when frequencies were computed |

- **Total.** The total is computed independently as (E_mol + ZPE + …) − Σ E_atoms. The closure check compares it with the sum of the entries, with tolerance 1e-6 kJ/mol.
- **Charged molecules.** For a charged molecule, `electronic` includes the energy of the charge. The ledger says so: no per-atom ionization is computed, because an ion's ground state is not in the data.
- **Bond-level split.** A split of the total over single bonds is not unique for computed energies, so the computed ledger has no per-bond entries. The 3D arrows for the computed ledger point at the molecule as a whole. The Phase 3 table ledger stays available for the per-bond picture.

### Stability report

| Item | Source |
|---|---|
| Bound | ΔE (electronic + ZPE when available) < 0 relative to the free atoms |
| Survives optimization | Fragment count before and after; dissociation detected during optimization |
| Minimum or saddle point | Number of imaginary frequencies (|ν| > 20 cm⁻¹), only when frequencies were computed at a stationary point (see "Frequencies") |
| HOMO–LUMO gap, spin | Orbital energies, ⟨S²⟩ against the ideal value |
| Warnings | SCF not converged, internal instability, external instability, strong spin contamination (⟨S²⟩ − S(S+1) > 0.1), suspected multireference character |

- **Multireference screen** (a heuristic chosen for this project, not a diagnostic): a restricted closed-shell solution that is internally or externally (RHF→UHF / RKS→UKS) unstable, or a HOMO–LUMO gap below 1 eV. Ozone is the test case: RHF/def2-SVP is internally stable with a 12 eV gap but externally unstable.
- **Free atoms** (`kind: "atom"`) are unrestricted; their internal stability check is noisy (degenerate partially filled shells), so an instability there is only a warning.

Lifetimes (Eyring) are Phase 6.

### Jobs

- **One worker per job.** Each job runs in its own process, started with `multiprocessing` in spawn mode.
- **Progress.** The worker reports progress through a queue: stage, SCF cycle, optimization step and energy.
- **Time limit.** The default is 600 s per job, set per request.
- **Cancellation.** `DELETE /jobs/{id}` terminates the process. The parent joins the process before terminating a job that has finished, and a queue is never reused after a kill.
- **Concurrency.** At most `max(1, physical cores // 4)` jobs run at once; the rest wait in a FIFO queue. Each worker gets `max(1, physical cores // max concurrent jobs)` threads.
- **No orphans.** Each worker runs a daemon thread that checks once a second whether its parent process is still alive (`psutil.pid_exists` and an unchanged creation time, against pid reuse) and calls `os._exit(3)` otherwise. A server killed without a graceful shutdown therefore leaves no worker running for more than about 1–2 s.
- **Storage.** Results are kept in memory, up to 50 jobs, with the oldest evicted first. Nothing is written to the owner's data.

### HTTP API (`quantumblocks_compute.api`)

**Serving and access.**
- Started with `python -m quantumblocks_compute serve`, which binds **127.0.0.1:8765** only.
- CORS allows `http://localhost:5173`, `http://127.0.0.1:5173`, `http://localhost:4173` and `http://127.0.0.1:4173`.
- There is no authentication: the service is local only.

| Endpoint | Purpose |
|---|---|
| `GET /health` | Service version, Python, PySCF, pyberny and tblite versions, method availability, `max_concurrent_jobs`, `worker_threads` |
| `GET /methods` | Method catalog with labels, tiers, citations, validation summary and availability |
| `POST /jobs` | Submit a `JobRequest`; returns `{id}` |
| `GET /jobs/{id}` | `JobStatus`: state, progress events, and the `ComputeResult` when done |
| `DELETE /jobs/{id}` | Cancel |
| `POST /jobs/{id}/orbital-grid` | Evaluate one orbital of a finished job on a grid (body `{index, spin, size}`) |
| `POST /jobs/{id}/cube` | The same orbital grid as Gaussian cube text (body `{index, spin, size}`; added in Phase 5, ADR 0008) |
| `GET /jobs/{id}/molden` | All orbitals of a finished job in Molden format (added in Phase 5, ADR 0008) |

**JobRequest:**

```json
{
  "kind": "molecule",
  "molecule": {
    "atoms": [{"symbol": "O", "position": [0, 0, 0]}],
    "charge": 0,
    "multiplicity": 1
  },
  "method": "b3lyp/def2-svp",
  "tasks": {"optimize": true, "frequencies": true, "ledger": true},
  "atom_multiplicities": {"O": 3, "H": 2},
  "time_limit_s": 600
}
```

- `kind` is either `"molecule"` or `"atom"`. An atom request carries a single atom, and its multiplicity is taken from the data.
- Positions are in Å.
- `atom_multiplicities` gives the ground-state multiplicity of each element, taken from the element data by the client. The ledger needs it.

**ComputeResult** (`"schema": "quantumblocks/compute-result/1"`):

```json
{
  "schema": "quantumblocks/compute-result/1",
  "status": "ok",
  "messages": [],
  "method": {"id": "", "label": "", "tier": "B", "citations": []},
  "program": {"quantumblocks_compute": "", "pyscf": "", "pyberny": "", "python": ""},
  "input": {},
  "geometry": {
    "atoms": [{"symbol": "", "position": [0, 0, 0]}],
    "optimized": false,
    "converged": false,
    "steps": 0,
    "fragments_initial": 1,
    "fragments_final": 1,
    "trajectory_energies_hartree": []
  },
  "scf": {
    "energy_hartree": 0,
    "converged": true,
    "cycles": 0,
    "s2": 0,
    "s2_ideal": 0,
    "stable": true,
    "stable_external": true,
    "restricted": true
  },
  "orbitals": {
    "channels": [{"spin": "alpha", "energies_hartree": [], "occupations": [], "labels": []}],
    "homo": {"spin": "alpha", "index": 0, "energy_hartree": 0},
    "lumo": {"spin": "alpha", "index": 0, "energy_hartree": 0},
    "gap_eV": 0
  },
  "frequencies": {
    "wavenumbers_cm1": [],
    "imaginary_count": 0,
    "near_zero_imaginary": [],
    "zpe_hartree": 0,
    "thermal_enthalpy_correction_hartree": 0
  },
  "ledger": {
    "entries": [{"kind": "electronic", "value_kJ": 0, "detail": ""}],
    "total_kJ": 0,
    "closure_error_kJ": 0,
    "atoms": [{"symbol": "", "multiplicity": 0, "energy_hartree": 0}]
  },
  "stability": {
    "bound": true,
    "survives_optimization": true,
    "minimum": "minimum",
    "imaginary_count": 0,
    "gap_eV": 0,
    "warnings": []
  },
  "timing_s": {}
}
```

- **Status values:** `ok`, `scf-not-converged`, `optimization-not-converged`, `dissociated`, `unsupported-element`, `failed`, `timeout` or `cancelled`.
- **Partial results.** Every calculation section (`geometry` to `stability`) is optional (null), and failed stages are reported in `messages`. `schema`, `status`, `messages`, `method` (id, label, tier, citations) and `program` are always present, also in the placeholder result of a job that was cancelled, timed out or crashed.
- **GFN2-xTB orbitals.** tblite smears occupations (Fermi), so an orbital counts as occupied for HOMO/LUMO when its occupation exceeds half its capacity (1.0 in a restricted channel, 0.5 in a spin channel). `restricted` is false whenever the multiplicity is above 1. An SCC failure gives `scf-not-converged`, also during optimization.
- **Atom labels.** For `kind: "atom"`, each orbital label is the dominant atomic-orbital character (for example "2p_x"), taken from `mol.ao_labels()` and the coefficient weights.
- **`minimum` values:** `"minimum"`, `"saddle"` or `"not-computed"`.

**Orbital grid:**
- The body is `{index, spin, size}`, with size ≤ 72.
- The response is `{origin: [x,y,z] (Å), spacing (Å), size, values: base64(float32 little-endian, x fastest), integral}`.
- The grid is a cube around the molecule with a 4-bohr margin (8 bohr for a single atom, so that diffuse valence orbitals such as Fe 4s are captured: ∫|ψ|² ≥ 0.98 at size 64), in Å.
- `integral` is Σ|ψ|² ΔV, a check on the grid extent.

**Export endpoints (added in Phase 5, ADR 0008).** Both need a finished job with a stored wavefunction (PySCF methods), and answer 404 for an unknown job and 409 for a job that is not finished or has no wavefunction (xTB), as `orbital-grid` does. Both return `text/plain`.
- `POST /jobs/{id}/cube`:
  - The body and its limits are those of `orbital-grid` (422 for an invalid index, spin or size), and so is the grid.
  - Gaussian cube layout: two comment lines, then the atom count and origin, three axis lines with positive point counts (so distances are in bohr), and one line per atom (atomic number, nuclear charge, position in bohr).
  - Data: ψ in bohr^-3/2, x outermost and z innermost, `%13.5E`, at most 6 values per line, each z-row starting on a new line.
  - Comment line 1 names the job, the orbital label (HOMO, LUMO+1, …), the spin, the 0-based index and the orbital energy in hartree. Line 2 names the method and the units.
- `GET /jobs/{id}/molden`:
  - Written by `pyscf.tools.molden` from the stored wavefunction: the molecule is rebuilt from its `mol` dump, with the MO coefficients and occupations of the wavefunction and the orbital energies of the ComputeResult.
  - `[Atoms] (AU)` (bohr), `[GTO]`, and the `[5D7F]` and `[9G]` flags for spherical basis sets (PySCF writes them in lower case; the service writes them as on the Molden format page). `[MO]` carries `Sym`, `Ene` (hartree), `Spin` and `Occup`. Unrestricted results list all alpha, then all beta orbitals.
  - The third `[Atoms]` column is the atomic number, also with def2 effective core potentials (Z > 36): the ECP-reduced nuclear charge plus the core electrons, the rule the cube atom lines use. PySCF writes the reduced charge there (26 for Xe, which a reader takes for Fe); the service corrects it.
  - With an ECP, a `[core]` section (the Molden2AIM extension, not part of the Molden format) also gives the core electrons per atom, for ECP-aware readers.
  - Shells with l ≥ 5 cannot be written in Molden. They are not truncated: the request gets 409 (no basis in the catalog has them).

### CLI

- `python -m quantumblocks_compute run request.json`: runs one job without the server and prints the ComputeResult.
- `python -m quantumblocks_compute serve [--port 8765]`

### Validation (`tests/test_reference.py`, SPEC §10 Phase 4)

**Reference values** are from NIST CCCBDB (SRD 101, Release 22): experimental geometries, atomization energies at 0 K and harmonic frequencies for H₂, N₂, CO, HF, H₂O, NH₃, CH₄ and CO₂. They were read from the CCCBDB pages on 2026-11-10 and are cited in the test with page and table. The values are used for tests only.

**Tolerances.** They were set from the CCCBDB calculated-versus-experiment differences for B3LYP with triple-zeta basis sets (B3LYP/def2-TZVPP: r(OH) +0.003 Å, ∠HOH +0.4°):

| Quantity | B3LYP/def2-TZVP | B3LYP/def2-SVP |
|---|---|---|
| Bond lengths | ±0.015 Å | ±0.03 Å |
| Angles | ±1.5° | ±3° |
| Atomization D0 | ±30 kJ/mol | ±60 kJ/mol |
| Harmonic frequencies | ±5 % | — |

**Molecules tested** (`methods.REFERENCE_TOLERANCES`, which also generates the validation summary shown with each method):

| Quantity | B3LYP/def2-TZVP | B3LYP/def2-SVP |
|---|---|---|
| Geometry | H₂O, CH₄, CO₂ | H₂, N₂, CO, HF, H₂O, NH₃, CH₄, CO₂ |
| Atomization D0 | H₂O, CH₄ | H₂, N₂, CO, HF, H₂O, NH₃, CH₄, CO₂ |
| Harmonic frequencies | H₂O, CO₂ | — |

### Tier B atomic orbitals

- An `"atom"` job returns the atomic orbitals of the free atom.
- The element view can switch from Tier A (hydrogen-like) to Tier B when the service is running.
- Orbitals are matched by their dominant atomic-orbital character.
- Labels and approximations are shown, as for Tier A.

## Consequences

- The web app works without the service. Computed features appear only when `GET /health` answers.
- **CI:**
  - The Windows job runs the PySCF tests.
  - The Linux job also runs the xTB tests.
  - The reference tests use def2-SVP, plus def2-TZVP for H₂O, CH₄ and CO₂, to keep CI time reasonable.
- **Owner action:** installing WSL2 is needed only for xTB on the owner's PC.
