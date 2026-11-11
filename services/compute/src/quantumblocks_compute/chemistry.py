"""Geometry utilities: element lookup, covalent-radius connectivity, fragments, internal coordinates.

Covalent radii are the values tabulated in PySCF (``pyscf.data.radii.COVALENT``, in bohr), which
PySCF attributes to B. Cordero et al., Dalton Trans. 2832 (2008). Two atoms are bonded when
their distance is below ``BOND_SCALE`` times the sum of their covalent radii (ADR 0007).
"""

from __future__ import annotations

from collections.abc import Sequence

import numpy as np

BOND_SCALE = 1.25


def _pyscf_data():
    from pyscf.data import elements, radii
    from pyscf.lib import param

    return elements, radii, param


def atomic_number(symbol: str) -> int:
    """Atomic number of an element symbol (case-insensitive); ValueError if unknown."""
    elements, _, _ = _pyscf_data()
    s = symbol.strip()
    if not s or not s.isalpha():
        raise ValueError(f"unknown element symbol {symbol!r}")
    s = s[0].upper() + s[1:].lower()
    z = elements.ELEMENTS_PROTON.get(s)
    if z is None or z < 1:
        raise ValueError(f"unknown element symbol {symbol!r}")
    return int(z)


def element_symbol(z: int) -> str:
    elements, _, _ = _pyscf_data()
    return str(elements.ELEMENTS[z])


def normalize_symbol(symbol: str) -> str:
    return element_symbol(atomic_number(symbol))


def bohr_in_angstrom() -> float:
    _, _, param = _pyscf_data()
    return float(param.BOHR)


def covalent_radius(symbol: str) -> float:
    """Covalent radius in Å (PySCF table)."""
    _, radii, param = _pyscf_data()
    return float(radii.COVALENT[atomic_number(symbol)] * param.BOHR)


def distance_matrix(positions: np.ndarray) -> np.ndarray:
    xyz = np.asarray(positions, dtype=float)
    return np.linalg.norm(xyz[:, None, :] - xyz[None, :, :], axis=-1)


def bonds(symbols: Sequence[str], positions_angstrom, scale: float = BOND_SCALE) -> list[tuple[int, int, float]]:
    """Bonded pairs (i, j, distance in Å) by covalent-radius connectivity."""
    r = [covalent_radius(s) for s in symbols]
    d = distance_matrix(positions_angstrom)
    out = []
    for i in range(len(symbols)):
        for j in range(i + 1, len(symbols)):
            if d[i, j] < scale * (r[i] + r[j]):
                out.append((i, j, float(d[i, j])))
    return out


def fragments(symbols: Sequence[str], positions_angstrom, scale: float = BOND_SCALE) -> list[list[int]]:
    """Connected components of the covalent-radius bond graph, as sorted lists of atom indices."""
    n = len(symbols)
    parent = list(range(n))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, j, _ in bonds(symbols, positions_angstrom, scale):
        parent[find(i)] = find(j)
    groups: dict[int, list[int]] = {}
    for i in range(n):
        groups.setdefault(find(i), []).append(i)
    return sorted(groups.values())


def fragment_count(symbols: Sequence[str], positions_angstrom, scale: float = BOND_SCALE) -> int:
    return len(fragments(symbols, positions_angstrom, scale))


def distance(positions, i: int, j: int) -> float:
    xyz = np.asarray(positions, dtype=float)
    return float(np.linalg.norm(xyz[i] - xyz[j]))


def angle_deg(positions, i: int, j: int, k: int) -> float:
    """Angle i-j-k in degrees (j is the vertex)."""
    xyz = np.asarray(positions, dtype=float)
    a = xyz[i] - xyz[j]
    b = xyz[k] - xyz[j]
    c = float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)))
    return float(np.degrees(np.arccos(np.clip(c, -1.0, 1.0))))


def electron_count(symbols: Sequence[str], charge: int) -> int:
    return sum(atomic_number(s) for s in symbols) - int(charge)


def composition(symbols: Sequence[str]) -> dict[str, int]:
    out: dict[str, int] = {}
    for s in symbols:
        out[s] = out.get(s, 0) + 1
    return out
