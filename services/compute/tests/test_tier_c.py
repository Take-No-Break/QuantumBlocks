"""Tier C: scalar-relativistic X2C with Dyall basis sets (ADR 0011 gate).

The reference first ionization energies are read from data/elements (NIST ASD, measured).
Tolerances were fixed before the first run of this file: Au and Hg ± 0.3 eV, Pb ± 0.5 eV (Pb has
an open 6p shell, where the missing spin-orbit coupling lowers the scalar-relativistic value).
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from quantumblocks_compute.methods import catalog, element_supported, get_method, supported_atomic_numbers
from quantumblocks_compute.runner import run_job

DATA = Path(__file__).resolve().parents[3] / "data" / "elements"
HARTREE_EV = 27.211386245981
TIER_C = "b3lyp-x2c/dyall-v2z"


def nist_ip(symbol: str) -> float:
    path = next(DATA.glob(f"*-{symbol}.json"))
    record = json.loads(path.read_text(encoding="utf-8"))
    first = record["energies"]["ionization_eV"][0]
    assert first["stage"] == 1
    return float(first["value"])


def multiplicity(symbol: str) -> int:
    path = next(DATA.glob(f"*-{symbol}.json"))
    return int(json.loads(path.read_text(encoding="utf-8"))["ground_state"]["multiplicity"])


def atom_energy(symbol: str, charge: int, mult: int, method: str) -> float:
    result, _ = run_job(
        {
            "kind": "atom",
            "molecule": {"atoms": [{"symbol": symbol, "position": [0, 0, 0]}], "charge": charge, "multiplicity": mult},
            "method": method,
            "atom_multiplicities": {symbol: mult},
        }
    )
    assert result["status"] == "ok", result["messages"]
    assert result["method"]["tier"] == ("C" if "x2c" in method else "B")
    return result["scf"]["energy_hartree"]


def nonrelativistic_ip(symbol: str, mult0: int, mult1: int) -> float:
    """Same functional and basis without X2C (direct PySCF), to show the relativistic effect."""
    from pyscf import dft, gto

    energies = []
    for charge, mult in ((0, mult0), (1, mult1)):
        mol = gto.M(atom=f"{symbol} 0 0 0", basis="dyall-v2z", charge=charge, spin=mult - 1, verbose=0)
        mf = dft.UKS(mol)
        mf.xc = "b3lyp"
        energies.append(mf.kernel())
    return (energies[1] - energies[0]) * HARTREE_EV


CASES = [("Au", 1, 0.3), ("Hg", 2, 0.3), ("Pb", 2, 0.5)]  # symbol, cation multiplicity, tolerance eV


@pytest.mark.parametrize(("symbol", "cation_mult", "tol"), CASES)
def test_first_ionization_energy_against_nist(symbol, cation_mult, tol):
    mult = multiplicity(symbol)
    ip = (atom_energy(symbol, 1, cation_mult, TIER_C) - atom_energy(symbol, 0, mult, TIER_C)) * HARTREE_EV
    assert ip == pytest.approx(nist_ip(symbol), abs=tol)
    if symbol in ("Au", "Hg"):
        # The scalar-relativistic stabilization of 6s is the point of Tier C: for Au and Hg the
        # non-relativistic value is far too low (by about 2 eV).
        assert abs(ip - nist_ip(symbol)) < abs(nonrelativistic_ip(symbol, mult, cation_mult) - nist_ip(symbol)) - 1.0


def test_catalog_covers_every_element_without_ecp():
    method = get_method(TIER_C)
    assert method.tier == "C" and method.relativistic == "sfx2c1e" and not method.uses_ecp
    assert supported_atomic_numbers(TIER_C) == list(range(1, 119))
    assert element_supported("Og", TIER_C) and not element_supported("Og", "b3lyp/def2-svp")
    entry = next(m for m in catalog() if m["id"] == TIER_C)
    assert entry["elements"]["max_z"] == 118
    assert entry["elements"]["predicted_from_z"] == 104
    assert "all-electron" in entry["elements"]["ecp"]
    assert any(c["key"] == "dyall" for c in entry["citations"])


def test_x2c_hessian_matches_finite_energy_differences():
    # PySCF's analytic sfX2C Hessian is wrong; analytic_hessian uses finite gradient differences.
    from pyscf import dft, gto

    from quantumblocks_compute.frequencies import analytic_hessian

    def mf_at(z):
        mol = gto.M(atom=f"H 0 0 0; I 0 0 {z}", basis="dyall-v2z", unit="Bohr", verbose=0)
        mf = dft.RKS(mol)
        mf.xc = "b3lyp"
        mf = mf.sfx2c1e()
        mf.conv_tol = 1e-11
        mf.kernel()
        return mf

    z, d = 3.04, 2e-3
    k_energy = (mf_at(z + d).e_tot - 2 * mf_at(z).e_tot + mf_at(z - d).e_tot) / d**2
    h = analytic_hessian(mf_at(z))
    assert h[1, 1, 2, 2] == pytest.approx(k_energy, rel=0.02)
    assert np.allclose(h.transpose(1, 0, 3, 2), h, atol=1e-6)


def test_superheavy_results_are_labelled_predictions():
    result, _ = run_job(
        {
            "kind": "atom",
            "molecule": {"atoms": [{"symbol": "Og", "position": [0, 0, 0]}], "charge": 0, "multiplicity": 1},
            "method": "hf-x2c/dyall-v2z",
            "atom_multiplicities": {"Og": 1},
        }
    )
    assert result["status"] == "ok", result["messages"]
    assert result["method"]["tier"] == "C"
    assert result["messages"][0].startswith("Prediction: Og")
    assert "Spin-orbit" in result["messages"][0]
