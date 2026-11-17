# ADR 0011: Tier C, scalar-relativistic X2C (Phase 6c)

| | |
|---|---|
| Status | Accepted and implemented (2026-11-17, owner instruction to continue Phase 6 automatically) |
| Date | 2026-11-17 |
| Spec | SPEC §5 (Tier C), §10 Phase 6, §14 open question 7; ADR 0009 (sub-phase 6c) |

## Context

SPEC §5 plans Tier C as "X2C Hamiltonian with all-electron relativistic basis sets", with superheavy elements flagged as predicted. Tier B (ADR 0007) covers Z ≤ 86 with def2 basis sets and effective core potentials (ECPs) from Z = 37. Ce–Lu have no def2 basis in PySCF 2.15. Elements beyond Rn are not covered at all.

Checked on the owner's PC (PySCF 2.15.0, 2026-11-17):

- **Basis sets bundled with PySCF.** The Dyall double-zeta set `dyall-v2z` covers **Z = 1–118**. ANO-RCC covers 1–96, and SARC-DKH2 covers only the lanthanides, actinides and 5d elements. Using the bundled files adds no dependency. PySCF is Apache-2.0. The basis sets are published scientific values with a citation requirement (register §5: basis sets via BSE).
- **X2C in PySCF.** `mf.sfx2c1e()` (spin-free one-electron X2C) works with RHF/UHF/RKS/UKS. Energies, analytic gradients and the SCF stability check work. A sample: B3LYP/dyall-v2z first ionization energies are Au 9.37 eV and Hg 10.39 eV, against the NIST values 9.23 and 10.44. Without X2C they are 7.35 and 8.51.
- **Analytic sfX2C Hessian.** It is **wrong** in PySCF 2.15. For HI at 3.04 bohr it gives 4.75 × 10⁴ Eh/bohr², while the finite difference of the analytic gradient gives 0.213. The analytic gradient agrees with finite energy differences (relative 8 × 10⁻⁵).
- **DFT grids.** PySCF's default Treutler–Ahlrichs radial grid has parameters only up to Z = 103, so DFT for Rf–Og fails with an IndexError. The Mura–Knowles radial grid works for all elements.

## Decision

1. **Two Tier C methods.** Both are all-electron, use no ECP, and cover Z ≤ 118:
   - `b3lyp-x2c/dyall-v2z`: B3LYP with sfX2C-1e and Dyall v2z, using the Mura–Knowles radial grid for every element, so that all energies of one method share one grid.
   - `hf-x2c/dyall-v2z`: Hartree–Fock with sfX2C-1e and Dyall v2z.
2. **Hessian for X2C.** The Hessian is the central finite difference of the analytic X2C gradient (5 × 10⁻³ bohr steps). It is used for frequencies, for the saddle search of ADR 0010, and for everything else that needs a Hessian. The analytic sfX2C Hessian is never used.
3. **Labels.** Every result carries tier `C`. For Z ≥ 104 the result begins with a "Prediction:" message, which also states that spin–orbit coupling (large for these elements) is not included. The web app shows the tier with every method label ("…, Tier C").
4. **Not included.** Spin–orbit coupling (two-component X2C or a spin–orbit correction) is left out. Scalar relativity captures the large 6s contraction (Au, Hg) but not the spin–orbit splitting of open p shells (Tl, Pb, Bi) or of the superheavy elements. Larger Dyall sets (v3z, v4z) are left out too: they are slower and not needed for the gate.

## Gate (sub-phase 6c), in `services/compute/tests/test_tier_c.py`

- First ionization energies, compared with NIST ASD (read from `data/elements`). Tolerances were fixed before the first run.
  - Au and Hg: within ± 0.3 eV. Each must also be at least 1 eV closer to NIST than the non-relativistic result with the same basis.
  - Pb: within ± 0.5 eV. The tolerance is wider because spin–orbit coupling is missing.
- The catalog covers Z = 1–118 with no ECP, and gives the predicted-from limit and the Dyall citation.
- The X2C Hessian agrees with finite energy differences within 2 %.
- An Og atom computes, and is labelled "Prediction" and Tier C.

Results (2026-11-17, B3LYP sfX2C-1e/Dyall v2z): Au 9.37, Hg 10.39, Pb 7.02 eV, against NIST 9.226, 10.438 and 7.417.

## Consequences

- QuantumBlocks can compute every element of the periodic table, with honest labels.
- Frequencies and saddle searches with Tier C cost 6N gradient evaluations per Hessian, so they are slower than Tier B.
- SPEC §14 question 7 (basis-set and method coverage for Z > 86) is answered by this ADR.
