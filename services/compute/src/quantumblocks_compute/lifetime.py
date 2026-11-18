"""Eyring rate, half-life and the order-of-magnitude lifetime class (SPEC §4.6 item 5, ADR 0010).

k = kappa (k_B T / h) exp(-dG / RT), t_half = ln 2 / k. The class is the decade of t_half and a
plain band. The TypeScript twin is packages/core/src/lifetime.ts; both are checked against the
formulas.json test vectors.

Constants: exact SI values of the 2019 SI (CODATA 2018). H. Eyring, J. Chem. Phys. 3, 107 (1935).
"""

from __future__ import annotations

import math

BOLTZMANN_J_PER_K = 1.380649e-23
PLANCK_J_S = 6.62607015e-34
AVOGADRO_PER_MOL = 6.02214076e23
GAS_CONSTANT_J_PER_MOL_K = 8.31446261815324  # k_B * N_A, written out as in lifetime.ts
LN2 = 0.6931471805599453
STANDARD_TEMPERATURE_K = 298.15
BARRIER_UNCERTAINTY_KJ_PER_MOL = 10.0
SECONDS_PER_HOUR = 3600.0
SECONDS_PER_YEAR = 31557600.0  # Julian year
HARTREE_KJ_PER_MOL = 2625.4996394798254  # CODATA 2018 (Eh * N_A / 1000)

#: (band, exclusive upper limit in s), in order; the same as LIFETIME_BANDS in lifetime.ts.
LIFETIME_BANDS = (
    ("sub-millisecond", 1e-3),
    ("milliseconds-to-seconds", 1.0),
    ("seconds-to-hours", SECONDS_PER_HOUR),
    ("hours-to-years", SECONDS_PER_YEAR),
    ("years-or-longer", math.inf),
)


def eyring_rate(barrier_kj_per_mol: float, temperature_k: float = STANDARD_TEMPERATURE_K, kappa: float = 1.0) -> float:
    """Eyring rate constant in s^-1 for a free-energy barrier in kJ/mol."""
    return (kappa * BOLTZMANN_J_PER_K * temperature_k) / PLANCK_J_S * math.exp(
        -(1000.0 * barrier_kj_per_mol) / (GAS_CONSTANT_J_PER_MOL_K * temperature_k)
    )


def half_life(rate: float) -> float:
    return LN2 / rate


def uncertainty_factor(
    delta_kj_per_mol: float = BARRIER_UNCERTAINTY_KJ_PER_MOL, temperature_k: float = STANDARD_TEMPERATURE_K
) -> float:
    return math.exp((1000.0 * delta_kj_per_mol) / (GAS_CONSTANT_J_PER_MOL_K * temperature_k))


def lifetime_class(half_life_s: float) -> dict:
    """{"decade": floor(log10 t_half), "band": ...}; t_half in [10^decade, 10^(decade+1)) s."""
    if not (half_life_s > 0) or not math.isfinite(half_life_s):
        raise ValueError(f"half-life must be a positive finite number, got {half_life_s}")
    decade = math.floor(math.log10(half_life_s))

    def power(k: int) -> float:
        # 10.0 ** 309 raises OverflowError in Python; beyond the double range it is infinite.
        return math.inf if k > 308 else 10.0**k

    if power(decade) > half_life_s:
        decade -= 1
    elif power(decade + 1) <= half_life_s:
        decade += 1
    band = next(name for name, below in LIFETIME_BANDS if half_life_s < below)
    return {"decade": int(decade), "band": band}


def lifetime_summary(barrier_kj_per_mol: float, temperature_k: float = STANDARD_TEMPERATURE_K) -> dict:
    """Rate, half-life, class and the ±10 kJ/mol range for one free-energy barrier.

    Overflow-safe: a barrier so high that k underflows gives t_half = None and the band
    "years-or-longer"; a negative barrier (no barrier above the start) is reported as such.
    """
    factor = uncertainty_factor(BARRIER_UNCERTAINTY_KJ_PER_MOL, temperature_k)
    out = {
        "barrier_kj_per_mol": barrier_kj_per_mol,
        "temperature_K": temperature_k,
        "transmission_coefficient": 1.0,
        "tunnelling": "not included",
        "uncertainty_kj_per_mol": BARRIER_UNCERTAINTY_KJ_PER_MOL,
        "uncertainty_factor": factor,
        "rate_per_s": None,
        "half_life_s": None,
        "half_life_range_s": None,
        "class": None,
        "warning": (
            f"Order of magnitude only. An error of ±{BARRIER_UNCERTAINTY_KJ_PER_MOL:g} kJ/mol in the barrier "
            f"changes the lifetime by a factor of about {factor:.0f} at {temperature_k:g} K. Valid for this "
            "pathway only: a faster channel that was not searched makes the real lifetime shorter."
        ),
    }
    rate = eyring_rate(barrier_kj_per_mol, temperature_k)
    out["rate_per_s"] = rate
    # A positive subnormal rate (barriers near 1840 kJ/mol at 298 K) gives an infinite half-life.
    t = half_life(rate) if rate > 0 and math.isfinite(rate) else math.inf
    if math.isfinite(t):
        out["half_life_s"] = t
        out["half_life_range_s"] = [t / factor, t * factor]
        out["class"] = lifetime_class(t)
    else:
        out["class"] = {"decade": None, "band": "years-or-longer"}
    return out
