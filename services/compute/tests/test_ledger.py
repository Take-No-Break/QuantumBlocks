"""Computed energy ledger (ADR 0007, "Computed energy ledger")."""

from __future__ import annotations

import pytest

from quantumblocks_compute import ledger
from quantumblocks_compute.ledger import AtomEnergy, build_ledger

WATER_ATOMS = [AtomEnergy("O", 3, -75.0), AtomEnergy("H", 2, -0.5), AtomEnergy("H", 2, -0.5)]


def test_unit_conversions() -> None:
    assert ledger.hartree_kj_per_mol() == pytest.approx(2625.4996, rel=1e-6)
    # R T at 298.15 K = 2.4790 kJ/mol
    assert ledger.rt_hartree(298.15) * ledger.hartree_kj_per_mol() == pytest.approx(2.4790, abs=1e-4)


def test_electronic_only() -> None:
    out = build_ledger(-76.4, WATER_ATOMS)
    assert [e["kind"] for e in out["entries"]] == ["electronic"]
    assert out["entries"][0]["value_kJ"] == pytest.approx(-0.4 * ledger.hartree_kj_per_mol())
    assert out["total_kJ"] == pytest.approx(out["entries"][0]["value_kJ"], abs=1e-9)
    assert out["closure_ok"] is True
    assert out["atoms"] == [
        {"symbol": "O", "multiplicity": 3, "energy_hartree": -75.0},
        {"symbol": "H", "multiplicity": 2, "energy_hartree": -0.5},
        {"symbol": "H", "multiplicity": 2, "energy_hartree": -0.5},
    ]
    assert "charge" not in out["entries"][0]["detail"]


def test_all_entries_and_closure() -> None:
    to_kj = ledger.hartree_kj_per_mol()
    rt = ledger.rt_hartree(298.15)
    out = build_ledger(-76.4, WATER_ATOMS, zpe_hartree=0.021, thermal_beyond_zpe_hartree=4 * rt)
    entries = {e["kind"]: e["value_kJ"] for e in out["entries"]}
    assert list(entries) == ["electronic", "zero-point", "thermal-298"]
    assert entries["zero-point"] == pytest.approx(0.021 * to_kj)
    # molecule beyond ZPE (4 RT) minus 5/2 RT for each of the three free atoms
    assert entries["thermal-298"] == pytest.approx((4 - 7.5) * rt * to_kj)
    expected_total = ((-76.4 + 0.021 + 4 * rt) - (-76.0 + 7.5 * rt)) * to_kj
    assert out["total_kJ"] == pytest.approx(expected_total, abs=1e-9)
    assert abs(out["closure_error_kJ"]) <= ledger.CLOSURE_TOLERANCE_KJ == 1e-6
    assert out["closure_ok"] is True


def test_charged_molecule_says_the_entry_includes_the_charge() -> None:
    out = build_ledger(-75.8, [AtomEnergy("O", 3, -75.0), AtomEnergy("H", 2, -0.5)], charge=-1)
    detail = out["entries"][0]["detail"]
    assert "charge -1" in detail
    assert "no per-atom ionization" in detail


def test_no_per_bond_entries() -> None:
    out = build_ledger(-76.4, WATER_ATOMS, zpe_hartree=0.02, thermal_beyond_zpe_hartree=0.004)
    assert {e["kind"] for e in out["entries"]} <= {"electronic", "zero-point", "thermal-298"}


def test_binding_energy_is_electronic_plus_zpe() -> None:
    out = build_ledger(-76.4, WATER_ATOMS, zpe_hartree=0.02, thermal_beyond_zpe_hartree=0.004)
    entries = {e["kind"]: e["value_kJ"] for e in out["entries"]}
    assert ledger.binding_energy_kj(out) == pytest.approx(entries["electronic"] + entries["zero-point"])
    unbound = build_ledger(-5.80, [AtomEnergy("He", 1, -2.905), AtomEnergy("He", 1, -2.905)])
    assert ledger.binding_energy_kj(unbound) > 0
