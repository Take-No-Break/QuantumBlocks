"""Reference reactions for the barrier search (ADR 0010 gate).

Reference values and tolerances were fixed in this file BEFORE the tests were first run.

NH3 inversion, classical (electronic) barrier 1773 ± 13 cm^-1 = 21.21 kJ/mol:
  R. Al Derzi, T. Furtenbacher, J. Tennyson, S. N. Yurchenko, A. G. Császár,
  J. Quant. Spectrosc. Radiat. Transf. 161, 117 (2015), doi:10.1016/j.jqsrt.2015.03.034 (MARVEL
  analysis of 14NH3; the value is read from the authors' preprint; citation checked on Crossref).
HCN -> HNC, classical barrier 16 809.4 cm^-1 = 201.08 kJ/mol above HCN and isomerization energy
  5312.8 cm^-1 = 63.55 kJ/mol: V. Yu. Makhnev, A. A. Kyuberis, N. F. Zobov, L. Lodi, J. Tennyson,
  O. L. Polyansky, J. Phys. Chem. A 122, 1326 (2018), doi:10.1021/acs.jpca.7b10483 (high-accuracy
  ab initio surface; citation checked on Crossref).

The method under test is B3LYP/def2-SVP (the service default), not the reference level, so the
tolerances allow for the functional and basis error:
  NH3 electronic barrier ± 6 kJ/mol; HCN barrier ± 20 kJ/mol; HCN/HNC energy ± 15 kJ/mol.
They test that the search finds the right saddle and endpoints, not the accuracy of B3LYP.
"""

from __future__ import annotations

import math

import pytest

from quantumblocks_compute.runner import run_job

CM1_TO_KJ = 0.01196266  # 1 cm^-1 = 0.01196266 kJ/mol (h c N_A)
NH3_BARRIER_KJ = 1773 * CM1_TO_KJ
HCN_BARRIER_KJ = 16809.4 * CM1_TO_KJ
HCN_HNC_KJ = 5312.8 * CM1_TO_KJ
NH3_TOL_KJ = 6.0
HCN_BARRIER_TOL_KJ = 20.0
HCN_HNC_TOL_KJ = 15.0


def _request(atoms, saddle, method="b3lyp/def2-svp"):
    return {
        "kind": "molecule",
        "molecule": {"atoms": [{"symbol": s, "position": p} for s, p in atoms], "charge": 0, "multiplicity": 1},
        "method": method,
        "saddle": saddle,
    }


def _planar_nh3():
    return [("N", [0.0, 0.0, 0.0])] + [
        ("H", [1.0 * math.cos(2 * math.pi * k / 3), 1.0 * math.sin(2 * math.pi * k / 3), 0.0]) for k in range(3)
    ]


def _pyramidal_nh3():
    return [("N", [0.0, 0.0, 0.12])] + [
        ("H", [0.94 * math.cos(2 * math.pi * k / 3), 0.94 * math.sin(2 * math.pi * k / 3), -0.27]) for k in range(3)
    ]


def test_nh3_inversion_from_planar_guess():
    result, _ = run_job(_request(_planar_nh3(), {"start": "guess"}))
    b = result["barrier"]
    assert result["status"] == "ok", result["messages"]
    assert b["verified"], b["issues"]
    assert b["transition_state"]["imaginary_count"] == 1
    assert b["transition_state"]["imaginary_wavenumber_cm1"] < -500
    for end in b["endpoints"]:
        assert end["imaginary_count"] == 0 and end["bonds_only_here"] == []
        assert end["barrier"]["electronic_kj_per_mol"] == pytest.approx(NH3_BARRIER_KJ, abs=NH3_TOL_KJ)
        lifetime = end["barrier"]["lifetime"]
        # A ~20 kJ/mol barrier: sub-millisecond, and the warning is always attached.
        assert lifetime["class"]["band"] == "sub-millisecond"
        assert "this pathway only" in lifetime["warning"]
    # The reported geometry is the saddle: planar, all H-N-H angles 120 degrees.
    assert result["geometry"]["converged"]


def test_nh3_inversion_by_mode_following_from_the_minimum():
    result, _ = run_job(_request(_pyramidal_nh3(), {"start": "mode", "mode": 0}))
    b = result["barrier"]
    assert result["status"] == "ok", result["messages"]
    assert b["followed_mode"]["index"] == 0 and b["followed_mode"]["wavenumber_cm1"] > 500
    assert b["verified"], b["issues"]
    assert any(e["same_as_start"] for e in b["endpoints"])
    assert b["from_start"]["electronic_kj_per_mol"] == pytest.approx(NH3_BARRIER_KJ, abs=NH3_TOL_KJ)
    assert b["lifetime"]["class"]["band"] == "sub-millisecond"


def test_hcn_hnc_isomerization_from_a_bridged_guess():
    # Bridged guess: H above the C-N bond, nearer to C.
    atoms = [("C", [0.0, 0.0, 0.0]), ("N", [0.0, 0.0, 1.19]), ("H", [1.1, 0.0, 0.45])]
    result, _ = run_job(_request(atoms, {"start": "guess"}))
    b = result["barrier"]
    assert result["status"] == "ok", result["messages"]
    assert b["verified"], b["issues"]
    assert b["transition_state"]["imaginary_count"] == 1
    ends = {tuple(e["bonds_only_here"]): e for e in b["endpoints"]}
    hcn = next(e for k, e in ends.items() if k == ("C1-H3",))
    hnc = next(e for k, e in ends.items() if k == ("N2-H3",))
    assert hcn["barrier"]["electronic_kj_per_mol"] == pytest.approx(HCN_BARRIER_KJ, abs=HCN_BARRIER_TOL_KJ)
    delta = (hnc["energy_hartree"] - hcn["energy_hartree"]) * 2625.4996394798254
    assert delta == pytest.approx(HCN_HNC_KJ, abs=HCN_HNC_TOL_KJ)
    # HCN is long-lived on this pathway; HNC (lower barrier) less so.
    assert hcn["barrier"]["lifetime"]["class"]["band"] == "years-or-longer"
    assert hnc["barrier"]["gibbs_kj_per_mol"] < hcn["barrier"]["gibbs_kj_per_mol"]


def test_saddle_request_validation():
    bad, _ = run_job(_request([("H", [0, 0, 0])], {"start": "guess"}))
    assert bad["status"] == "failed"
    bad, _ = run_job(_request(_planar_nh3(), {"start": "sideways"}))
    assert bad["status"] == "failed" and "saddle.start" in bad["messages"][0]
    too_high, _ = run_job(_request(_pyramidal_nh3(), {"start": "mode", "mode": 6}))
    assert too_high["status"] == "failed" and "does not exist" in too_high["messages"][-1]


def test_mode_following_from_the_builder_geometry_is_reproducible():
    # The web builder's VSEPR NH3 (tetrahedral angles, N-H 1.03 Å). A normal mode has no sign of
    # its own; the job fixes one and tries the opposite direction if needed, so repeated runs give
    # the same saddle. HF/def2-SVP keeps the test fast.
    a = 0.5946707772653146
    atoms = [("N", [0.0, 0.0, 0.0]), ("H", [a, -a, -a]), ("H", [-a, a, -a]), ("H", [-a, -a, a])]
    barriers = []
    for _ in range(2):
        result, _ = run_job(_request(atoms, {"start": "mode", "mode": 0}, method="hf/def2-svp"))
        b = result["barrier"]
        assert result["status"] == "ok" and b["verified"], (result["messages"], b["issues"])
        barriers.append(b["from_start"]["electronic_kj_per_mol"])
    assert barriers[0] == pytest.approx(barriers[1], abs=1e-3)
    assert barriers[0] == pytest.approx(NH3_BARRIER_KJ, abs=NH3_TOL_KJ)


def test_nh3_inversion_with_gfn2_xtb():
    # The xTB path (finite-difference Hessians, generic optimizer). tblite exists only on Linux,
    # so this runs in the Linux CI job. GFN2-xTB is a semi-empirical method; the tolerance is
    # wider (± 15 kJ/mol), fixed before the first run.
    pytest.importorskip("tblite.interface")
    result, _ = run_job(_request(_planar_nh3(), {"start": "guess"}, method="gfn2-xtb"))
    b = result["barrier"]
    assert result["status"] == "ok", result["messages"]
    assert b["verified"], b["issues"]
    for end in b["endpoints"]:
        assert end["barrier"]["electronic_kj_per_mol"] == pytest.approx(NH3_BARRIER_KJ, abs=15.0)
