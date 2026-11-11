"""SCF layer (ADR 0007, "Calculations / SCF") and the geometry utilities it relies on."""

from __future__ import annotations

import functools

import numpy as np
import pytest

from quantumblocks_compute import chemistry, scf
from quantumblocks_compute.methods import get_method

SVP = get_method("b3lyp/def2-svp")
HF = get_method("hf/def2-svp")

WATER = (["O", "H", "H"], [[0, 0, 0.1173], [0, 0.7572, -0.4692], [0, -0.7572, -0.4692]])


@functools.cache
def water_outcome():
    mol = scf.build_mol(*WATER, SVP)
    return mol, scf.run_scf(mol, SVP)


# --------------------------------------------------------------------------------------------
# Geometry utilities (chemistry.py)


def test_element_lookup() -> None:
    assert chemistry.atomic_number("o") == 8
    assert chemistry.atomic_number("FE") == 26
    assert chemistry.normalize_symbol("cl") == "Cl"
    assert chemistry.element_symbol(86) == "Rn"
    for bad in ("Xx", "", "1", "C1"):
        with pytest.raises(ValueError):
            chemistry.atomic_number(bad)


def test_covalent_radius_and_bonds() -> None:
    assert chemistry.covalent_radius("H") == pytest.approx(0.31, abs=0.01)
    assert chemistry.covalent_radius("C") == pytest.approx(0.73, abs=0.01)  # PySCF table value
    bonds = chemistry.bonds(*WATER)
    assert [(i, j) for i, j, _ in bonds] == [(0, 1), (0, 2)]
    assert bonds[0][2] == pytest.approx(0.9572, abs=1e-3)


def test_fragments_use_1_25_times_the_radii() -> None:
    r = 2 * chemistry.covalent_radius("H") * chemistry.BOND_SCALE
    assert chemistry.BOND_SCALE == 1.25
    assert chemistry.fragment_count(["H", "H"], [[0, 0, 0], [0, 0, r - 1e-3]]) == 1
    assert chemistry.fragment_count(["H", "H"], [[0, 0, 0], [0, 0, r + 1e-3]]) == 2
    two_h2 = [[0, 0, 0], [0, 0, 0.74], [5, 0, 0], [5, 0, 0.74]]
    assert chemistry.fragments(["H"] * 4, two_h2) == [[0, 1], [2, 3]]
    assert chemistry.fragment_count(["He"], [[0, 0, 0]]) == 1


def test_internal_coordinates() -> None:
    xyz = np.array([[0, 0, 0], [1, 0, 0], [0, 2, 0]], dtype=float)
    assert chemistry.distance(xyz, 1, 2) == pytest.approx(np.sqrt(5))
    assert chemistry.angle_deg(xyz, 1, 0, 2) == pytest.approx(90.0)
    assert chemistry.angle_deg([[0, 0, -1], [0, 0, 0], [0, 0, 1]], 0, 1, 2) == pytest.approx(180.0)
    assert chemistry.electron_count(["O", "H"], -1) == 10
    assert chemistry.composition(["H", "O", "H"]) == {"H": 2, "O": 1}


# --------------------------------------------------------------------------------------------
# SCF


def test_build_mol_units_basis_and_ecp() -> None:
    mol = scf.build_mol(["H", "I"], [[0, 0, 0], [0, 0, 1.61]], SVP)
    assert mol.unit.lower().startswith("ang")
    assert mol.basis == "def2-svp"
    assert set(mol.ecp) == {"I"}
    assert mol.nelectron == 1 + 53 - 28  # def2 ECP replaces 28 core electrons of iodine
    assert np.linalg.norm(mol.atom_coords(unit="Angstrom")[1] - [0, 0, 1.61]) < 1e-9


def test_settings_follow_the_adr() -> None:
    mol = scf.build_mol(*WATER, SVP)
    mf = scf.make_mf(mol, SVP, unrestricted=False)
    assert mf.xc == "b3lyp"
    assert mf.grids.level == 3
    assert mf.conv_tol == 1e-9
    assert mf.max_cycle == 100
    assert not mf.chkfile


def test_closed_shell_water_is_restricted_and_converges() -> None:
    mol, out = water_outcome()
    assert out.converged and out.restricted and not out.second_order
    assert out.cycles > 0
    assert out.s2 == out.s2_ideal == 0.0
    assert out.energy == pytest.approx(-76.358, abs=2e-3)  # B3LYP/def2-SVP near equilibrium
    assert scf.internal_stability(out.mf) is True
    section = out.section()
    for key in ("energy_hartree", "converged", "cycles", "s2", "s2_ideal", "stable", "restricted"):
        assert key in section


def test_open_shell_is_unrestricted_with_s2() -> None:
    mol = scf.build_mol(["O", "H"], [[0, 0, 0], [0, 0, 0.97]], SVP, spin=1)
    out = scf.run_scf(mol, SVP)
    assert out.converged and not out.restricted
    assert out.s2_ideal == pytest.approx(0.75)
    assert out.s2 == pytest.approx(0.75, abs=0.01)
    assert [c.spin for c in scf.channels(out.mf)] == ["alpha", "beta"]


def test_hartree_fock_method_builds_hf() -> None:
    mol = scf.build_mol(["H", "H"], [[0, 0, 0], [0, 0, 0.735]], HF)
    out = scf.run_scf(mol, HF)
    assert out.converged
    assert not hasattr(out.mf, "xc")
    assert out.energy == pytest.approx(-1.128, abs=5e-3)  # HF/def2-SVP


def test_progress_events_per_scf_cycle() -> None:
    events: list[dict] = []
    mol = scf.build_mol(["H", "F"], [[0, 0, 0], [0, 0, 0.92]], SVP)
    out = scf.run_scf(mol, SVP, progress=events.append)
    assert out.converged
    assert len(events) == out.cycles
    assert [e["step"] for e in events] == list(range(1, out.cycles + 1))
    assert all(e["stage"] == "scf" and np.isfinite(e["energy_hartree"]) for e in events)


def test_non_convergence_falls_back_to_newton_and_is_reported(monkeypatch) -> None:
    monkeypatch.setattr(scf, "MAX_CYCLE", 2)
    mol = scf.build_mol(*WATER, SVP)
    out = scf.run_scf(mol, SVP)
    assert out.second_order
    assert not out.converged
    assert any("second-order SCF" in m for m in out.messages)
    assert any("did not converge either" in m for m in out.messages)


def test_newton_fallback_can_rescue(monkeypatch) -> None:
    # 4 DIIS cycles are too few for 1e-9, but the second-order solver then converges.
    monkeypatch.setattr(scf, "MAX_CYCLE", 4)
    mol = scf.build_mol(*WATER, SVP)
    out = scf.run_scf(mol, SVP)
    assert out.second_order
    assert out.converged
    assert out.energy == pytest.approx(water_outcome()[1].energy, abs=1e-7)
    assert len(out.messages) == 1


def test_frontier_labels_and_orbitals_section() -> None:
    mol, out = water_outcome()
    chans = scf.channels(out.mf)
    labels = scf.frontier_labels(chans[0])
    assert labels[:6] == ["HOMO-4", "HOMO-3", "HOMO-2", "HOMO-1", "HOMO", "LUMO"]
    section = scf.orbitals_section(chans)
    assert section["homo"] == {"spin": "alpha", "index": 4, "energy_hartree": pytest.approx(chans[0].energies[4])}
    assert section["lumo"]["index"] == 5
    gap = (chans[0].energies[5] - chans[0].energies[4]) * 27.211386
    assert section["gap_eV"] == pytest.approx(gap, rel=1e-6)
    ch = section["channels"][0]
    assert len(ch["energies_hartree"]) == len(ch["occupations"]) == len(ch["labels"]) == mol.nao
    assert sum(ch["occupations"]) == pytest.approx(10.0)


def test_unrestricted_homo_lumo_across_channels() -> None:
    mol = scf.build_mol(["O", "H"], [[0, 0, 0], [0, 0, 0.97]], SVP, spin=1)
    out = scf.run_scf(mol, SVP)
    chans = scf.channels(out.mf)
    section = scf.orbitals_section(chans)
    occupied = [(e, c.spin) for c in chans for e, n in zip(c.energies, c.occupations) if n > 0.5]
    virtual = [(e, c.spin) for c in chans for e, n in zip(c.energies, c.occupations) if n < 0.5]
    assert (section["homo"]["energy_hartree"], section["homo"]["spin"]) == max(occupied)
    assert (section["lumo"]["energy_hartree"], section["lumo"]["spin"]) == min(virtual)
    assert section["gap_eV"] > 0


def test_wavefunction_payload() -> None:
    mol, out = water_outcome()
    wf = scf.wavefunction(mol, scf.channels(out.mf))
    assert set(wf) == {"mol", "spins", "mo_coeff", "mo_occ"}
    assert wf["spins"] == ["alpha"]
    assert np.asarray(wf["mo_coeff"][0]).shape == (mol.nao, mol.nao)
    from pyscf import gto

    assert gto.loads(wf["mol"]).natm == 3
