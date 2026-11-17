"""Evaluate one orbital of a finished job on a cubic grid (ADR 0007, "Orbital grid").

- The grid is a cube around the nuclei with a margin on every side, ``size`` points per edge
  (2 <= size <= 72), origin and spacing reported in Å. The margin is 4 bohr for molecules and
  8 bohr for a single atom: diffuse atomic valence orbitals (for example Fe 4s) extend well
  beyond 4 bohr, and an atom's box is otherwise small.
- ``values``: psi at the grid points, in atomic units (bohr^-3/2), as base64 of float32
  little-endian, with x varying fastest, then y, then z.
- ``integral``: sum |psi|^2 dV over the grid (dV in bohr^3), a check on the grid extent and
  resolution (close to 1 when the box and grid are adequate).
- ``orbital_cube`` writes the same grid as Gaussian cube text (bohr, x outermost, z innermost).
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


def _orbital_values(wavefunction: dict, index: int, spin: str, size: int):
    """``(mol, origin_bohr, spacing_bohr, values)`` of one orbital on the grid, x fastest.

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

    mol = _load_mol(wavefunction)
    origin, spacing = grid_box(mol.atom_coords(), size)
    points = grid_points(origin, spacing, size)
    c = coeff[:, index]
    deriv = "GTOval_cart" if mol.cart else "GTOval_sph"
    values = np.empty(points.shape[0])
    for start in range(0, points.shape[0], CHUNK_POINTS):
        block = points[start : start + CHUNK_POINTS]
        values[start : start + block.shape[0]] = mol.eval_gto(deriv, block) @ c
    return mol, origin, spacing, values


def orbital_grid(wavefunction: dict, index: int, spin: str = "alpha", size: int = 48) -> dict:
    """Values of orbital ``index`` (0-based) of the ``spin`` channel on the grid.

    Raises ValueError for an invalid index, spin or size.
    """
    from pyscf.lib import param

    _, origin, spacing, values = _orbital_values(wavefunction, index, spin, size)
    integral = float(np.sum(values**2) * spacing**3)
    bohr = float(param.BOHR)
    return {
        "origin": [float(x * bohr) for x in origin],
        "spacing": float(spacing * bohr),
        "size": int(size),
        "values": base64.b64encode(values.astype("<f4").tobytes()).decode("ascii"),
        "integral": integral,
    }


def _comment(text: str) -> str:
    """One cube comment line: printable ASCII only, no line breaks."""
    return "".join(ch if " " <= ch <= "~" else "?" for ch in text)


def orbital_cube(
    wavefunction: dict,
    index: int,
    spin: str = "alpha",
    size: int = 48,
    title: str = "",
    description: str = "",
) -> str:
    """Gaussian cube text of one orbital on the same grid as :func:`orbital_grid`.

    - Lines 1 and 2 are comments (``title`` and ``description``; non-ASCII characters are
      replaced by ``?``).
    - Line 3: number of atoms (positive, so no MO-index record follows) and the origin.
    - Lines 4 to 6: point count and step vector of each axis, positive counts, so distances
      are in bohr; axis 1 is x (slowest), axis 3 is z (fastest).
    - Atom lines: atomic number, nuclear charge, position in bohr. With an ECP the charge column
      holds the full atomic number; the atomic number column is what readers use.
    - Data: psi in bohr^-3/2 with x outermost and z innermost, ``%13.5E`` and at most 6 values
      per line; every z-row starts on a new line.

    Raises ValueError for an invalid index, spin or size.
    """
    mol, origin, spacing, values = _orbital_values(wavefunction, index, spin, size)
    size = int(size)
    lines = [_comment(title), _comment(description)]
    lines.append(f"{mol.natm:5d}{origin[0]:12.6f}{origin[1]:12.6f}{origin[2]:12.6f}")
    for axis in range(3):
        step = [0.0, 0.0, 0.0]
        step[axis] = spacing
        lines.append(f"{size:5d}{step[0]:12.6f}{step[1]:12.6f}{step[2]:12.6f}")
    for ia in range(mol.natm):
        z = int(mol.atom_charge(ia) + mol.atom_nelec_core(ia))
        x, y, zc = mol.atom_coord(ia)
        lines.append(f"{z:5d}{float(z):12.6f}{x:12.6f}{y:12.6f}{zc:12.6f}")
    # values are indexed [z, y, x] (x fastest); the cube wants x outermost, z innermost.
    rows = values.reshape(size, size, size).transpose(2, 1, 0).reshape(size * size, size)
    for row in rows:
        for start in range(0, size, 6):
            lines.append("".join(f"{v:13.5E}" for v in row[start : start + 6]))
    return "\n".join(lines) + "\n"


#: Flag lines of the PySCF Molden writer and the spelling of the Molden format page.
_MOLDEN_FLAGS = {"[5d7f]": "[5D7F]", "[9g]": "[9G]", "[6d]": "[6D]", "[10f]": "[10F]", "[15g]": "[15G]"}


def molden_text(wavefunction: dict, energies: list[list[float]] | None = None) -> str:
    """Molden text of a stored wavefunction, written by ``pyscf.tools.molden``.

    - The molecule is rebuilt from the ``mol`` dump; MO coefficients and occupations come from
      the wavefunction, ``energies`` (hartree, one list per spin channel, in the order of
      ``spins``) from the job result. Without energies the writer numbers the orbitals instead.
    - ``[Atoms] (AU)``: positions in bohr. ``[GTO]`` is in atomic units.
    - Spherical basis sets (def2) get the ``[5D7F]`` and ``[9G]`` flags, Cartesian ones
      ``[6D]``, ``[10F]`` and ``[15G]``. PySCF writes them in lower case; they are written here
      as on the Molden format page.
    - Unrestricted wavefunctions: all alpha orbitals, then all beta orbitals, in one ``[MO]``.
    - With effective core potentials a ``[core]`` section gives the core electrons per atom.
    - Shells with l >= 5 cannot be written in Molden; such a basis raises ValueError instead of
      being truncated silently (no basis of the method catalog has them).
    """
    import io

    from pyscf.tools import molden

    mol = _load_mol(wavefunction)
    if any(mol.bas_angular(ib) > 4 for ib in range(mol.nbas)):
        raise ValueError("the basis set has shells with l >= 5, which the Molden format cannot hold")
    spins = wavefunction.get("spins") or ["alpha", "beta"][: len(wavefunction["mo_coeff"])]
    out = io.StringIO()
    molden.header(mol, out, ignore_h=False)
    for k, spin in enumerate(spins):
        ene = None if energies is None else np.asarray(energies[k], dtype=float)
        molden.orbital_coeff(
            mol,
            out,
            np.asarray(wavefunction["mo_coeff"][k], dtype=float),
            spin="Alpha" if spin == "alpha" else "Beta",
            ene=ene,
            occ=np.asarray(wavefunction["mo_occ"][k], dtype=float),
            ignore_h=False,
        )
    lines = [_MOLDEN_FLAGS.get(line, line) for line in out.getvalue().split("\n")]
    _set_atomic_numbers(lines, mol)
    return "\n".join(lines)


def _set_atomic_numbers(lines: list[str], mol) -> None:
    """Write the true atomic number into the third ``[Atoms]`` column, in place.

    ``pyscf.tools.molden.header`` writes ``mol.atom_charge``, which with an ECP is the
    ECP-reduced charge (Xe with 28 core electrons: 26, read as Fe). In the Molden format that
    column is the atomic number, so it becomes charge + ECP core electrons, the rule of
    :func:`orbital_cube`. The ``[core]`` section stays for ECP-aware readers (Molden2AIM).
    """
    start = lines.index("[Atoms] (AU)") + 1
    for ia in range(mol.natm):
        fields = lines[start + ia].split()
        if len(fields) != 6 or fields[1] != str(ia + 1):
            raise RuntimeError(f"unexpected [Atoms] line from the PySCF Molden writer: {lines[start + ia]!r}")
        z = int(round(mol.atom_charge(ia) + mol.atom_nelec_core(ia)))
        x, y, zc = mol.atom_coord(ia)
        lines[start + ia] = f"{fields[0]}   {ia + 1}   {z}   {x:18.14f}   {y:18.14f}   {zc:18.14f}"


def decode_values(encoded: str, size: int) -> np.ndarray:
    """Inverse of the ``values`` encoding: array indexed [z, y, x]."""
    data = np.frombuffer(base64.b64decode(encoded), dtype="<f4")
    return data.reshape(size, size, size)
