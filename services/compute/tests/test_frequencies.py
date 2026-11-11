"""Harmonic frequencies and thermochemistry (ADR 0007, "Frequencies")."""

from __future__ import annotations

import functools

import numpy as np
import pytest

from quantumblocks_compute import frequencies
from quantumblocks_compute.ledger import rt_hartree
from quantumblocks_compute.methods import get_method
from quantumblocks_compute.optimize import optimize_pyscf
from quantumblocks_compute.scf import build_mol, run_scf

SVP = get_method("b3lyp/def2-svp")


@functools.cache
def h2_at_minimum():
    mol = build_mol(["H", "H"], [[0, 0, 0], [0, 0, 0.76]], SVP)
    opt = optimize_pyscf(run_scf(mol, SVP).mf, ["H", "H"])
    assert opt.converged
    mol = build_mol(["H", "H"], opt.positions_angstrom, SVP)
    out = run_scf(mol, SVP)
    return out.mf


def test_small_imaginary_values_are_noise_not_imaginary_modes() -> None:
    """ADR 0007: only |nu| > 20 cm-1 counts as an imaginary mode; smaller imaginary values
    (DFT grid noise, loose convergence) are listed as near_zero_imaginary."""
    assert frequencies.IMAGINARY_THRESHOLD == 20.0
    f = np.array([0 + 12.5j, 0 + 20.0j, 0 + 25.0j, 0 + 3j, 500 + 0j, 0 + 1e-9j])
    assert frequencies.imaginary_count(f) == 1
    assert frequencies.near_zero_imaginary(f) == [-20.0, -12.5, -3.0]
    assert frequencies.signed_wavenumbers(f).tolist() == [-12.5, -20.0, -25.0, -3.0, 500.0, 0.0]
    assert frequencies.near_zero_imaginary(np.array([100.0])) == []


def test_signed_wavenumbers_and_imaginary_count() -> None:
    f = np.array([0 + 800j, 1500 + 0j, 3000 + 0j, 0 + 1e-9j])
    assert frequencies.signed_wavenumbers(f).tolist() == [-800.0, 1500.0, 3000.0, 0.0]
    assert frequencies.imaginary_count(f) == 1
    assert frequencies.imaginary_count(np.array([100.0, 200.0])) == 0
    assert frequencies.signed_wavenumbers(np.array([100.0])).tolist() == [100.0]


def test_finite_difference_hessian_of_a_quadratic() -> None:
    rng = np.random.default_rng(1)
    a = rng.normal(size=(6, 6))
    k = a @ a.T  # symmetric force-constant matrix

    def gradient(x):
        return (k @ np.asarray(x).reshape(-1)).reshape(-1, 3)

    h = frequencies.finite_difference_hessian(gradient, np.zeros((2, 3)))
    assert h.shape == (2, 2, 3, 3)
    assert np.allclose(h.transpose(0, 2, 1, 3).reshape(6, 6), k, atol=1e-9)


def test_h2_frequency_and_thermochemistry() -> None:
    mf = h2_at_minimum()
    out = frequencies.compute_pyscf(mf)
    assert out["imaginary_count"] == 0
    assert out["near_zero_imaginary"] == []
    assert len(out["wavenumbers_cm1"]) == 1  # linear diatomic: one vibration
    nu = out["wavenumbers_cm1"][0]
    assert 4300 < nu < 4600  # B3LYP harmonic H2 stretch
    # ZPE = h c nu / 2
    assert out["zpe_hartree"] == pytest.approx(nu / 2 / 219474.6313702, rel=1e-6)
    # Beyond the ZPE: 3/2 RT translation + RT rotation + RT (H = U + pV); vibration negligible.
    assert out["thermal_enthalpy_beyond_zpe_hartree"] == pytest.approx(3.5 * rt_hartree(298.15), rel=1e-3)
    assert out["thermal_enthalpy_correction_hartree"] == pytest.approx(
        out["zpe_hartree"] + out["thermal_enthalpy_beyond_zpe_hartree"]
    )
    assert out["temperature_K"] == 298.15 and out["harmonic"] is True


def test_analytic_hessian_matches_finite_differences_of_gradients() -> None:
    mf = h2_at_minimum()
    mol = mf.mol
    analytic = frequencies.analytic_hessian(mf)
    scanner = mf.nuc_grad_method().as_scanner()

    def gradient(x_bohr):
        m = mol.set_geom_(x_bohr, unit="Bohr", inplace=False)
        return scanner(m)[1]

    numeric = frequencies.finite_difference_hessian(gradient, mol.atom_coords())
    assert np.allclose(analytic, numeric, atol=2e-4)


def test_mass_only_mol_reproduces_the_pyscf_analysis() -> None:
    mf = h2_at_minimum()
    hess = frequencies.analytic_hessian(mf)
    reference = frequencies.analyze(mf.mol, hess, mf.e_tot)
    bare = frequencies.mass_only_mol(["H", "H"], mf.mol.atom_coords(unit="Angstrom"))
    assert bare.nao == 0
    other = frequencies.analyze(bare, hess, mf.e_tot)
    assert other["wavenumbers_cm1"] == pytest.approx(reference["wavenumbers_cm1"])
    assert other["thermal_enthalpy_correction_hartree"] == pytest.approx(
        reference["thermal_enthalpy_correction_hartree"], rel=1e-9
    )
