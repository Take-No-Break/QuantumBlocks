"""Evaluate one orbital of a finished job on a cubic grid (ADR 0007, "Orbital grid").

- The grid is a cube around the nuclei with a margin on every side, ``size`` points per edge
  (2 <= size <= 72), origin and spacing reported in Å. The margin is 4 bohr for molecules and
  8 bohr for a single atom: diffuse atomic valence orbitals (for example Fe 4s) extend well
  beyond 4 bohr, and an atom's box is otherwise small.
- ``values``: psi at the grid points, in atomic units (bohr^-3/2), as base64 of float32
  little-endian, with x varying fastest, then y, then z.
- ``integral``: sum |psi|^2 dV over the grid (dV in bohr^3), a check on the grid extent and
  resolution (close to 1 when the box and grid are adequate).
- AO values are evaluated in chunks to bound memory; ``GTOval_sph`` for spherical basis sets
  (def2), ``GTOval_cart`` for Cartesian ones.
"""

from __future__ import annotations

import base64

import numpy as np

MARGIN_BOHR = 4.0  # molecules
ATOM_MARGIN_BOHR = 8.0  # a single atom (kind "atom" jobs)
MAX_SIZE = 72
MIN_SIZE = 2
CHUNK_POINTS = 32768


def _load_mol(wavefunction: dict):
    from pyscf import gto

    return gto.loads(wavefunction["mol"])


def margin_for(natm: int) -> float:
    """Margin in bohr: ATOM_MARGIN_BOHR for a single atom, MARGIN_BOHR otherwise."""
    return ATOM_MARGIN_BOHR if natm == 1 else MARGIN_BOHR


def grid_box(coords_bohr: np.ndarray, size: int, margin_bohr: float | None = None) -> tuple[np.ndarray, float]:
    """Origin (bohr) and spacing (bohr) of the cube enclosing the nuclei plus the margin
    (default: ``margin_for`` the number of nuclei)."""
    coords_bohr = np.asarray(coords_bohr, dtype=float).reshape(-1, 3)
    margin = margin_for(coords_bohr.shape[0]) if margin_bohr is None else float(margin_bohr)
    lo = coords_bohr.min(axis=0) - margin
    hi = coords_bohr.max(axis=0) + margin
    edge = float((hi - lo).max())
    center = 0.5 * (lo + hi)
    origin = center - 0.5 * edge
    return origin, edge / (size - 1)


def grid_points(origin: np.ndarray, spacing: float, size: int) -> np.ndarray:
    """Grid points (size^3, 3) in bohr, x fastest."""
    axis = np.arange(size) * spacing
    gz, gy, gx = np.meshgrid(axis, axis, axis, indexing="ij")
    return np.column_stack([gx.ravel(), gy.ravel(), gz.ravel()]) + origin


def orbital_grid(wavefunction: dict, index: int, spin: str = "alpha", size: int = 48) -> dict:
    """Values of orbital ``index`` (0-based) of the ``spin`` channel on the grid.

    Raises ValueError for an invalid index, spin or size.
    """
    size = int(size)
    if not MIN_SIZE <= size <= MAX_SIZE:
        raise ValueError(f"size must be between {MIN_SIZE} and {MAX_SIZE}, got {size}")
    spins = wavefunction.get("spins") or ["alpha", "beta"][: len(wavefunction["mo_coeff"])]
    if spin not in spins:
        raise ValueError(f"spin must be one of {spins}, got {spin!r}")
    coeff = np.asarray(wavefunction["mo_coeff"][spins.index(spin)], dtype=float)
    index = int(index)
    if not 0 <= index < coeff.shape[1]:
        raise ValueError(f"orbital index must be between 0 and {coeff.shape[1] - 1}, got {index}")

    from pyscf.lib import param

    mol = _load_mol(wavefunction)
    origin, spacing = grid_box(mol.atom_coords(), size)
    points = grid_points(origin, spacing, size)
    c = coeff[:, index]
    deriv = "GTOval_cart" if mol.cart else "GTOval_sph"
    values = np.empty(points.shape[0])
    for start in range(0, points.shape[0], CHUNK_POINTS):
        block = points[start : start + CHUNK_POINTS]
        values[start : start + block.shape[0]] = mol.eval_gto(deriv, block) @ c
    integral = float(np.sum(values**2) * spacing**3)
    bohr = float(param.BOHR)
    return {
        "origin": [float(x * bohr) for x in origin],
        "spacing": float(spacing * bohr),
        "size": size,
        "values": base64.b64encode(values.astype("<f4").tobytes()).decode("ascii"),
        "integral": integral,
    }


def decode_values(encoded: str, size: int) -> np.ndarray:
    """Inverse of the ``values`` encoding: array indexed [z, y, x]."""
    data = np.frombuffer(base64.b64decode(encoded), dtype="<f4")
    return data.reshape(size, size, size)
