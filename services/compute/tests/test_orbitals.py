"""Orbital grids (ADR 0007, "Orbital grid") and Tier B atomic-orbital labels."""

from __future__ import annotations

import base64
import functools

import numpy as np
import pytest

from quantumblocks_compute import orbitals
from quantumblocks_compute.atoms import atomic_orbital_labels, run_atom
from quantumblocks_compute.chemistry import bohr_in_angstrom
from quantumblocks_compute.methods import get_method
from quantumblocks_compute.scf import build_mol, channels, run_scf, wavefunction

SVP = get_method("b3lyp/def2-svp")
BOHR = bohr_in_angstrom()


@functools.cache
def h2_along_x():
    mol = build_mol(["H", "H"], [[-0.38, 0, 0], [0.38, 0, 0]], SVP)
    out = run_scf(mol, SVP)
    return wavefunction(mol, channels(out.mf))


def test_grid_box_is_a_cube_with_a_4_bohr_margin() -> None:
    coords = np.array([[0.0, 0.0, 0.0], [2.0, 0.0, 0.0]])
    origin, spacing = orbitals.grid_box(coords, 11)
    assert origin.tolist() == pytest.approx([-4.0, -5.0, -5.0])
    assert spacing == pytest.approx(10.0 / 10)


def test_single_atom_box_has_an_8_bohr_margin() -> None:
    assert orbitals.margin_for(1) == orbitals.ATOM_MARGIN_BOHR == 8.0
    assert orbitals.margin_for(2) == orbitals.MARGIN_BOHR == 4.0
    origin, spacing = orbitals.grid_box(np.zeros((1, 3)), 17)
    assert origin.tolist() == pytest.approx([-8.0, -8.0, -8.0])
    assert spacing == pytest.approx(1.0)


def test_iron_4s_is_inside_the_atom_box() -> None:
    """Fe 4s is diffuse: with a 4-bohr margin only about 92 % of |psi|^2 was inside the box at
    size 64; the 8-bohr atom margin must capture at least 98 %."""
    from quantumblocks_compute.runner import run_job

    request = {
        "kind": "atom",
        "molecule": {"atoms": [{"symbol": "Fe", "position": [0, 0, 0]}], "charge": 0, "multiplicity": 5},
        "method": "b3lyp/def2-svp",
        "atom_multiplicities": {"Fe": 5},
    }
    result, wf = run_job(request, None)
    assert result["status"] == "ok", result["messages"]
    alpha = result["orbitals"]["channels"][0]
    index = alpha["labels"].index("4s")
    assert alpha["occupations"][index] == 1.0
    integral = orbitals.orbital_grid(wf, index, "alpha", 64)["integral"]
    assert 0.98 <= integral <= 1.02


def test_grid_points_run_x_fastest() -> None:
    pts = orbitals.grid_points(np.zeros(3), 1.0, 3)
    assert pts[:4].tolist() == [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0]]
    assert pts[9].tolist() == [0, 0, 1]
    assert pts.shape == (27, 3)


def test_bonding_orbital_grid() -> None:
    wf = h2_along_x()
    g = orbitals.orbital_grid(wf, 0, "alpha", 48)
    assert set(g) == {"origin", "spacing", "size", "values", "integral"}
    assert g["size"] == 48
    # Å: the box spans the nuclei plus 4 bohr on each side of the longest extent
    edge = 0.76 + 2 * 4 * BOHR
    assert g["spacing"] * 47 == pytest.approx(edge, rel=1e-6)
    assert g["origin"][0] == pytest.approx(-0.38 - 4 * BOHR, abs=1e-6)
    assert len(base64.b64decode(g["values"])) == 48**3 * 4
    assert g["integral"] == pytest.approx(1.0, abs=0.02)
    v = orbitals.decode_values(g["values"], 48)
    assert np.allclose(v, v[:, :, ::-1], atol=1e-5)  # sigma_g: symmetric in x


def test_x_is_the_fastest_index() -> None:
    wf = h2_along_x()
    v = orbitals.decode_values(orbitals.orbital_grid(wf, 1, "alpha", 24)["values"], 24)
    # sigma_u is antisymmetric under x -> -x and symmetric in y and z: with [z, y, x] indexing
    assert np.allclose(v, -v[:, :, ::-1], atol=1e-5)
    assert np.allclose(v, v[:, ::-1, :], atol=1e-5)
    assert np.abs(v).max() > 1e-2


def test_values_are_float32_little_endian() -> None:
    wf = h2_along_x()
    g = orbitals.orbital_grid(wf, 0, "alpha", 8)
    raw = np.frombuffer(base64.b64decode(g["values"]), dtype="<f4")
    assert raw.size == 512 and raw.dtype == np.dtype("<f4")


def test_chunked_evaluation_matches_a_single_block(monkeypatch) -> None:
    wf = h2_along_x()
    whole = orbitals.orbital_grid(wf, 0, "alpha", 20)
    monkeypatch.setattr(orbitals, "CHUNK_POINTS", 777)
    chunked = orbitals.orbital_grid(wf, 0, "alpha", 20)
    assert chunked["values"] == whole["values"]


@pytest.mark.parametrize(
    ("index", "spin", "size", "match"),
    [(99, "alpha", 20, "orbital index"), (-1, "alpha", 20, "orbital index"), (0, "beta", 20, "spin"),
     (0, "alpha", 73, "size"), (0, "alpha", 1, "size")],
)
def test_invalid_requests_raise_value_error(index, spin, size, match) -> None:
    with pytest.raises(ValueError, match=match):
        orbitals.orbital_grid(h2_along_x(), index, spin, size)


def test_open_shell_beta_channel_and_ecp_molecule() -> None:
    mol = build_mol(["I"], [[0, 0, 0]], SVP, spin=1)
    out = run_scf(mol, SVP)
    wf = wavefunction(mol, channels(out.mf))
    assert wf["spins"] == ["alpha", "beta"]
    g = orbitals.orbital_grid(wf, 0, "beta", 40)  # 4s, the lowest valence orbital outside the ECP
    assert g["integral"] == pytest.approx(1.0, abs=0.05)


# --------------------------------------------------------------------------------------------
# Atomic-orbital labels


def labels_of(symbol: str, multiplicity: int) -> list[list[str]]:
    atom = run_atom(symbol, multiplicity, SVP)
    assert atom.scf.converged
    return [
        (atomic_orbital_labels(atom.mol, c.coefficients, c.energies), c.occupations)
        for c in channels(atom.scf.mf)
    ]


def occupied(labels, occ) -> list[str]:
    return [lab for lab, n in zip(labels, occ) if n > 0.5]


def test_oxygen_labels() -> None:
    (alpha, occ_a), (beta, occ_b) = labels_of("O", 3)
    assert sorted(occupied(alpha, occ_a)) == ["1s", "2p_x", "2p_y", "2p_z", "2s"]
    beta_occ = occupied(beta, occ_b)
    assert len(beta_occ) == 3
    assert beta_occ[:2] == ["1s", "2s"]  # in orbital order
    assert beta_occ[2].startswith("2p_")
    assert len(set(alpha)) == len(alpha)  # every orbital has its own label


def test_iron_labels_include_3d_and_4s() -> None:
    (alpha, occ_a), _ = labels_of("Fe", 5)
    occ = occupied(alpha, occ_a)
    assert {"3d_xy", "3d_yz", "3d_xz", "3d_z^2", "3d_x2-y2", "4s"} <= set(occ)
    assert len(occ) == 15


def test_iodine_labels_start_after_the_ecp_core() -> None:
    (alpha, occ_a), _ = labels_of("I", 2)
    occ = occupied(alpha, occ_a)
    assert "4s" in occ and "5s" in occ and "5p_x" in occ
    assert not any(lab.startswith(("1", "2", "3")) for lab in occ)
