# Third-Party Register

Every library, dataset, basis set and scientific method used by QuantumBlocks is listed here.
The in-app Credits screen is generated from this file.

Usage context: personal, non-commercial research in a **private** repository. Attribution is given for every entry regardless of license.

**Status values**

| Status | Meaning |
|---|---|
| `verified` | License or terms read at the original source on the date given |
| `in use` | Verified and added to the codebase, version pinned |
| `unverified` | Terms could not be read automatically; must be checked by a person before use |
| `on hold` | Verified, but a condition needs an owner decision before use |
| `rejected` | Not used (reason given) |

Software licenses were read from each project's own license file through the GitHub API (`gh api repos/<owner>/<repo>/license`) on **2026-11-07**. Dataset terms were read from the publisher pages listed, on the same date.

### Package index (checked automatically)

`tools/check-licenses.mjs` fails the build if a **direct** dependency in any `package.json` or `pyproject.toml` is not listed here. **Transitive** dependencies are covered by the automated license audit (`license-checker` for npm, `pip-licenses` for Python) against the allowlist in that script. The Credits screen shows this register; it does not list every transitive package (the audit reports do).

| Package | Ecosystem | Entry |
|---|---|---|
| `typescript` | npm | TypeScript |
| `vite`, `@vitejs/plugin-react` | npm | Vite (plugin: MIT, github.com/vitejs/vite-plugin-react) |
| `react`, `react-dom`, `@types/react`, `@types/react-dom` | npm | React (types: MIT, DefinitelyTyped) |
| `i18next`, `react-i18next` | npm | i18next, react-i18next |
| `vitest` | npm | Vitest |
| `ajv` | npm | Ajv (validates `data/` against `schemas/` in tests) |
| `three`, `@types/three` | npm | three.js (types: MIT, DefinitelyTyped) |
| `@react-three/fiber` | npm | @react-three/fiber |
| `@types/node` | npm | Node.js type definitions (MIT, DefinitelyTyped; used by tests that read `data/`) |
| `license-checker` | npm | license-checker |
| `@modelcontextprotocol/server`, `@modelcontextprotocol/client` | npm | MCP TypeScript SDK v2 (§3; client: dev only, for the stdio tests) |
| `zod` | npm | Zod (§3; tool input schemas of the MCP server) |
| `pyscf` | PyPI | PySCF |
| `tblite` | PyPI | tblite |
| `pyberny` | PyPI | pyberny |
| `fastapi` | PyPI | FastAPI |
| `starlette` | PyPI | Starlette |
| `pydantic`, `pydantic-core` | PyPI | Pydantic |
| `uvicorn` | PyPI | Uvicorn |
| `psutil` | PyPI | psutil |
| `httpx2` | PyPI | httpx2 (dev: FastAPI / Starlette test client) |
| `pytest` | PyPI | pytest |
| `pip-licenses` | PyPI | pip-licenses |
| `setuptools` | PyPI | setuptools (build backend, and a runtime dependency of PySCF; MIT) |

Notable transitive dependencies: `lightningcss` (MPL-2.0, pulled in by Vite; used unmodified), `spdx-*` data packages (CC0-1.0 / CC-BY-3.0, pulled in by license-checker), `h5py` (BSD-3-Clause, pulled in by PySCF).

Compute service transitive dependencies are pinned in `services/compute/constraints.txt` (every version released on or before 2026-10-27, dates read from PyPI on 2026-11-10). Notable ones, licenses read through the GitHub API or PyPI metadata on 2026-11-10:

| Package | Version | Pulled in by | License |
|---|---|---|---|
| `molsym` | 1.3.0 | pyberny | MIT (github.com/NASymmetry/MolSym/blob/main/LICENSE.txt) |
| `opentelemetry-api` | 1.45.1 | FastAPI (required dependency) | Apache-2.0 (github.com/open-telemetry/opentelemetry-python/blob/main/LICENSE) |
| `truststore` | 0.10.5 | httpx2 / httpcore2 (dev only) | MIT (github.com/sethmlarson/truststore/blob/main/LICENSE) |
| `httpcore2` | 2.16.0 | httpx2 (dev only) | BSD-3-Clause (PyPI license expression; same repository as httpx2) |
| `setuptools` | 84.2.1 | PySCF (declared runtime dependency) | MIT (PyPI license expression) |
| `scipy`, `h5py`, `numpy` | 1.18.1, 3.16.0, 2.5.4 | PySCF | BSD-3-Clause (see the rows below) |
| `anyio`, `click`, `h11`, `idna`, `annotated-doc`, `annotated-types`, `typing-extensions`, `typing-inspection` | see constraints.txt | Starlette, Uvicorn, Pydantic, FastAPI | MIT / BSD-3-Clause / PSF-2.0 (PyPI license expressions; h11 is MIT per its repository) |
| `cffi`, `pycparser` | 2.1.1, 3.12 | tblite (Linux xtb extra only) | MIT-0, BSD-3-Clause (PyPI license expressions) |

The CI license audit (`pip-licenses`, GPL / AGPL fail list) covers all of them on Linux and Windows.

---

## 1. Software — web app

| Name | Purpose | License | Source of license | Status |
|---|---|---|---|---|
| TypeScript | Language | Apache-2.0 | github.com/microsoft/TypeScript/blob/main/LICENSE.txt | verified |
| Vite | Build tool / dev server | MIT | github.com/vitejs/vite/blob/main/LICENSE | verified |
| React | UI framework | MIT | github.com/facebook/react (LICENSE) | verified |
| three.js | 3D rendering | MIT | github.com/mrdoob/three.js/blob/dev/LICENSE | in use (0.186.1, with @types/three 0.186.0) |
| @react-three/fiber | React renderer for three.js | MIT | github.com/pmndrs/react-three-fiber/blob/master/LICENSE | in use (9.8.2) |
| @react-three/drei | three.js helpers | MIT | github.com/pmndrs/drei/blob/master/LICENSE | verified |
| Zustand | State management | MIT | github.com/pmndrs/zustand/blob/main/LICENSE | verified |
| KaTeX | Formula display | MIT | github.com/KaTeX/KaTeX/blob/main/LICENSE | verified |
| i18next | Localization core | MIT | github.com/i18next/i18next/blob/master/LICENSE | verified |
| react-i18next | Localization for React | MIT | github.com/i18next/react-i18next/blob/master/LICENSE | verified |
| CortexJS Compute Engine (MathJSON) | Machine-readable formula trees | MIT | github.com/cortex-js/compute-engine/blob/main/LICENSE | verified |
| Ajv | JSON Schema validation | MIT | github.com/ajv-validator/ajv/blob/master/LICENSE | in use (8.20.0, tests) |
| Vitest | Unit tests | MIT | github.com/vitest-dev/vitest/blob/main/LICENSE | verified |
| Playwright | End-to-end and visual tests | Apache-2.0 | github.com/microsoft/playwright/blob/main/LICENSE | verified |
| license-checker | npm license audit in CI | BSD-3-Clause (Yahoo Inc. text) | github.com/davglass/license-checker/blob/master/LICENSE | verified |

## 2. Software — compute service

| Name | Purpose | License | Source of license | Status |
|---|---|---|---|---|
| Python | Language | PSF License | python.org | verified (well-known; not re-read) |
| PySCF | Hartree–Fock / DFT / X2C quantum chemistry | Apache-2.0 | github.com/pyscf/pyscf/blob/master/LICENSE | in use (2.15.0). **Exception to the two-week rule:** released 2026-11-05, the first release with a Windows wheel, which ADR 0002 depends on (ADR 0007). `pyscf[geomopt]` is **not** used, because it pulls in geomeTRIC (on hold, section 4); pyberny is a direct dependency instead |
| tblite | GFN2-xTB semi-empirical method | LGPL-3.0 | github.com/tblite/tblite/blob/main/COPYING | verified |
| pyberny | Geometry optimization | MPL-2.0 (file-level copyleft; used unmodified) | github.com/pyberny/pyberny/blob/master/LICENSE | in use (0.7.0), re-read 2026-11-10 |
| RDKit | Molecule handling, SDF/XYZ I/O | BSD-3-Clause | github.com/rdkit/rdkit/blob/master/license.txt | verified |
| NumPy | Numerics | BSD-3-Clause (plus bundled 0BSD, MIT, Zlib, CC0-1.0 parts) | github.com/numpy/numpy/blob/main/LICENSE.txt; PyPI license expression | verified |
| SciPy | Numerics | BSD-3-Clause | github.com/scipy/scipy/blob/main/LICENSE.txt | verified |
| FastAPI | HTTP API | MIT | github.com/fastapi/fastapi/blob/master/LICENSE | in use (0.162.0), re-read 2026-11-10 |
| Starlette | Web layer under FastAPI | BSD-3-Clause | github.com/Kludex/starlette/blob/main/LICENSE.md | in use (1.10.0), read 2026-11-10 |
| Pydantic, pydantic-core | Request and response models | MIT | github.com/pydantic/pydantic/blob/main/LICENSE; github.com/pydantic/pydantic-core/blob/main/LICENSE | in use (2.14.1 / 2.50.1), read 2026-11-10 |
| Uvicorn | ASGI server | BSD-3-Clause | github.com/Kludex/uvicorn/blob/main/LICENSE.md | in use (0.54.0), re-read 2026-11-10 |
| psutil | Physical core count for worker threads and job concurrency (ADR 0007); also a PySCF dependency on Windows | BSD-3-Clause | github.com/giampaolo/psutil/blob/master/LICENSE | in use (7.2.2, released 2026-01-28), read 2026-11-10 |
| httpx2 | HTTP client behind the FastAPI / Starlette `TestClient` (tests only; Starlette prefers it over httpx, which gives a deprecation warning) | BSD-3-Clause | github.com/pydantic/httpx2/blob/main/LICENSE.md | in use (2.16.0, dev), read 2026-11-10 |
| basis_set_exchange (Python library) | Generating the citation list for each basis set used | BSD-3-Clause | github.com/MolSSI-BSE/basis_set_exchange/blob/master/LICENSE | verified |
| pytest | Tests | MIT | github.com/pytest-dev/pytest/blob/main/LICENSE | verified |
| pip-licenses | Python license audit in CI | MIT | github.com/raimon49/pip-licenses/blob/master/LICENSE | verified |

### Platform notes (checked on PyPI, 2026-11-07)

| Package | Version | Windows wheel | Linux wheel |
|---|---|---|---|
| pyscf | 2.15.0 | yes (`py3-none-win_amd64`) | yes |
| tblite | 0.8.0 | **no** | yes |
| rdkit | 2026.9.1 | yes | yes |
| numpy / scipy | 2.5.4 / 1.18.1 | yes | yes |

tblite (GFN2-xTB) has no Windows build, so the fast semi-empirical tier needs WSL2 (or a Linux machine). See `docs/decisions/0002-compute-runtime.md`.

## 3. Software — AI interface

| Name | Purpose | License | Source of license | Status |
|---|---|---|---|---|
| MCP TypeScript SDK v2: `@modelcontextprotocol/server` 2.4.0, `@modelcontextprotocol/client` 2.4.0 (dev), with their dependency `@modelcontextprotocol/core` 2.4.0 | MCP server over stdio (`services/mcp`, ADR 0008); the client only in tests | npm `license` field Apache-2.0. The tarball LICENSE states the MIT → Apache-2.0 transition: new contributions Apache-2.0, contributions without relicensing consent remain MIT; it contains the Apache-2.0 text and an MIT notice ("Copyright (c) 2024-2025 Model Context Protocol a Series of LF Projects, LLC.") | `node_modules/@modelcontextprotocol/server/LICENSE` of the installed 2.4.0 tarball (read 2026-11-11); repository LICENSE github.com/modelcontextprotocol/typescript-sdk/blob/main/LICENSE | in use |
| Zod 4.6.7 (`zod`) | Input schemas of the MCP tools (the SDK v2 requires zod ^4.2) | MIT ("Copyright (c) 2025 Colin McDonnell") | `node_modules/zod/LICENSE` of the installed 4.6.7 tarball (read 2026-11-11); github.com/colinhacks/zod | in use |
| MCP Python SDK | Alternative MCP server | MIT | github.com/modelcontextprotocol/python-sdk/blob/main/LICENSE | verified (not used) |

Installed with `npm install --before=2026-10-28T23:59:59Z` (every package published on or before that date); the lockfile is committed. The v1 line `@modelcontextprotocol/sdk` (1.32.2, MIT) is not used: it is the maintenance line until about January 2027 (ADR 0008).

**npm dependencies of the SDK** (covered by `license-checker`): `jose` 6.2.13, `cross-spawn` 7.0.6, `eventsource` 3.0.7, `eventsource-parser` 3.1.1, `pkce-challenge` 5.0.1, `path-key` 3.1.1, `shebang-command` 2.0.0, `shebang-regex` 3.0.0 (MIT); `isexe` 2.0.0, `which` 2.0.2 (ISC). All of these are pulled in by the client package, which is a dev dependency.

**Code bundled into the SDK `dist` files.** The v2 packages ship third-party code compiled into their own `dist/*.mjs`/`*.cjs` files, so these are not separate npm packages and `license-checker` cannot see them. Their notices are not in the SDK tarball LICENSE. Versions are the `name@version` paths found in the installed 2.4.0 `dist` files (2026-11-11); licenses are each project's published license.

| Bundled package | Version | License | Purpose in the SDK |
|---|---|---|---|
| `ajv` | 8.18.0 | MIT | JSON Schema validation (default validator provider) |
| `ajv-formats` | 3.0.1 | MIT | Format keywords for Ajv |
| `@cfworker/json-schema` | 4.1.1 | MIT | Alternative JSON Schema validator provider |
| `content-type` | 1.0.5 | MIT | Content-Type header parsing |
| `fast-deep-equal` | 3.1.3 | MIT | Deep equality (Ajv dependency) |
| `json-schema-traverse` | 1.0.0 | MIT | Schema traversal (Ajv dependency) |
| `fast-uri` | 3.1.8 | BSD-3-Clause | URI parsing (Ajv dependency). Not the same version as any separately installed `fast-uri`. |
| `json-schema-typed` | 8.0.2 | BSD-2-Clause ("Original source code is copyright (c) 2019-2025 Remy Rylan"; the JSON Schema documentation comments are copyright the IETF Trust and the JSON Schema specification authors, as listed in its LICENSE.md) | JSON Schema draft 2020-12 type declarations, copied with their documentation comments into the server's `dist/types-*.d.mts`/`*.d.cts` files (types only, no runtime code). License read from `LICENSE.md` at tag v8.0.2 of github.com/RemyRylan/json-schema-typed and the npm `license` field of 8.0.2 (2026-11-17); later versions (9.x) are BSD-3-Clause. |

The dev-only client package (`@modelcontextprotocol/client`) also inlines `jose` 6.2.2 type declarations into its `dist` (MIT; `jose` 6.2.13 is installed separately and covered by `license-checker`).

## 4. On hold and rejected software

| Name | Status | Reason |
|---|---|---|
| geomeTRIC | on hold | Its license is "BSD 3-clause Non-AI License": BSD-3 terms plus a clause that forbids including its source or binaries in AI training datasets. Using it as an installed dependency does not do that, but the clause is non-standard and this project is AI-facing. pyberny (MPL-2.0) is used instead unless the owner decides otherwise. |
| Open Babel | rejected | GPL-2.0 would constrain the license choice of the whole project; RDKit covers the needs. |
| Periodic-Table-JSON (Bowserinator) | rejected | CC BY-SA 3.0 (share-alike). Element metadata is taken from primary sources instead. |

## 5. Data sources

| Dataset | Used for | Terms found at source | Status |
|---|---|---|---|
| **NUBASE2020** — F. G. Kondev, M. Wang, W. J. Huang, S. Naimi, G. Audi, Chin. Phys. C 45, 030001 (2021), doi:10.1088/1674-1137/abddae | Isotopes: half-lives, decay modes, spin/parity, isomers, natural abundances | CC BY 3.0; further distribution must keep attribution to authors, title, journal citation and DOI (iopscience.iop.org article page) | in use — `nubase_4.mas20.txt` from the AMDC distribution (www-nds.iaea.org/amdc), retrieved 2026-11-07, pinned by sha256 |
| **AME2020** — W. J. Huang et al., Chin. Phys. C 45, 030002 (2021); M. Wang, W. J. Huang, F. G. Kondev, G. Audi, S. Naimi, Chin. Phys. C 45, 030003 (2021), doi:10.1088/1674-1137/abddaf | Atomic masses (measured and estimated); binding energy per nucleon B/A | CC BY 3.0, same attribution condition | in use — `mass_1.mas20.txt` (AMDC), retrieved 2026-11-07, pinned by sha256 |
| **NIST Atomic Spectra Database** (SRD 78) — A. Kramida, Yu. Ralchenko, J. Reader and NIST ASD Team, version 5.12 (2024), doi:10.18434/T4W30F | Ground-state configurations, term symbols, ionization energies | "Copyright by the U.S. Department of Commerce on behalf of the United States. All rights reserved." NIST also states it may charge for the data in the future. NIST asks to be acknowledged as the source. | in use — ionization-energy query for all elements and ion stages (CSV), retrieved 2026-11-07, pinned by sha256. NIST ASD has ground states for Z = 1–108 only. **Use with citation in the private repository; re-check before any public release, including the stored copy in `tools/data-pipeline/sources/`** |
| Test reference values (not stored in `data/`) — electron affinities of H, O, F, Cl from T. Andersen, H. K. Haugen, H. Hotop, J. Phys. Chem. Ref. Data 28, 1511 (1999), doi:10.1063/1.556047, Table 3; D0(H2) = 36118.07 cm⁻¹ = 432.07 kJ/mol from J. Liu et al., J. Chem. Phys. 130, 174306 (2009), doi:10.1063/1.3120443 | Assertions in `tools/data-pipeline/tests/test_thermochemistry.py` that the NASA-derived values are parsed correctly | © AIP / ACS; individual values quoted for testing with citation | verified — **test reference values only, with citation**; Andersen et al. (doi:10.1063/1.556047) and Liu et al. (doi:10.1063/1.3120443) checked against Crossref 2026-11-18 |
| Barrier test reference values (not stored in `data/`) — NH₃ inversion, electronic barrier 1773 ± 13 cm⁻¹: R. Al Derzi, T. Furtenbacher, J. Tennyson, S. N. Yurchenko, A. G. Császár, J. Quant. Spectrosc. Radiat. Transf. 161, 117 (2015); HCN → HNC barrier 16 809.4 cm⁻¹ and isomerization energy 5312.8 cm⁻¹: V. Yu. Makhnev, A. A. Kyuberis, N. F. Zobov, L. Lodi, J. Tennyson, O. L. Polyansky, J. Phys. Chem. A 122, 1326 (2018) | Assertions in `services/compute/tests/test_saddle_reference.py` (ADR 0010 gate) | © the publishers; individual values quoted for testing with citation | verified — values read from the authors' preprints via web search (2026-11-17); citations checked against Crossref 2026-11-18: Al Derzi et al. doi:10.1016/j.jqsrt.2015.03.034 (pp. 117–130), Makhnev et al. doi:10.1021/acs.jpca.7b10483 (pp. 1326–1343) |
| **NIST CCCBDB** (SRD 101), Release 22, May 2022, ed. R. D. Johnson III, doi:10.18434/T47C7Z | Reference geometries and energies for tests only | "© 2015 copyright by the U.S. Secretary of Commerce … All rights reserved." No reuse statement. | verified — **test reference values only, with citation** |
| IUPAC/CIAAW standard atomic weights — T. Prohaska et al., Standard atomic weights of the elements 2021 (IUPAC Technical Report), Pure Appl. Chem. 94, 573 (2022), doi:10.1515/pac-2019-0603, with the CIAAW 2024 revisions for Gd, Lu and Zr | Standard and abridged atomic weights; IUPAC element names and symbols | Website states no reuse terms; footer "© CIAAW". Values are cited from the published IUPAC technical report. | in use — tables from www.ciaaw.org, retrieved 2026-11-07, pinned by sha256. Report citation checked against Crossref 2026-11-18 (Pure Appl. Chem. 94, 573–600) |
| **NASA Glenn thermodynamic database** — B. J. McBride, M. J. Zehe, S. Gordon, NASA Glenn Coefficients for Calculating Thermodynamic Properties of Individual Species, NASA/TP-2002-211556 (2002); file `data/thermo.inp` of NASA CEA (github.com/nasa/cea) | Enthalpies of formation (298.15 K) and H298−H0 of gas-phase atoms, ions and molecules → atomization energies, average bond energies and electron affinities at 0 K (`data/thermochemistry.json`, `energies.electron_affinity_eV`) | Apache-2.0 (Copyright 2025 United States Government as represented by the Administrator of NASA). `NOTICE.txt` lists `data/thermo.inp` and NASA/TP-2002-211556. Apache-2.0 §4 requires LICENSE and NOTICE to accompany every copy: stored as `sources/nasa_cea_LICENSE.txt` and `sources/nasa_cea_NOTICE.txt`, pinned like the data. License review 2026-11-07 | in use — commit 4c5c612efa2002a94e3a5a1f33b1674d55c65340 (tag v3.3.4), stored unmodified as `nasa_glenn_thermo.inp`, sha256 fa774657…884363. **Records from the TRC Thermodynamic Tables (reference code `n`, 49 records) and Barin (code `bar`, 8 records) are excluded** from all derived values (list in `data/manifest.json`). Open point: four records with other codes take their enthalpy of formation from TRC according to their comments: C2H2, CH3OH and CF4 ("Hf:TRC(…)"), and C2H4 (comment begins "TRC(4/88)", so possibly the whole record). They feed C=C, C≡C, C–O and C–F. They are used (the file is Apache-2.0 as a whole, and enthalpies of formation are facts), and each comment is kept as `nasa_comment`. **Owner decision 2026-11-10: keep them.** |
| **Pyykkö covalent radii**, from the **mendeleev** package database — P. Pyykkö, M. Atsumi, Chem. Eur. J. 15, 186 (2009), doi:10.1002/chem.200800987 (single); P. Pyykkö, M. Atsumi, Chem. Eur. J. 15, 12770 (2009), doi:10.1002/chem.200901472 (double); P. Pyykkö, S. Riedel, M. Patzschke, Chem. Eur. J. 11, 3511 (2005), doi:10.1002/chem.200401299 (triple) | Covalent radii (pm) for single, double and triple bonds (`covalent_radius_pm` in every element file) | mendeleev (github.com/lmmentel/mendeleev): MIT, Copyright 2015 Lukasz Mentel; `LICENSE` stored as `sources/mendeleev_LICENSE.txt`. License review 2026-11-07 | in use — `mendeleev/elements.db` (SQLite) at commit bd4716bff94c7acf22210d6ffb75dbd1fcc4f9bc (tag v1.3.0), sha256 8a6312b5…ffd717. **Only the columns `covalent_radius_pyykko`, `covalent_radius_pyykko_double`, `covalent_radius_pyykko_triple` are read**; other columns (several CRC-derived) are never read. The stored copy still contains them: re-check before any public release of `tools/data-pipeline/sources/` |
| Japanese element names | `name.ja` in the element data | Names are facts; entered by the maintainers (`tools/data-pipeline/sources/element_names_ja.tsv`) | in use — **not yet checked against the Chemical Society of Japan list** |
| IAEA LiveChart of Nuclides | Optional convenience access to nuclear data | Could not be read: the IAEA NDS site refuses automated requests (HTTP 402) | unverified — not used; NUBASE2020 is used directly |
| PubChem Periodic Table | Optional cross-check | PubChem citation page blocked by a browser check; NCBI policy defers to each data's copyright holder | unverified — not used as a data source |
| Dyall relativistic basis sets (`dyall-v2z`, bundled in PySCF 2.15) — K. G. Dyall, Theor. Chem. Acc. (1998–2016) and Zenodo (2023), doi:10.5281/zenodo.7574629; per-element references in `docs/references/dyall-v2z.txt` | Tier C all-electron calculations, Z = 1–118 (ADR 0011) | Published scientific values; distributed in the PySCF package (Apache-2.0); citation required (BSE) | in use — per-element citations generated with basis_set_exchange 0.12 on 2026-11-18: `docs/references/dyall-v2z.txt` (BSE lists Sc–Zn, Fr, Ra as unpublished) |
| Basis sets (bundled in PySCF, catalogued by Basis Set Exchange) | Tier B/C calculations | BSE asks to cite B. P. Pritchard et al., J. Chem. Inf. Model. 59, 4814 (2019), doi:10.1021/acs.jcim.9b00725; each basis set also has its own original references, generated with the BSE library | verified (citation requirement) |

## 6. Scientific methods and published values (citations)

| Method / values | Citation | Status |
|---|---|---|
| Slater's rules for shielding | J. C. Slater, Phys. Rev. 36, 57 (1930), doi:10.1103/PhysRev.36.57 | in use (Z_eff for all elements); citation checked against Crossref 2026-11-18, textbook values reproduced in tests |
| Madelung (n + l) rule | Rule-based filling order; used only for Z = 109–118, which NIST ASD does not cover | in use; labeled `predicted` |
| Hund's first rule | Electron spin assignment within each subshell | in use; labeled as a method in the data |
| Average bond energies derived by this pipeline | Atomization energies at 0 K from the NASA Glenn data (thermal-electron convention), shared among the bonds of each reference molecule's Lewis structure, using bond values derived from simpler molecules first. Standard textbook procedure; values are this pipeline's own, not a literature compilation | in use (`data/thermochemistry.json`, method id `average-bond-energies`, status `derived`) |
| Effective nuclear charges | E. Clementi, D. L. Raimondi, J. Chem. Phys. 38, 2686 (1963), doi:10.1063/1.1733573; E. Clementi, D. L. Raimondi, W. P. Reinhardt, J. Chem. Phys. 47, 1300 (1967), doi:10.1063/1.1712084 | not used (Slater's rules are used); checked against Crossref 2026-11-18 |
| GFN2-xTB | C. Bannwarth, S. Ehlert, S. Grimme, J. Chem. Theory Comput. 15, 1652 (2019), doi:10.1021/acs.jctc.8b01176 | in use (Tier B'); checked against Crossref 2026-11-18 |
| PySCF | Q. Sun et al., J. Chem. Phys. 153, 024109 (2020), doi:10.1063/5.0006074 | in use; checked against Crossref 2026-11-18 |
| Eyring equation | H. Eyring, J. Chem. Phys. 3, 107 (1935), doi:10.1063/1.1749604 | in use (lifetime class, ADR 0010; `lifetime.ts`, `lifetime.py`); checked against Crossref 2026-11-18 |
| Spin-free one-electron exact two-component Hamiltonian (sfX2C-1e) | W. Liu, D. Peng, J. Chem. Phys. 131, 031104 (2009), doi:10.1063/1.3159445 (as implemented in PySCF) | in use (Tier C, ADR 0011); checked against Crossref 2026-11-18 |
| Mura–Knowles radial grid | M. E. Mura, P. J. Knowles, J. Chem. Phys. 104, 9848 (1996), doi:10.1063/1.471749 | in use (Tier C DFT grids, ADR 0011); checked against Crossref 2026-11-18 |
| Partitioned rational-function optimization (P-RFO, eigenvector following) | J. Baker, J. Comput. Chem. 7, 385 (1986), doi:10.1002/jcc.540070402 | in use (saddle search, `saddle.py`, own implementation, ADR 0010); checked against Crossref 2026-11-18 |
| Bofill Hessian update | J. M. Bofill, J. Comput. Chem. 15, 1 (1994), doi:10.1002/jcc.540150102 | in use (saddle search); checked against Crossref 2026-11-18 |
| Müller–Brown potential | K. Müller, L. D. Brown, Theor. Chim. Acta 53, 75 (1979), doi:10.1007/BF00547608 | test surface only (`test_saddle.py`); checked against Crossref 2026-11-18 |
| Exact SI constants (k_B, h, N_A) | 2019 redefinition of the SI (CODATA 2018 exact values) | in use (Eyring rate) |
| Hydrogen-like orbitals, real spherical harmonics | Standard textbook results (e.g. L. Pauling, E. B. Wilson, Introduction to Quantum Mechanics, 1935). Implemented from the formulas in SPEC §6.1, verified by normalization, node-count and closed-form tests | in use (Tier A); citation from prior knowledge |
| Marching tetrahedra | Isosurface extraction by splitting grid cubes into tetrahedra; general technique, own implementation without published lookup tables (A. Doi, A. Koide, IEICE Trans. Inf. Syst. E74-D(1), 214–224 (1991), doi:10.1587/e74-d_1_214) | in use (orbital isosurfaces); citation checked on the IEICE page 2026-11-18 |
| Marching cubes | W. E. Lorensen, H. E. Cline, Computer Graphics 21(4), 163 (1987) | not used (replaced by marching tetrahedra, ADR 0005) |

## 7. File formats and standards

| Standard | Owner | Terms |
|---|---|---|
| glTF 2.0 | Khronos Group | Royalty-free open standard |
| Gaussian cube | De-facto standard (Gaussian, Inc.) | Plain-text format, widely implemented |
| Molden format | Molden project | De-facto standard |
| MDL SDF / XYZ | De-facto standards | Widely implemented |
| SVG 1.1 | W3C | W3C Recommendation |
| JSON Schema | JSON Schema project | Open specification |
| MathJSON | CortexJS | Open specification (MIT implementation) |
