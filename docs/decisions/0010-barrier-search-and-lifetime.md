# ADR 0010: Barrier search and Eyring lifetime class (Phase 6b)

| | |
|---|---|
| Status | Accepted and implemented (2026-11-17, owner instruction to continue Phase 6 automatically) |
| Date | 2026-11-17 |
| Spec | SPEC §4.6 item 5, §10 Phase 6; ADR 0009 (sub-phase 6b) |

## Context

SPEC §4.6 asks for a lifetime estimate: lowest decomposition barrier ΔG‡ → Eyring rate k = (k_B T / h) · exp(−ΔG‡ / RT) → half-life t½ = ln 2 / k, shown only as an order-of-magnitude class with a warning. That needs a transition-state (first-order saddle point) search. Neither installed optimizer does it:

- **pyberny 0.7.0**: minimizer only (checked in the installed source, 2026-11-17).
- **PySCF 2.15.0**: has no transition-state optimizer of its own. `pyscf[geomopt]` delegates to geomeTRIC.

Options checked on PyPI (2026-11-17):

| Option | License | What it would add | Assessment |
|---|---|---|---|
| geomeTRIC 1.1.1 | "BSD 3-clause Non-AI License" | TS optimization, IRC | **On hold** by the owner's register entry (THIRD_PARTY.md §4); not used without an owner decision |
| Sella 2.6.0 | LGPL-3.0 | Saddle-point optimizer | Requires ASE (LGPL-2.1-or-later, which pulls in matplotlib) and JAX / jaxlib: a large new dependency tree for one algorithm |
| **Own implementation** | MIT (project code) | Partitioned rational-function optimization (P-RFO, eigenvector following) on Cartesian coordinates with translations and rotations projected out | The compute service already has analytic Hessians (PySCF), finite-difference Hessians (xTB) and harmonic analysis (`frequencies.py`). P-RFO is a standard published algorithm. No new dependency. |

## Decision

1. **Own P-RFO saddle search** in `services/compute` (new module `saddle.py`):
   - It uses the exact Hessian at the start and Bofill updates between steps. The exact Hessian is recomputed when the update degrades: the wrong number of negative eigenvalues, or a rising energy.
   - It uses a trust radius on the step.
   - It works with every method of the service: analytic Hessian for PySCF, finite-difference Hessian for xTB.
   - Cited methods: J. Baker, J. Comput. Chem. 7, 385 (1986) for P-RFO, and J. M. Bofill, J. Comput. Chem. 15, 1 (1994) for the Hessian update. Both citations come from prior knowledge and are re-checked before use (register §6).
2. **Two ways to start:**
   - **From a guess structure.** The builder geometry is taken as the transition-state guess, for example planar NH₃.
   - **From a minimum along a chosen vibrational mode** (mode following). The user picks one of the computed normal modes.
3. **Verification of every saddle:**
   - Exactly one imaginary frequency (|ν| > 20 cm⁻¹, the same threshold as Phase 4).
   - A short downhill run on both sides along the imaginary mode. It reports which minima the saddle connects (same connectivity as the start, or which bonds break or form).
   - A saddle that fails a check is reported with the reason, not as a barrier.
4. **Barrier and lifetime:**
   - ΔG‡ (298.15 K) is the difference between the Gibbs energies of the saddle and the starting minimum, from the existing harmonic analysis. ΔE‡ and ΔE‡ + ZPE are shown as well.
   - Eyring: k = (k_B T / h) · exp(−ΔG‡ / RT), with transmission coefficient 1 and no tunnelling correction. t½ = ln 2 / k.
   - The result is shown only as a **class**: the decade of t½ (for example "10⁻³–10⁻² s") and a plain-language band (< 1 ms, ms–s, s–h, h–yr, > yr).
   - The warning from SPEC §4.6 is always shown: ±10 kJ/mol changes the lifetime by a factor of about 50 at 298 K.
   - The class is labelled **"for this pathway only"**. A faster channel that was not searched would make the real lifetime shorter. Finding the lowest barrier among all decomposition channels automatically is not part of 6b.
5. **Where it appears:**
   - The stability report gets a new "barrier and lifetime" section.
   - The export JSON gets `compute.result.barrier`.
   - The MCP `compute` tool and the CLI get an optional `saddle` request.
   - The Eyring equation and the class boundaries go into `formulas.json`, with test vectors, so that an AI reader can recompute the class.

## Gate (sub-phase 6b)

- Unit tests of P-RFO on analytic model surfaces (for example the Müller–Brown potential), with saddle points known to closed form or high precision.
- Reference reactions: NH₃ inversion and HCN ⇌ HNC isomerization. Each must give one imaginary frequency, the right endpoints, and a barrier within a tolerance stated before the run, against cited reference values. **The values and their sources are fixed in the test file, with citations, before the test is run.**
- Eyring and class boundaries: TypeScript and Python agree on the `formulas.json` test vectors.
- CI passes, there is an independent review, and the owner merges.

## Implementation notes

- Trust radius: 0.2 bohr from a guess, 0.1 bohr when a mode is followed from a minimum, at most 0.3 bohr. While the projected Hessian does not have exactly one negative eigenvalue, the exact Hessian is recomputed at every step, because the Bofill update is unreliable there.
- A normal mode has no sign of its own. The job fixes one (largest component positive) and, if no saddle point is found in that direction within 60 steps, tries the opposite direction. Without this, the same request could succeed or fail depending on the sign the eigensolver returned (found in the browser check of the builder's NH₃).
- Reference results with B3LYP/def2-SVP (`test_saddle_reference.py`, 2026-11-17):
  - NH₃ inversion: ΔE‡ 24.8 kJ/mol against 21.2 (reference), imaginary frequency 831i cm⁻¹.
  - HCN → HNC: ΔE‡ 200.2 kJ/mol against 201.1.
  - HNC − HCN: 57.3 kJ/mol against 63.6.

## Consequences

- No new dependency and no license question. geomeTRIC stays on hold.
- The project owns and tests the saddle optimizer. Hard cases (very flat surfaces, many atoms) may converge slowly; failure is reported as a result (SPEC §15), never as a crash.
- If the owner later releases geomeTRIC from hold, it can be added as a second optimizer behind the same interface.
