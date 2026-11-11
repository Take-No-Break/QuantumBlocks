"""Stability report (ADR 0007, "Stability report"; docs/SPEC.md §4.6).

| Item | Source |
|---|---|
| Bound | electronic + ZPE (when available) < 0 relative to the free atoms |
| Survives optimization | fragments_final <= fragments_initial, and no dissociation stop |
| Minimum or saddle point | number of imaginary frequencies, only when frequencies were computed at a stationary point |
| HOMO-LUMO gap, spin | orbital energies; <S^2> against S(S+1) |
| Warnings | SCF not converged, internal or external instability, spin contamination, suspected multireference |

Minimum or saddle point: frequencies at a non-stationary geometry (input geometry not
optimized and max |gradient| >= 3e-4 Eh/bohr) cannot tell a minimum from a saddle point, so
``minimum`` is ``"not-computed"`` there even though the frequencies are reported.

The multireference flag is a screening heuristic chosen for this project, not a diagnostic:
it is raised when a restricted closed-shell solution is unstable, either internally or
externally (RHF -> UHF / RKS -> UKS: it can lower its energy by breaking spin symmetry), or
when the HOMO-LUMO gap is below SMALL_GAP_EV.
"""

from __future__ import annotations

SPIN_CONTAMINATION_THRESHOLD = 0.1
SMALL_GAP_EV = 1.0  # project choice for the multireference screening flag, not a literature value
#: Max |gradient| (Eh/bohr) below which an unoptimized input geometry counts as stationary, so
#: that its frequencies may classify minimum / saddle. Same order as pyberny's default
#: convergence threshold on the gradient (gradientmax 0.45e-3), slightly tighter.
STATIONARY_GRADIENT_MAX = 3e-4


def stability_report(
    *,
    binding_kj: float | None = None,
    optimized: bool = False,
    dissociated: bool = False,
    fragments_initial: int | None = None,
    fragments_final: int | None = None,
    imaginary_count: int | None = None,
    gap_ev: float | None = None,
    scf_converged: bool = True,
    scf_stable: bool | None = None,
    scf_stable_external: bool | None = None,
    stationary: bool | None = None,
    restricted: bool = True,
    s2: float | None = None,
    s2_ideal: float | None = None,
    ledger_closure_ok: bool | None = None,
    extra_warnings: list[str] | None = None,
) -> dict:
    """The ``stability`` section. ``stationary`` is False when the frequencies were computed at
    a geometry that is not a stationary point (then ``minimum`` is "not-computed"); None or True
    lets the imaginary-mode count classify minimum / saddle."""
    warnings: list[str] = []
    if not scf_converged:
        warnings.append("SCF not converged: energies and orbitals are not reliable.")
    if scf_stable is False:
        warnings.append(
            "Internal instability: a lower-energy SCF solution exists near this one."
        )
    if s2 is not None and s2_ideal is not None and s2 - s2_ideal > SPIN_CONTAMINATION_THRESHOLD:
        warnings.append(
            f"Strong spin contamination: <S^2> = {s2:.4f} against the ideal {s2_ideal:.4f} "
            f"(difference above {SPIN_CONTAMINATION_THRESHOLD})."
        )
    if restricted and scf_stable_external is False:
        warnings.append(
            "External instability: an unrestricted (spin-symmetry-broken) solution lies below this "
            "restricted closed-shell one."
        )
    multireference = (restricted and (scf_stable is False or scf_stable_external is False)) or (
        gap_ev is not None and gap_ev < SMALL_GAP_EV
    )
    if multireference:
        warnings.append(
            "Suspected multireference character (screening heuristic: internally or externally "
            f"unstable restricted solution, or HOMO-LUMO gap below {SMALL_GAP_EV} eV); a "
            "single-determinant method may be qualitatively wrong here."
        )
    if dissociated:
        warnings.append("The structure fell apart during geometry optimization.")
    elif fragments_final is not None and fragments_final > (fragments_initial or 1):
        warnings.append(
            f"The final structure consists of {fragments_final} separate fragments"
            + (f" (against {fragments_initial} at the start)." if fragments_initial else ".")
        )
    classified = imaginary_count is not None and stationary is not False
    if imaginary_count is not None and not classified:
        warnings.append(
            "Frequencies were computed at a non-stationary geometry: they cannot tell a minimum "
            "from a saddle point, so that item is not computed."
        )
    if classified and imaginary_count:
        warnings.append(
            f"{imaginary_count} imaginary frequenc{'y' if imaginary_count == 1 else 'ies'}: "
            "a saddle point, not a minimum."
        )
    if ledger_closure_ok is False:
        warnings.append("Ledger closure check failed: the entries do not add up to the total.")
    if extra_warnings:
        warnings.extend(extra_warnings)

    if optimized:
        survives = (not dissociated) and (
            fragments_initial is None or fragments_final is None or fragments_final <= fragments_initial
        )
    else:
        survives = None
    if not classified:
        minimum = "not-computed"
    else:
        minimum = "minimum" if imaginary_count == 0 else "saddle"
    return {
        "bound": None if binding_kj is None else bool(binding_kj < 0.0),
        "binding_kJ": binding_kj,
        "survives_optimization": survives,
        "minimum": minimum,
        "imaginary_count": imaginary_count,
        "gap_eV": gap_ev,
        "spin": {"s2": s2, "s2_ideal": s2_ideal},
        "warnings": warnings,
    }
