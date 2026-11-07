"""Effective nuclear charge from Slater's rules (J. C. Slater, Phys. Rev. 36, 57 (1930))."""

from __future__ import annotations

from .configuration import Subshell

# Slater grouping: (1s) (2s,2p) (3s,3p) (3d) (4s,4p) (4d) (4f) (5s,5p) (5d) (5f) ...
# A group is identified by (n, kind) where kind is "sp", "d" or "f".


def _group(n: int, l: int) -> tuple[int, int]:
    """Sort key of a Slater group. sp groups come before d and f groups of the same n."""
    return (n, 0 if l <= 1 else l - 1)


def zeff(z: int, subshells: list[Subshell]) -> dict[tuple[int, int], float]:
    """Return Z_eff = Z - S for every occupied subshell (n, l)."""
    result: dict[tuple[int, int], float] = {}
    for target in subshells:
        if target.occupancy == 0:
            continue
        g_target = _group(target.n, target.l)
        shielding = 0.0
        for other in subshells:
            count = other.occupancy - (1 if other is target else 0)
            if count <= 0:
                continue
            g_other = _group(other.n, other.l)
            if g_other == g_target:
                per = 0.30 if target.n == 1 else 0.35
            elif g_other > g_target:
                per = 0.0
            elif target.l <= 1:
                # s and p electrons: shell n-1 shields 0.85, shells n-2 and lower shield 1.00.
                # (An sp group is the first group of its shell, so an earlier group always has smaller n.)
                if other.n == target.n - 1:
                    per = 0.85
                else:
                    per = 1.00
            else:
                # d and f electrons: every electron in an earlier group shields 1.00.
                per = 1.00
            shielding += per * count
        result[(target.n, target.l)] = round(z - shielding, 4)
    return result
