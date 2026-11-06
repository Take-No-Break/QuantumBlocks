# Third-Party Register

Every library, dataset, basis set and scientific method used by QuantumBlocks is listed here.
The in-app Credits screen is generated from this file.

**Status column**

- `planned` — intended for use, license **not yet verified** against the original source (value below is from prior knowledge and must be checked in Phase 0).
- `verified` — license checked at the original source; date and URL recorded.
- `in use` — verified and added to the codebase; version pinned.
- `rejected` — considered and not used (reason given).

Usage context: personal, non-commercial research. Attribution is given for every entry regardless.

---

## 1. Software — web app

| Name | Purpose | License (to verify) | URL | Status |
|---|---|---|---|---|
| TypeScript | Language | Apache-2.0 | https://www.typescriptlang.org | planned |
| Vite | Build tool / dev server | MIT | https://vitejs.dev | planned |
| React | UI framework | MIT | https://react.dev | planned |
| three.js | 3D rendering | MIT | https://threejs.org | planned |
| @react-three/fiber, @react-three/drei | React bindings and helpers for three.js | MIT | https://github.com/pmndrs | planned |
| Zustand | State management | MIT | https://github.com/pmndrs/zustand | planned |
| KaTeX | Formula display | MIT | https://katex.org | planned |
| i18next / react-i18next | Localization (ja, en) | MIT | https://www.i18next.com | planned |
| CortexJS Compute Engine (MathJSON) | Machine-readable formula trees | MIT | https://cortexjs.io | planned |
| Vitest | Unit tests | MIT | https://vitest.dev | planned |
| Playwright | End-to-end and visual tests | Apache-2.0 | https://playwright.dev | planned |

## 2. Software — compute service

| Name | Purpose | License (to verify) | URL | Status |
|---|---|---|---|---|
| Python 3.12 | Language | PSF License | https://www.python.org | planned |
| PySCF | Hartree–Fock / DFT / X2C quantum chemistry | Apache-2.0 | https://pyscf.org | planned |
| tblite | GFN2-xTB semi-empirical method (Python API) | LGPL-3.0-or-later | https://github.com/tblite/tblite | planned |
| geomeTRIC | Geometry optimization | BSD-3-Clause | https://github.com/leeping/geomeTRIC | planned |
| RDKit | Molecule handling, SDF/XYZ I/O | BSD-3-Clause | https://www.rdkit.org | planned |
| NumPy | Numerics | BSD-3-Clause | https://numpy.org | planned |
| SciPy | Numerics | BSD-3-Clause | https://scipy.org | planned |
| FastAPI | HTTP API | MIT | https://fastapi.tiangolo.com | planned |
| Uvicorn | ASGI server | BSD-3-Clause | https://www.uvicorn.org | planned |
| pytest | Tests | MIT | https://pytest.org | planned |

## 3. Software — AI interface

| Name | Purpose | License (to verify) | URL | Status |
|---|---|---|---|---|
| Model Context Protocol SDK | MCP server | MIT | https://modelcontextprotocol.io | planned |

## 4. Rejected software

| Name | Reason |
|---|---|
| Open Babel | GPL-2.0 would constrain the license choice of the whole project; RDKit covers the needs. |

## 5. Data sources

| Dataset | Used for | Terms (to verify) | URL | Status |
|---|---|---|---|---|
| NIST Atomic Spectra Database (ground levels, ionization energies) | Configurations, term symbols, ionization energies | U.S. Government work; check NIST terms | https://physics.nist.gov/asd | planned |
| NUBASE2020 (Kondev et al., Chin. Phys. C 45, 030001, 2021) | Isotopes: half-lives, decay modes, spin/parity | Open-access article; check license | https://doi.org/10.1088/1674-1137/abddae | planned |
| AME2020 (Wang et al., Chin. Phys. C 45, 030003, 2021) | Atomic masses | Open-access article; check license | https://doi.org/10.1088/1674-1137/abddaf | planned |
| IAEA LiveChart of Nuclides (API) | Convenient access to evaluated nuclear data | Check IAEA terms of use | https://www-nds.iaea.org/relnsd/vcharthtml/VChartHTML.html | planned |
| CIAAW standard atomic weights | Atomic weights | Check terms | https://www.ciaaw.org | planned |
| PubChem Periodic Table | Cross-check of element properties | Check NCBI terms per value source | https://pubchem.ncbi.nlm.nih.gov/periodic-table/ | planned |
| NIST CCCBDB | Reference molecular geometries and energies for tests | U.S. Government work; check terms | https://cccbdb.nist.gov | planned |
| Basis Set Exchange / PySCF bundled basis sets | Basis sets and ECPs; each basis set has its own required citation | BSE library BSD-3; basis data cite per set | https://www.basissetexchange.org | planned |
| Periodic-Table-JSON (Bowserinator) | Considered for element metadata | CC BY-SA 3.0 (share-alike) — use only if no equivalent source | https://github.com/Bowserinator/Periodic-Table-JSON | planned (avoid if possible) |

## 6. Scientific methods and published values (citations)

| Method / values | Citation |
|---|---|
| Slater's rules for shielding | J. C. Slater, Phys. Rev. 36, 57 (1930) |
| Effective nuclear charges | E. Clementi, D. L. Raimondi, J. Chem. Phys. 38, 2686 (1963); E. Clementi, D. L. Raimondi, W. P. Reinhardt, J. Chem. Phys. 47, 1300 (1967) |
| GFN2-xTB | C. Bannwarth, S. Ehlert, S. Grimme, J. Chem. Theory Comput. 15, 1652 (2019) |
| PySCF | Q. Sun et al., J. Chem. Phys. 153, 024109 (2020) |
| Eyring equation (transition-state theory) | H. Eyring, J. Chem. Phys. 3, 107 (1935) |
| Marching cubes | W. E. Lorensen, H. E. Cline, SIGGRAPH '87, Computer Graphics 21(4), 163 (1987) |

Citations above are from prior knowledge and are re-checked against the original publications in Phase 0.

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
