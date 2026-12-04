# QuantumBlocks — Product Specification

| | |
|---|---|
| Status | Draft v0.1 (Phase 0) — awaiting owner review |
| Date | 2026-11-06 |
| Owner | Eric (project owner) |
| Contributors | Claude (developer), GPT / Codex (reviewer, when available), T-san (the owner's multi-agent workspace, later; see §13) |
| Working title | "QuantumBlocks" is a working name and can be changed |

---

## 1. Purpose

QuantumBlocks is a browser-based application and **quantum-chemistry calculator** that lets a user:

1. Open any of the 118 elements from a periodic table and see its **atomic orbitals as 3D shapes** ("balloons": s, p, d, f isosurfaces), together with the complete electronic and nuclear data of that element.
2. See the same atom as a **geometric glyph**: concentric shells and a regular polygon whose corners stand for the electrons in the outer shell (for example, a hexagon for six valence electrons).
3. **Combine atoms like building blocks** into molecules — including unstable or short-lived combinations — and see where energy has to be **put in**, where it is **released**, and which electrons are **left over** (lone pairs, unpaired electrons, empty slots).
4. **Export every model in machine-readable form** (data, 3D geometry, volumetric orbital data and the mathematical formulas behind each shape), so that other AI systems (GPT, Claude and others) can load and reason about the same models.

### 1.1 Usage context

- Personal, **non-commercial research**. No revenue.
- Every third-party library, dataset and scientific method used must be **listed and attributed** (see §12 and `docs/THIRD_PARTY.md`), even though the use is non-commercial.
- UI language: **Japanese first**, English added in Phase 6a (all strings go through i18n from day one).
- Code, documentation, commit messages and comments are written in **English**.

### 1.2 Out of scope (for now)

- Commercial distribution, user accounts, cloud hosting for third parties.
- Nuclear reactions (fusion, fission) as a builder feature. Nuclear *data* per isotope is in scope; building nuclei is not.
- Mobile-first layout (the app must not break on a narrow screen, but desktop is the target).

---

## 2. Glossary

| Term | Meaning in this project |
|---|---|
| Orbital ("balloon") | A one-electron wavefunction ψ. Drawn as the closed surface that encloses a fixed share (default 90 %) of the electron probability density \|ψ\|². |
| Subshell | Orbitals sharing n and l: s (l=0), p (l=1), d (l=2), f (l=3), g (l=4, only for predicted superheavy states). |
| Quantum numbers | n (principal), l (azimuthal), m_l (magnetic), m_s (spin, ±½). |
| Valence electrons | Electrons in the outermost shell(s) that take part in bonding. |
| Glyph | The 2D geometric representation of an atom (§4.3). |
| Block | An atom placed in the builder. |
| Socket / slot | A place on a block where an electron or bond can be added (an empty valence slot). |
| Energy ledger | The list of energy inputs and outputs for building a molecule (§4.5). |
| Tier A / B / C | Accuracy levels of the physics model (§5). |

---

## 3. Screen layout

```
┌───────────────────────────────────────────────────────────────┐
│ Toolbar: mode (Element / Builder) · method · export · 言語     │
├──────────────┬────────────────────────────────┬───────────────┤
│ Left panel   │                                │ Right panel   │
│ - orbitals   │        3D VIEWPORT (center)    │ - properties  │
│   on/off     │   element orbitals  or         │ - quantum nos │
│ - glyph /    │   molecule built from blocks   │ - isotopes    │
│   3D toggle  │                                │ - energy      │
│              │                                │   ledger      │
├──────────────┴────────────────────────────────┴───────────────┤
│ PERIODIC TABLE (bottom dock, 118 elements, click or drag)      │
└───────────────────────────────────────────────────────────────┘
```

- Click an element → Element mode shows its orbitals in the center.
- Drag an element into the viewport → it becomes a block in Builder mode.
- The center view can switch between **3D orbitals**, **glyph**, and **split view (both)**.

---

## 4. Functional requirements

### 4.1 Periodic table (bottom dock)

- All 118 elements in standard 18-column layout, lanthanides and actinides in separate rows.
- Color coding selectable: block (s/p/d/f), category, stability (has a stable isotope or not), data quality (measured vs predicted), nuclear binding energy per nucleon (AME2020, of a representative nuclide; estimates marked). Added 2026-11-24 at the owner's request (research/2026-11-24-binding-energy-per-nucleon).
- Hover shows symbol, name (ja/en), Z, standard atomic weight, ground-state configuration.

### 4.2 Element view (3D orbitals)

For the selected element:

- **All occupied orbitals** of the ground state, each drawn as an isosurface. Toggle per shell, subshell or single orbital.
- **Phase coloring**: positive and negative lobes of ψ in two colors (this is what makes p, d, f "balloons" readable).
- **Electron occupancy and spin**: each orbital shows 0, 1 or 2 electrons with ↑/↓ markers. Unpaired electrons (Hund's rule) are highlighted.
- **Size option**: schematic (all shells visible) or physical scale (radius from ⟨r⟩).
- **Info panel**:
  - Ground-state configuration (e.g. `[Ar] 3d⁶ 4s²`), term symbol (e.g. `⁵D₄`), full list of electrons with (n, l, m_l, m_s).
  - Number of unpaired electrons, total spin S, multiplicity.
  - Successive ionization energies (energy needed to remove electrons), electron affinity (energy released when adding one), electronegativity.
  - Isotopes: mass number, natural abundance, **stable or radioactive**, half-life, decay modes, nuclear spin and parity.
  - Data provenance for every value (source + measured / evaluated / predicted).
- Elements whose configuration is **predicted, not measured** (mainly Z ≥ 104) are clearly marked.

### 4.3 Geometric glyph representation

A 2D drawing of the atom that shows structure through regular geometry. Two modes:

**Mode 1 — Valence polygon (owner's concept).**
- Inner shells are concentric circles (one circle per filled shell, electron count printed on it).
- The outer shell is a **regular N-gon, where N = number of valence electrons**, with a circle inscribed in it (the circle stands for the probability region). Each corner is one electron.
  - Example: oxygen has 6 valence electrons → hexagon with an inscribed circle, 6 corners.
  - N = 1 → single point on a circle; N = 2 → two opposite points (a line); N = 0 never occurs for the outer shell of a neutral atom.
- Corner markers show spin (↑ / ↓) and whether the electron is paired.

**Mode 2 — Slot polygon (capacity view, used by the builder).**
- The outer shell is a regular polygon with as many corners as the shell's **valence capacity** (2 for H/He, 8 for s+p, 18 with d, 32 with f).
- Filled corner = electron, double marker = electron pair, hollow corner = **empty slot** (where an electron or a bond can attach — the "socket" of a block).

Both modes are defined purely by formulas (§6.3), so the same glyph can be regenerated exactly by another program or AI.

### 4.4 Molecule builder ("blocks")

- Drag atoms from the periodic table into the viewport; connect them with single, double, triple or dative bonds, or let the program propose bonds.
- Set total charge and spin multiplicity (or let the program choose the lowest-energy one).
- **Unstable and unusual combinations are allowed.** The program never refuses a structure; it reports how stable or unstable it is (§4.6).
- Live electron accounting per atom: valence electrons used in bonds, **lone pairs**, **unpaired electrons (radicals)**, **empty slots**, formal charge, octet / 18-electron status.
- Views: 3D ball-and-stick, 3D molecular orbitals (bonding / antibonding "balloons" of the molecule), glyph mode for every atom, and an MO energy-level diagram.
- Templates: common molecules (H₂, H₂O, CO₂, CH₄, NH₃, O₂, N₂, benzene, …) to start from.

### 4.5 Energy ledger ("where energy goes in and comes out")

For every built molecule, the program shows a ledger whose entries **add up to the total energy change**:

| Entry | Direction | Example |
|---|---|---|
| Ionization (removing an electron) | energy **in** | Na → Na⁺ + e⁻ |
| Electron attachment | energy **out** (usually) | Cl + e⁻ → Cl⁻ |
| Promotion / hybridization | energy **in** | C 2s²2p² → 2s¹2p³ |
| Bond formation | energy **out** | C + O → C=O |
| Strain, repulsion, unfavorable spin coupling | energy **in** | small rings, crowded atoms |

- In the 3D view, inputs and outputs are drawn as arrows at the atoms/bonds where they occur. Leftover electrons are drawn as lone-pair lobes and radical markers.
- Values are shown with their **method and uncertainty** (e.g. "GFN2-xTB, ±20 kJ/mol" or "DFT ωB97X-D/def2-TZVP").
- Every computed ledger satisfies a closure check: the entries sum to the computed total within numerical tolerance; otherwise the result is flagged.

### 4.6 Stability report

For each molecule:

1. **Bound or not**: energy relative to separated atoms / fragments.
2. **Survives geometry optimization**: does the structure stay connected, or does it fall apart into fragments?
3. **Minimum or saddle point**: number of imaginary vibrational frequencies.
4. **HOMO–LUMO gap** (reactivity indicator) and spin state.
5. **Lifetime estimate (later phase, experimental)**: lowest decomposition barrier ΔG‡ → rate k = (k_B T / h) · exp(−ΔG‡ / RT) (Eyring equation) → half-life t½ = ln 2 / k. Shown only as an order-of-magnitude class with an explicit warning: an error of 10 kJ/mol in the barrier changes the lifetime by a factor of about 50 at 298 K.

For isotopes (nuclear stability), half-lives are **measured or evaluated data** from NUBASE2020, not computed.

### 4.7 AI-readable export

Every element and every molecule can be exported as a bundle:

| File | Content | Standard |
|---|---|---|
| `*.json` | All data (configuration, quantum numbers, spins, isotopes, energies, ledger, stability, provenance) | JSON Schema in `schemas/` |
| `*.glb` | 3D model of orbitals / molecule; the full data JSON is embedded in glTF `extras` | glTF 2.0 (Khronos) |
| `*.cube` | Orbital values on a 3D grid (the numerical shape itself, not a picture) | Gaussian cube |
| `*.svg` | Glyph drawing with the glyph definition embedded in `<metadata>` | SVG 1.1 |
| `formulas.json` | Every formula used to make the shapes, with variables, units, parameter values and test vectors | §6.4 |
| `*.xyz`, `*.sdf` | Atom coordinates and bonds (molecules) | XYZ, MDL SDF |
| `*.molden` | Molecular orbitals (molecules) | Molden format |

Acceptance test for this feature: a fresh AI session (Claude and GPT) is given only an exported bundle and must correctly answer a fixed question set (e.g. number of unpaired electrons, shape of the 2p orbital, which atom releases energy). See §10, Phase 5.

### 4.8 AI tool interface (MCP server)

A Model Context Protocol server exposes the calculator to AI agents (Claude Code, Codex / GPT and others that support MCP):

- `list_elements`, `get_element(symbol)`
- `get_orbital(symbol, n, l, m, format)` → JSON / cube / glb
- `get_glyph(symbol, mode)` → SVG + definition
- `build_molecule(atoms, bonds, charge, multiplicity)`
- `compute(molecule_id, method)` → energy ledger, stability report, MOs
- `export(id, formats)`

A plain command-line interface with the same functions is provided for agents without MCP.

### 4.9 Localization

- All UI text through i18n keys. `ja` is the default; `en` was added in Phase 6a, with a language switch in the toolbar that is remembered per browser ([ADR 0009](decisions/0009-phase-6-scope.md)).
- Scientific symbols (orbital labels, units, formulas) are not translated.

---

## 5. Scientific model and accuracy tiers

The program always shows which tier produced a value.

| Tier | Method | Coverage | Runs in |
|---|---|---|---|
| **A — analytic approximation** | Hydrogen-like orbitals with an effective nuclear charge Z_eff (Clementi–Raimondi values where available, Slater's rules otherwise); real spherical harmonics | All 118 elements, instant | Browser |
| **B — ab initio atoms and molecules** | Hartree–Fock / DFT with PySCF; scalar-relativistic effective core potentials for heavy elements | Elements with suitable basis sets (target: Z ≤ 86 first) | Compute service |
| **B' — fast semi-empirical** | GFN2-xTB (via tblite) for geometry, quick energies, large or exotic molecules | Z ≤ 86 | Compute service |
| **C — relativistic** | Scalar-relativistic X2C (spin-free X2C-1e) with the all-electron Dyall v2z basis; no spin–orbit coupling ([ADR 0011](decisions/0011-tier-c-relativistic.md)) | All 118 elements; Z ≥ 104 flagged as predicted | Compute service (Phase 6c) |

Known limits that are stated in the UI and in exports:

- Only hydrogen has exact orbitals. All many-electron orbital shapes are approximations; the **angular shape** (s/p/d/f lobes) is exact in form, the **radial size and detail** depend on the tier.
- Ground-state configurations are **taken from evaluated data (NIST)**, not derived from the Aufbau rule, because about 20 elements are exceptions (Cr, Cu, Nb, Mo, Ru, Rh, Pd, Ag, Pt, Au, La, Ce, Gd, Ac, Th, Pa, U, Np, Cm, Lr, …).
- Configurations for Z ≥ 104 (and some below) are theoretical predictions.
- Molecular lifetimes are not computed directly; see §4.6.

---

## 6. Formula model

All shapes are generated from explicit formulas. These are documented here and exported in machine-readable form.

### 6.1 Atomic orbital (Tier A)

ψ_{n,l,m}(r, θ, φ) = R_{n,l}(r) · Y_{l,m}(θ, φ)

Radial part (hydrogen-like with effective charge Z_eff, ρ = 2 Z_eff r / (n a₀)):

R_{n,l}(r) = N_{n,l} · ρ^l · e^{−ρ/2} · L_{n−l−1}^{(2l+1)}(ρ)

N_{n,l} = sqrt( (2 Z_eff / (n a₀))³ · (n−l−1)! / (2n · (n+l)!) )

L is the generalized Laguerre polynomial. Y_{l,m} are **real** spherical harmonics (the standard p_x, p_y, p_z, d_xy, … forms).

Mean radius (used for "physical scale"): ⟨r⟩_{n,l} = (a₀ / (2 Z_eff)) · (3n² − l(l+1)).

Isosurface: the value c such that the region |ψ|² ≥ c contains 90 % of the probability (configurable). Lobes colored by sign(ψ).

Mesh generation: the field is sampled on a 3D grid and meshed with the marching tetrahedra algorithm (changed from marching cubes, which needs a third-party lookup table; see [ADR 0005](decisions/0005-element-viewer.md)).

### 6.2 Effective nuclear charge

Z_eff = Z − S, with S from Clementi–Raimondi (1963, 1967) computed values where available, otherwise Slater's rules (1930). The source used for each element is recorded in the data.

### 6.3 Glyph geometry

Center c, outer radius R, N corners. Coordinates are screen / SVG coordinates (y axis pointing down), so the first corner is at the top and corners proceed clockwise:

- Corner k (k = 0 … N−1): v_k = c + R · (cos θ_k, sin θ_k), θ_k = −π/2 + 2πk / N
- Probability circle radius: r_in = R · cos(π / N) for N ≥ 3 (the inscribed circle); for N = 1 and N = 2 there is no polygon, the corners lie on the circle and its radius is R
- Inner shell i (i = 1 … n−1): circle with radius r_i = R · i / n (schematic mode) or proportional to ⟨r⟩ (physical mode)
- Paired electrons on one corner: two markers offset by ±δ along the tangent direction. *Open question: the implementation follows §4.3 (one corner per electron) and draws a pair as two linked neighbouring corners; see [ADR 0005](decisions/0005-element-viewer.md).*

### 6.4 Machine-readable formula format

Each formula in `formulas.json` contains:

- `id`, `name`, `description`
- `latex` — for humans and AIs that read LaTeX
- `expr` — the same formula as a **MathJSON** expression tree (CortexJS MathJSON format), so it can be evaluated without parsing LaTeX
- `variables` — symbol, meaning, unit
- `parameters` — the concrete values used for this element / glyph (e.g. Z_eff, N, R)
- `reference_implementation` — path to the TypeScript and Python functions that implement it
- `test_vectors` — inputs and expected outputs, so another program can check its own evaluation
- `definition` (optional) — a text definition for a quantity that is not a closed form. One example is the 90 % isosurface level: its `expr` is the density |ψ|², and the definition explains how the level is chosen ([ADR 0008](decisions/0008-ai-interface.md)).

`expr` uses a project-defined subset of MathJSON. It is listed in ADR 0008. The TypeScript and Python evaluators of the project implement exactly this subset.

---

## 7. Data model (outline)

Full JSON Schemas live in `schemas/`. Outline of `element.json`:

```jsonc
{
  "schema": "quantumblocks/element/1",
  "Z": 8, "symbol": "O", "name": { "en": "Oxygen", "ja": "酸素" },
  "standard_atomic_weight": { "value": 15.999, "source": "CIAAW" },
  "ground_state": {
    "configuration": "[He] 2s2 2p4",
    "term_symbol": "3P2",
    "status": "evaluated",           // evaluated | theoretical | predicted (see data/manifest.json)
    "source": "NIST ASD",
    "electrons": [ { "n": 1, "l": 0, "ml": 0, "ms": 0.5 }, ... ],
    "unpaired": 2, "total_spin_S": 1, "multiplicity": 3
  },
  "orbitals": [
    { "label": "2p_z", "n": 2, "l": 1, "ml": 0, "occupancy": 2,
      "zeff": { "value": 4.453, "source": "Clementi-Raimondi 1963" },
      "tiers_available": ["A", "B"], "formula_ref": "orbital.hydrogenic" }
  ],
  "energies": {
    "ionization_eV": [ { "n": 1, "value": 13.618, "source": "NIST" } ],
    "electron_affinity_eV": { "value": 1.461, "source": "..." },
    "electronegativity_pauling": { "value": 3.44, "source": "..." }
  },
  "isotopes": [
    { "A": 16, "abundance": 0.99757, "stable": true, "spin_parity": "0+", "source": "NUBASE2020" },
    { "A": 15, "stable": false, "half_life": { "value": 122.27, "unit": "s" }, "decay": ["β+"], "source": "NUBASE2020" }
  ],
  "glyph": { "valence_electrons": 6, "valence_capacity": 8, "formula_ref": "glyph.polygon" },
  "provenance": { "generated_by": "quantumblocks-data 0.1.0", "generated_at": "..." }
}
```

(Values above illustrate the structure only; real values come from the data pipeline and are verified by tests.)

As built in Phase 1, the full definitions are `schemas/element.schema.json` and `schemas/element-index.schema.json`. Status values used across the data:

- `measured` — experimental values.
- `evaluated` — NIST ground states.
- `semi-empirical` — NIST `[ ]`.
- `theoretical` — NIST `( )`, and ground states for Z ≥ 104.
- `systematics` — values marked `#` in NUBASE / AME.
- `predicted` — Madelung configurations for Z = 109–118.

Conventions are in [ADR 0004](decisions/0004-element-data-conventions.md). Output files carry no timestamp, so that the build is reproducible; the source retrieval dates and hashes are in `data/manifest.json`.

`molecule.json` holds atoms, coordinates, bonds, charge, multiplicity, method, energy ledger, stability report, MO list and provenance.

---

## 8. Architecture and technology

```
QuantumBlocks/
├─ apps/web/            Browser app (UI, 3D, builder)
├─ packages/core/       Shared TypeScript: schemas, Tier A physics, glyph geometry, electron accounting
├─ services/compute/    Python compute service (quantum chemistry, Tier B/C)
├─ services/mcp/        MCP server for AI agents
├─ data/                Generated datasets with provenance (never hand-edited)
├─ tools/data-pipeline/ Scripts that download and convert source data
├─ schemas/             JSON Schemas
└─ docs/                Specification, architecture, decisions, third-party register
```

| Layer | Choice | Reason |
|---|---|---|
| Web app | TypeScript, Vite, React, three.js with react-three-fiber, Zustand, KaTeX, i18next | Standard, well-maintained, permissive licenses |
| Orbital meshing | Marching cubes in a Web Worker (own implementation) | Keeps UI responsive; no heavy dependency |
| Compute service | Python ≥ 3.12, FastAPI, PySCF, tblite (GFN2-xTB), pyberny, RDKit, NumPy, SciPy | De-facto open-source quantum-chemistry stack; licenses in THIRD_PARTY.md |
| AI interface | MCP server (official MCP SDK) + CLI | Works with Claude and GPT / Codex |
| Tests | Vitest, Playwright (web); pytest (compute) | |

### 8.1 Environment constraints (verified on the owner's PC, 2026-11-06)

| Item | Status |
|---|---|
| Node.js | v26.2.0 installed |
| Python | 3.14.5 installed |
| Git / GitHub CLI | 2.54.0 / 2.101.0, signed in |
| WSL2 | **Not installed** |
| Docker | **Not installed** |

Correction (2026-11-07): the first draft said PySCF needs WSL2. That was wrong. PySCF 2.15.0 ships a native Windows wheel, and it was tested on this PC (Python 3.14.5): H₂O RHF/cc-pVDZ and an Fe UHF/def2-SVP quintet both converged. The **PySCF tier runs natively on Windows**.

**tblite (GFN2-xTB) has no Windows build**, so only the fast semi-empirical tier (B') needs WSL2 (Ubuntu) or a Linux machine. Installing WSL2 changes system settings and must be done by the owner (`wsl --install` in an administrator terminal, then restart). It is needed from Phase 4. See `docs/decisions/0002-compute-runtime.md`.

---

## 9. Non-functional requirements

- **Correctness over appearance**: every displayed number has a source or a method label.
- **Reproducibility**: datasets are generated by scripts from pinned source versions; computed results store method, basis set, program versions and input.
- **Performance**: element switch < 300 ms for Tier A; UI never blocks during computation (workers / async jobs with progress).
- **Real data safety**: the owner's saved molecules are never deleted or overwritten without confirmation; tests use sample data only.
- **Accessibility**: keyboard navigation of the periodic table; color is never the only carrier of information (phase also shown by pattern / legend).

---

## 10. Phases and acceptance criteria

| Phase | Deliverable | Done when |
|---|---|---|
| **0 Foundation** | This spec, repository, monorepo skeleton, third-party register with verified license terms, CI | Owner approves spec; every planned source has a verified license entry |
| **1 Element data** | 118-element dataset + JSON Schemas + data pipeline | Configurations match NIST for all elements NIST covers; every value has provenance; schema validation passes |
| **2 Element viewer** | Periodic table dock, Tier A 3D orbitals, glyph (both modes), info panel, Japanese UI | All 118 elements render; orbital normalization ∫\|ψ\|² dV = 1 ± 1 %; radial node count = n−l−1 and angular node count = l for every orbital; glyph corner count tests pass |
| **3 Builder (browser)** | Blocks, bonds, electron accounting, lone pairs / radicals / slots, VSEPR geometry, table-based energy estimate (labeled approximate) | CO₂ linear (180°), H₂O bent, CH₄ tetrahedral; electron accounting correct for a fixed test set incl. radicals and ions |
| **4 Compute service** | PySCF service (native Windows) + xTB (WSL2), Tier B atomic orbitals, molecular orbitals, geometry optimization, energy ledger, stability report | Reference molecules within stated tolerance of NIST CCCBDB values; ledger closure check passes; unstable test structures produce a report instead of an error |
| **5 AI interface** | Export bundles, `formulas.json`, MCP server, CLI, agent documentation | Claude and GPT, given only an exported bundle, answer the fixed question set correctly; formula test vectors reproduce in both TS and Python |
| **6 Advanced** | Barrier search + Eyring lifetime class, Tier C relativistic, English UI, collaborator onboarding | Split into sub-phases 6a–6d, each with its own gate: [ADR 0009](decisions/0009-phase-6-scope.md) |

Each phase ends with tests passing, a review (GPT review when available, see §13), and owner sign-off.

---

## 11. Verification strategy

- **Reference data tests**: configurations and ionization energies vs NIST; isotope data vs NUBASE2020; molecular geometries and energies vs NIST CCCBDB.
- **Mathematical property tests**: normalization, orthogonality of orbitals, node counts, symmetry of real spherical harmonics, glyph geometry.
- **Cross-implementation tests**: the TypeScript and Python implementations of each formula produce the same values on the shared test vectors.
- **Ledger closure**: energy entries sum to the total.
- **Visual regression**: Playwright screenshots of selected elements and molecules.
- Results that are assumptions rather than verified values are labeled as such in code, data and UI.

---

## 12. Licensing and attribution policy

- Non-commercial personal research, but **every** dependency, dataset, basis set and scientific method is recorded in `docs/THIRD_PARTY.md` with name, version, license, URL, how it is used, and the required citation.
- The app has a **Credits** screen generated from that register.
- License terms are **verified from the original source in Phase 0** before a dependency is added; entries not yet verified are marked "unverified".
- Automated checks: `license-checker` (npm) and `pip-licenses` (Python) in CI; a build fails if a dependency is missing from the register.
- GPL-licensed code (e.g. Open Babel) is not used, so the project keeps a free choice of its own license. LGPL libraries (tblite / xtb) are used as separate, unmodified libraries.
- Share-alike data (CC BY-SA) is avoided where an equivalent public-domain or CC BY source exists.
- Scientific methods and published values (Slater's rules, Clementi–Raimondi Z_eff, basis sets, functionals) are cited in the register and in the exported data.
- The repository stays **private** until the license review is complete and the owner decides otherwise.

---

## 13. Collaboration workflow

- **Claude** — developer for the initial phases.
- **GPT / Codex** — independent reviewer at the end of each phase and before pull requests (via the owner's `gpt-review` workflow). It was unavailable while Phases 0–6 were built; all phases were then reviewed retroactively and approved on 2026-11-18 (`docs/reviews/gpt-reviews-2026-11-18.md`).
- **T-san** — not a person: the owner's workspace application on the owner's PC, which runs the Claude CLI, the Codex / GPT CLI and the GitHub CLI with several accounts and models in one place (clarified by the owner, 2026-11-17). The two-AI development may later run there. It works through a GitHub account: with the owner's own account it already has access; with a separate account, that account is invited with **write** access (owner's decision, 2026-11-17; never admin). `CONTRIBUTING.md` describes setup and workflow, and `AGENTS.md` (for Codex / GPT) and `CLAUDE.md` (for Claude) describe the conventions so that any contributor or agent can pick up the work.
- Work happens on feature branches with pull requests; `main` is always buildable.
- Architectural decisions are recorded as short ADRs in `docs/decisions/`.

---

## 14. Open questions

| # | Question | Owner |
|---|---|---|
| 1 | Final product name (working title: QuantumBlocks) | Owner |
| 2 | ~~License for the project's own code~~ — **decided: MIT**, data under each source's terms ([ADR 0003](decisions/0003-license-and-geometry-optimizer.md)) | Owner |
| 3 | GitHub repository visibility (recommendation: private until §12 review is done) | Owner |
| 4 | When to install WSL2 (needed for xTB only; Phase 4 runs PySCF natively, and the xTB path is tested on Linux CI — [ADR 0007](decisions/0007-compute-service.md)) | Owner |
| 8 | ~~geomeTRIC vs pyberny~~ — **decided: pyberny** ([ADR 0003](decisions/0003-license-and-geometry-optimizer.md)) | Owner |
| 5 | T-san's GitHub account and role — **role decided: write** (2026-11-17); T-san is the owner's workspace application, not a person (§13). An invitation is needed only if it uses a GitHub account other than the owner's | Owner |
| 6 | ~~Open source of bond-energy reference values for the Phase 3 approximate ledger~~ — **decided: average bond energies derived from the NASA Glenn thermodynamic database (Apache-2.0)**; records citing TRC or Barin excluded; four records whose enthalpy of formation cites TRC (C₂H₄, C₂H₂, CH₃OH, CF₄) are kept by owner decision of 2026-11-10 ([ADR 0006](decisions/0006-molecule-builder.md), THIRD_PARTY.md §5) | Owner |
| 7 | ~~Basis-set and method coverage for Z > 86 (Tier C)~~ — **decided: sfX2C-1e with Dyall v2z for Z = 1–118** ([ADR 0011](decisions/0011-tier-c-relativistic.md)) | Claude, Phase 6c |

## 15. Risks

| Risk | Mitigation |
|---|---|
| xTB (tblite) does not run on native Windows | PySCF runs natively; xTB in WSL2 or on Linux; browser-only phases 1–3 deliver value first |
| Heavy elements and exotic molecules make calculations slow or fail to converge | Job queue with time limits, xtb first, report failure as a result rather than crashing |
| Users read approximate values as exact | Tier and method label on every value; uncertainty ranges |
| A data source's license turns out to be restrictive | Phase 0 verification before use; alternative sources listed in the register |
| Scope is large | Strict phase gates; each phase is usable on its own |
