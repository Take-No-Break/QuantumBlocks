"""Harmonic frequencies and thermochemistry (ADR 0007, "Frequencies").

- PySCF methods: analytic Hessian (``mf.Hessian()``).
- Other sources (GFN2-xTB): central finite differences of analytic gradients.
- Then ``pyscf.hessian.thermo.harmonic_analysis`` (translations and rotations projected out)
  and ``pyscf.hessian.thermo.thermo`` at 298.15 K and 101325 Pa (rigid rotor, harmonic
  oscillator, ideal gas).

Conventions of the returned values:
- ``wavenumbers_cm1``: harmonic wavenumbers in cm^-1 of all vibrational modes; an imaginary
  value is reported as a negative number (-|Im|).
- ``imaginary_count``: modes with an imaginary wavenumber of magnitude above
  IMAGINARY_THRESHOLD (20 cm^-1). Smaller imaginary values come from numerical noise (DFT
  integration grid, finite convergence thresholds) at a true minimum, so they are listed in
  ``near_zero_imaginary`` (negative numbers, cm^-1) and not counted.
- ``zpe_hartree``: zero-point energy, sum of h*nu/2 over the real modes.
- ``thermal_enthalpy_correction_hartree``: H(298.15 K) - E_electronic, which INCLUDES the ZPE
  (the usual convention of quantum-chemistry programs).
- ``thermal_enthalpy_beyond_zpe_hartree``: the same correction without the ZPE; the ledger
  uses it so that the ZPE is not counted twice.
"""

from __future__ import annotations

from collections.abc import Callable
from types import SimpleNamespace

import numpy as np

TEMPERATURE_K = 298.15
PRESSURE_PA = 101325.0
IMAGINARY_THRESHOLD = 20.0  # cm^-1: |nu| above this counts as an imaginary mode
NOISE_FLOOR = 1e-6  # cm^-1: below this an imaginary part is treated as exactly zero


def is_x2c(mf) -> bool:
    from pyscf.x2c import x2c

    return isinstance(mf, x2c._X2C_SCF)


def analytic_hessian(mf) -> np.ndarray:
    """Hessian (natm, natm, 3, 3) in Eh/bohr^2 of a converged PySCF SCF.

    Analytic for non-relativistic SCF. For scalar-relativistic X2C (Tier C, ADR 0011) PySCF
    2.15's analytic Hessian is wrong (checked against finite differences of the analytic
    gradient for HI: 4.75e4 against 0.213 Eh/bohr^2), so the Hessian is the central finite
    difference of the analytic X2C gradient, which agrees with finite energy differences.
    """
    if hasattr(mf, "undo_soscf") and hasattr(mf, "_scf"):
        mf = mf.undo_soscf()
    if is_x2c(mf):
        scanner = mf.nuc_grad_method().as_scanner()
        mol0 = mf.mol

        def gradient(positions_bohr):
            mol = mol0.set_geom_(np.asarray(positions_bohr), unit="Bohr", inplace=False)
            energy, grad = scanner(mol)
            if not scanner.converged:
                raise RuntimeError("SCF did not converge in a finite-difference Hessian step")
            return grad

        return finite_difference_hessian(gradient, mol0.atom_coords(unit="Bohr"))
    hess = mf.Hessian()
    hess.verbose = 0
    return np.asarray(hess.kernel())


def finite_difference_hessian(
    gradient: Callable[[np.ndarray], np.ndarray],
    positions_bohr,
    step_bohr: float = 5e-3,
) -> np.ndarray:
    """Central-difference Hessian (natm, natm, 3, 3) from a gradient function in bohr units.

    ``gradient`` maps positions (natm, 3) in bohr to the gradient (natm, 3) in Eh/bohr.
    The result is symmetrized.
    """
    x0 = np.asarray(positions_bohr, dtype=float).reshape(-1, 3)
    natm = x0.shape[0]
    h = np.zeros((natm * 3, natm * 3))
    for k in range(natm * 3):
        a, c = divmod(k, 3)
        xp = x0.copy()
        xm = x0.copy()
        xp[a, c] += step_bohr
        xm[a, c] -= step_bohr
        gp = np.asarray(gradient(xp), dtype=float).reshape(-1)
        gm = np.asarray(gradient(xm), dtype=float).reshape(-1)
        h[k] = (gp - gm) / (2.0 * step_bohr)
    h = 0.5 * (h + h.T)
    return h.reshape(natm, 3, natm, 3).transpose(0, 2, 1, 3)


def signed_wavenumbers(freq_wavenumber) -> np.ndarray:
    """Real wavenumbers, imaginary modes as negative numbers."""
    f = np.asarray(freq_wavenumber)
    if np.iscomplexobj(f):
        return np.where(np.abs(f.imag) > NOISE_FLOOR, -np.abs(f.imag), f.real)
    return f.astype(float)


def imaginary_count(freq_wavenumber) -> int:
    """Number of imaginary modes with |nu| > IMAGINARY_THRESHOLD."""
    f = np.asarray(freq_wavenumber)
    if not np.iscomplexobj(f):
        return 0
    return int(np.count_nonzero(np.abs(f.imag) > IMAGINARY_THRESHOLD))


def near_zero_imaginary(freq_wavenumber) -> list[float]:
    """Imaginary values with NOISE_FLOOR < |nu| <= IMAGINARY_THRESHOLD, as negative numbers."""
    f = np.asarray(freq_wavenumber)
    if not np.iscomplexobj(f):
        return []
    small = np.abs(f.imag)
    mask = (small > NOISE_FLOOR) & (small <= IMAGINARY_THRESHOLD)
    return [float(-x) for x in np.sort(small[mask])[::-1]]


def analyze(mol, hessian, e_tot: float, temperature: float = TEMPERATURE_K) -> dict:
    """Harmonic analysis and RRHO thermochemistry for a PySCF Mole (masses, coordinates, spin).

    Returns the ``frequencies`` section of a ComputeResult plus
    ``thermal_enthalpy_beyond_zpe_hartree`` for the ledger.
    """
    from pyscf.hessian import thermo

    res = thermo.harmonic_analysis(mol, np.asarray(hessian), imaginary_freq=True)
    model = SimpleNamespace(mol=mol, e_tot=float(e_tot))
    th = thermo.thermo(model, res["freq_au"], temperature, PRESSURE_PA)
    zpe = float(th["ZPE"][0])
    h_corr = float(th["H_tot"][0] - th["E0"][0])
    g_corr = float(th["G_tot"][0] - th["E0"][0])
    wn = signed_wavenumbers(res["freq_wavenumber"])
    # Cartesian displacement of the most imaginary mode (scaled so the largest component is 1),
    # used by the runner for one restart along that mode. Removed before the result is returned.
    imaginary_mode = None
    f = np.asarray(res["freq_wavenumber"])
    if np.iscomplexobj(f) and imaginary_count(f) > 0:
        k = int(np.argmax(np.abs(f.imag)))
        mode = np.asarray(res["norm_mode"][k], dtype=float).reshape(-1, 3)
        imaginary_mode = (mode / np.abs(mode).max()).tolist()
    return {
        "_imaginary_mode": imaginary_mode,
        "wavenumbers_cm1": [float(x) for x in np.sort(wn)],
        "imaginary_count": imaginary_count(res["freq_wavenumber"]),
        "near_zero_imaginary": near_zero_imaginary(res["freq_wavenumber"]),
        "zpe_hartree": zpe,
        "thermal_enthalpy_correction_hartree": h_corr,
        "thermal_enthalpy_beyond_zpe_hartree": h_corr - zpe,
        # RRHO Gibbs free-energy correction G - E (298.15 K, 1 atm); imaginary modes are left out.
        "gibbs_correction_hartree": g_corr,
        "temperature_K": float(temperature),
        "harmonic": True,
    }


def normal_modes(mol, hessian) -> tuple[np.ndarray, np.ndarray]:
    """Signed wavenumbers (cm^-1, imaginary negative) and Cartesian normal modes (k, natm, 3),
    sorted from the lowest; translations and rotations are projected out."""
    from pyscf.hessian import thermo

    res = thermo.harmonic_analysis(mol, np.asarray(hessian), imaginary_freq=True)
    wn = signed_wavenumbers(res["freq_wavenumber"])
    modes = np.asarray(res["norm_mode"], dtype=float).reshape(len(wn), -1, 3)
    order = np.argsort(wn)
    return wn[order], modes[order]


def compute_pyscf(mf) -> dict:
    """Analytic Hessian + harmonic analysis for a converged PySCF SCF at its geometry."""
    hess = analytic_hessian(mf)
    return analyze(mf.mol, hess, float(mf.e_tot))


def mass_only_mol(symbols, positions_angstrom, charge: int = 0, spin: int = 0):
    """A PySCF Mole without basis functions, for harmonic analysis of non-PySCF Hessians."""
    from pyscf import gto

    mol = gto.Mole()
    mol.atom = [[s, tuple(float(c) for c in p)] for s, p in zip(symbols, np.asarray(positions_angstrom))]
    mol.unit = "Angstrom"
    mol.basis = {}
    mol.charge = charge
    mol.spin = spin
    mol.verbose = 0
    mol.build(parse_arg=False)
    return mol
