"""Tier A atomic orbitals: Python reference implementation (docs/SPEC.md §6.1).

Mirrors packages/core/src/orbital.ts. Both implementations are checked against the shared
test vectors in packages/core/test-vectors/tier-a-orbitals.json (AGENTS.md rule 4).

psi_{n,l,m}(r, theta, phi) = R_{n,l}(r) * Y_{l,m}(theta, phi), lengths in bohr.
R is hydrogen-like with an effective nuclear charge; Y is the real spherical harmonic,
built from associated Legendre functions WITHOUT the Condon-Shortley phase, so that
p_x, d_xz, ... are positive along +x.

Usage: python -m quantumblocks_compute.tier_a <path>  writes the test-vector file.
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path


def laguerre(k: int, alpha: float, x: float) -> float:
    """Generalized Laguerre polynomial L_k^(alpha)(x), by the three-term recurrence."""
    if k == 0:
        return 1.0
    previous, current = 1.0, 1.0 + alpha - x
    for j in range(1, k):
        previous, current = current, ((2 * j + 1 + alpha - x) * current - (j + alpha) * previous) / (j + 1)
    return current


def associated_legendre(l: int, m: int, x: float) -> float:
    """P_l^m(x) for m >= 0, without the Condon-Shortley phase."""
    pmm = 1.0
    if m > 0:
        s = math.sqrt(max(0.0, 1.0 - x * x))
        odd = 1.0
        for _ in range(m):
            pmm *= odd * s
            odd += 2.0
    if l == m:
        return pmm
    pm1 = x * (2 * m + 1) * pmm
    if l == m + 1:
        return pm1
    pll = 0.0
    for ll in range(m + 2, l + 1):
        pll = ((2 * ll - 1) * x * pm1 - (ll + m - 1) * pmm) / (ll - m)
        pmm, pm1 = pm1, pll
    return pll


def radial(n: int, l: int, zeff: float, r: float) -> float:
    rho = 2 * zeff * r / n
    norm = math.sqrt((2 * zeff / n) ** 3 * math.factorial(n - l - 1) / (2 * n * math.factorial(n + l)))
    return norm * rho**l * math.exp(-rho / 2) * laguerre(n - l - 1, 2 * l + 1, rho)


def real_spherical_harmonic(l: int, m: int, theta: float, phi: float) -> float:
    am = abs(m)
    norm = math.sqrt((2 * l + 1) / (4 * math.pi) * math.factorial(l - am) / math.factorial(l + am))
    p = associated_legendre(l, am, math.cos(theta))
    if m == 0:
        return norm * p
    trig = math.cos(am * phi) if m > 0 else math.sin(am * phi)
    return math.sqrt(2) * norm * p * trig


def psi(n: int, l: int, m: int, zeff: float, x: float, y: float, z: float) -> float:
    r = math.sqrt(x * x + y * y + z * z)
    theta = 0.0 if r == 0 else math.acos(min(1.0, max(-1.0, z / r)))
    phi = math.atan2(y, x)
    return radial(n, l, zeff, r) * real_spherical_harmonic(l, m, theta, phi)


def mean_radius(n: int, l: int, zeff: float) -> float:
    return (3 * n * n - l * (l + 1)) / (2 * zeff)


def shared_test_vectors() -> dict:
    """Deterministic sample: every (n, l, m) with n <= 7, l <= 3 at two points and two Z_eff values."""
    points = [(0.31, -0.47, 0.83), (-1.9, 0.6, -0.35)]
    cases = []
    for n in range(1, 8):
        for l in range(min(n, 4)):
            for m in range(-l, l + 1):
                for zeff in (1.0, 3.25):
                    scale = n * n / zeff / 2  # put the points where the orbital is not negligible
                    for x, y, z in points:
                        x, y, z = x * scale, y * scale, z * scale
                        cases.append(
                            {
                                "n": n, "l": l, "m": m, "zeff": zeff, "x": x, "y": y, "z": z,
                                "psi": psi(n, l, m, zeff, x, y, z),
                                "radial": radial(n, l, zeff, math.sqrt(x * x + y * y + z * z)),
                            }
                        )
    return {
        "description": "Shared test vectors for the Tier A orbital formula (SPEC 6.1). Lengths in bohr, psi in bohr^-3/2.",
        "generated_by": "services/compute/src/quantumblocks_compute/tier_a.py",
        "relative_tolerance": 1e-10,
        "cases": cases,
    }


if __name__ == "__main__":
    Path(sys.argv[1]).write_text(json.dumps(shared_test_vectors(), indent=1) + "\n", encoding="utf-8")
