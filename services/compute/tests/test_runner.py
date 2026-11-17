"""run_job: request handling, ComputeResult shape and statuses (ADR 0007, "ComputeResult")."""

from __future__ import annotations

import functools
import json
import pickle

import pytest

from quantumblocks_compute import methods, runner
from quantumblocks_compute.orbitals import orbital_grid

SVP = "b3lyp/def2-svp"
RESULT_KEYS = {
    "schema", "status", "messages", "method", "program", "input", "geometry", "scf", "orbitals",
    "frequencies", "ledger", "stability", "barrier", "timing_s",
}


def molecule(atoms, *, method=SVP, charge=0, multiplicity=1, tasks=None, mults=None, kind="molecule") -> dict:
    return {
        "kind": kind,
        "molecule": {
            "atoms": [{"symbol": s, "position": list(p)} for s, p in atoms],
            "charge": charge,
            "multiplicity": multiplicity,
        },
        "method": method,
        "tasks": tasks or {},
        "atom_multiplicities": mults or {},
        "time_limit_s": 600,
    }


H2 = [("H", (0, 0, 0)), ("H", (0, 0, 0.76))]  # bonded: 1.25 x radii = 0.775 Å


@functools.cache
def full_h2():
    events: list[dict] = []
    req = molecule(H2, tasks={"optimize": True, "frequencies": True, "ledger": True}, mults={"H": 2})
    result, wf = runner.run_job(req, events.append)
    return req, result, wf, events


def run(req: dict):
    return runner.run_job(req, None)


# --------------------------------------------------------------------------------------------
# Full molecule job


def test_result_shape_matches_the_adr() -> None:
    req, result, _, _ = full_h2()
    assert set(result) == RESULT_KEYS
    assert result["schema"] == "quantumblocks/compute-result/1"
    assert result["status"] == "ok", result["messages"]
    assert result["input"] == req
    assert result["method"] == methods.method_reference(SVP)
    assert set(result["program"]) >= {"quantumblocks_compute", "pyscf", "pyberny", "python"}
    assert result["program"]["pyscf"] == "2.15.0"
    assert result["program"]["pyberny"] == "0.7.0"
    json.dumps(result, allow_nan=False)  # strict JSON: no NaN or Infinity


def test_sections_of_a_full_job() -> None:
    _, result, _, _ = full_h2()
    geometry = result["geometry"]
    assert geometry["optimized"] and geometry["converged"]
    assert geometry["steps"] == len(geometry["trajectory_energies_hartree"]) > 0
    assert geometry["fragments_initial"] == geometry["fragments_final"] == 1
    assert [a["symbol"] for a in geometry["atoms"]] == ["H", "H"]
    scf = result["scf"]
    assert scf["converged"] and scf["restricted"] and scf["stable"] is True
    assert scf["s2"] == scf["s2_ideal"] == 0.0
    orb = result["orbitals"]
    assert orb["homo"]["index"] == 0 and orb["lumo"]["index"] == 1
    assert orb["gap_eV"] > 5
    freq = result["frequencies"]
    assert freq["imaginary_count"] == 0 and len(freq["wavenumbers_cm1"]) == 1
    ledger = result["ledger"]
    assert [e["kind"] for e in ledger["entries"]] == ["electronic", "zero-point", "thermal-298"]
    assert abs(ledger["closure_error_kJ"]) <= 1e-6
    stability = result["stability"]
    assert stability["bound"] is True
    assert stability["survives_optimization"] is True
    assert stability["minimum"] == "minimum"
    assert stability["warnings"] == []
    assert set(result["timing_s"]) >= {"scf", "optimize", "hessian", "atoms", "total"}


def test_progress_events() -> None:
    _, _, _, events = full_h2()
    stages = [e["stage"] for e in events]
    for stage in ("scf", "optimize", "hessian", "atoms", "orbitals"):
        assert stage in stages
    for e in events:
        assert set(e) == {"stage", "step", "energy_hartree", "message"}
        assert isinstance(e["step"], int) and isinstance(e["message"], str)
    atoms = [e for e in events if e["stage"] == "atoms"]
    assert atoms[0]["message"] == "Free H atom, multiplicity 2"


def test_wavefunction_is_picklable_and_feeds_the_orbital_grid() -> None:
    _, result, wf, _ = full_h2()
    assert set(wf) >= {"mol", "mo_coeff", "mo_occ"}
    wf = pickle.loads(pickle.dumps(wf))
    grid = orbital_grid(wf, result["orbitals"]["homo"]["index"], "alpha", 24)
    assert grid["integral"] == pytest.approx(1.0, abs=0.05)
    # The optimized geometry is the one used for the orbitals
    from pyscf import gto

    mol = gto.loads(wf["mol"])
    assert mol.atom_coords(unit="Angstrom")[1][2] - mol.atom_coords(unit="Angstrom")[0][2] == pytest.approx(
        result["geometry"]["atoms"][1]["position"][2] - result["geometry"]["atoms"][0]["position"][2], abs=1e-6
    )


def test_a_broken_progress_channel_does_not_stop_the_job() -> None:
    def broken(_event):
        raise BrokenPipeError("queue closed")

    result, wf = runner.run_job(molecule(H2), broken)
    assert result["status"] == "ok"
    assert wf is not None


def test_open_shell_charged_molecule() -> None:
    req = molecule([("O", (0, 0, 0)), ("H", (0, 0, 0.97))], charge=1, multiplicity=3,
                   tasks={"ledger": True}, mults={"O": 3, "H": 2})
    result, wf = run(req)
    assert result["status"] == "ok"
    assert result["scf"]["restricted"] is False
    assert result["scf"]["s2_ideal"] == pytest.approx(2.0)
    assert [c["spin"] for c in result["orbitals"]["channels"]] == ["alpha", "beta"]
    assert "charge +1" in result["ledger"]["entries"][0]["detail"]
    assert wf["spins"] == ["alpha", "beta"]


def test_frequencies_without_optimization_carry_a_message() -> None:
    result, _ = run(molecule(H2, tasks={"frequencies": True}))
    assert result["status"] == "ok"
    assert result["frequencies"] is not None
    assert any("not optimized" in m for m in result["messages"])
    assert result["geometry"]["optimized"] is False


def test_frequencies_at_a_non_stationary_input_do_not_classify_the_minimum() -> None:
    """H2 at 0.76 Å is off the B3LYP/def2-SVP minimum (max |g| ~ 1e-2 Eh/bohr): the
    frequencies are kept, but they cannot tell a minimum from a saddle point."""
    result, _ = run(molecule(H2, tasks={"frequencies": True}))
    assert result["frequencies"]["imaginary_count"] == 0
    stability = result["stability"]
    assert stability["minimum"] == "not-computed"
    assert stability["imaginary_count"] == 0
    assert any("not a stationary point" in m for m in result["messages"])
    assert any("non-stationary geometry" in w for w in stability["warnings"])


def test_frequencies_at_a_stationary_input_classify_the_minimum() -> None:
    """The optimized H2 geometry submitted again without optimization is stationary
    (max |g| < 3e-4 Eh/bohr at the input), so the frequencies may classify it."""
    _, optimized, _, _ = full_h2()
    atoms = [(a["symbol"], a["position"]) for a in optimized["geometry"]["atoms"]]
    result, _ = run(molecule(atoms, tasks={"frequencies": True}))
    assert result["status"] == "ok"
    assert any("not optimized but is stationary" in m for m in result["messages"])
    assert result["stability"]["minimum"] == "minimum"


def ozone(r: float = 1.272, angle_deg: float = 116.8):
    """O3 near its experimental geometry (r(OO) about 1.272 Å, angle about 116.8 degrees;
    approximate textbook values, used only to place the molecule, not as reference data)."""
    import math

    half = math.radians(angle_deg) / 2
    x, y = r * math.sin(half), -r * math.cos(half)
    return [("O", (0.0, 0.0, 0.0)), ("O", (x, y, 0.0)), ("O", (-x, y, 0.0))]


def test_ozone_external_instability_raises_the_multireference_flag() -> None:
    """RHF ozone is internally stable with a large gap (about 12 eV), but has a well-known
    RHF -> UHF (external, triplet) instability: the screen must flag it."""
    result, _ = run(molecule(ozone(), method="hf/def2-svp"))
    assert result["status"] == "ok"
    assert result["scf"]["restricted"] is True
    assert result["scf"]["stable"] is True
    assert result["scf"]["stable_external"] is False
    assert result["orbitals"]["gap_eV"] > 1.0  # the small-gap rule alone would not flag it
    warnings = result["stability"]["warnings"]
    assert any("External instability" in w for w in warnings)
    assert any("multireference" in w for w in warnings)


@pytest.mark.parametrize("method", ["hf/def2-svp", "b3lyp/def2-svp"])
def test_water_passes_the_external_stability_check(method: str) -> None:
    water = [("O", (0, 0, 0.1173)), ("H", (0, 0.7572, -0.4692)), ("H", (0, -0.7572, -0.4692))]
    result, _ = run(molecule(water, method=method))
    assert result["scf"]["stable"] is True
    assert result["scf"]["stable_external"] is True  # RKS -> UKS is supported for B3LYP
    assert not any("multireference" in w or "instability" in w for w in result["stability"]["warnings"])


def test_open_shell_molecule_has_no_external_check() -> None:
    result, _ = run(molecule([("O", (0, 0, 0)), ("H", (0, 0, 0.97))], multiplicity=2))
    assert result["scf"]["restricted"] is False
    assert result["scf"]["stable_external"] is None


def test_single_atom_molecule_skips_optimization_and_frequencies() -> None:
    result, _ = run(molecule([("Ne", (0, 0, 0))], tasks={"optimize": True, "frequencies": True}))
    assert result["status"] == "ok"
    assert any("single atom" in m for m in result["messages"])
    assert result["frequencies"] is None


def test_ledger_without_multiplicities_is_skipped_with_a_message() -> None:
    result, _ = run(molecule(H2, tasks={"ledger": True}))
    assert result["status"] == "ok"
    assert result["ledger"] is None
    assert any("atom_multiplicities lacks" in m for m in result["messages"])
    assert result["stability"]["bound"] is None


def test_hartree_fock_job() -> None:
    result, _ = run(molecule(H2, method="hf/def2-svp"))
    assert result["status"] == "ok"
    assert result["method"]["id"] == "hf/def2-svp"


# --------------------------------------------------------------------------------------------
# kind = "atom"


def test_atom_job_labels_orbitals_by_character() -> None:
    req = {
        "kind": "atom",
        "molecule": {"atoms": [{"symbol": "N", "position": [0, 0, 0]}], "charge": 0},
        "method": SVP,
        "atom_multiplicities": {"N": 4},
    }
    result, wf = run(req)
    assert result["status"] == "ok", result["messages"]
    assert set(result) == RESULT_KEYS
    assert result["scf"]["restricted"] is False
    assert result["scf"]["s2_ideal"] == pytest.approx(3.75)
    alpha = result["orbitals"]["channels"][0]
    occupied = [lab for lab, n in zip(alpha["labels"], alpha["occupations"]) if n > 0.5]
    assert sorted(occupied) == ["1s", "2p_x", "2p_y", "2p_z", "2s"]
    assert result["stability"]["minimum"] == "not-computed"
    assert result["stability"]["bound"] is None
    assert wf is not None and wf["spins"] == ["alpha", "beta"]
    json.dumps(result, allow_nan=False)


def test_atom_job_needs_a_multiplicity() -> None:
    req = {"kind": "atom", "molecule": {"atoms": [{"symbol": "N", "position": [0, 0, 0]}]}, "method": SVP}
    result, wf = run(req)
    assert result["status"] == "failed"
    assert "atom_multiplicities" in result["messages"][0]
    assert wf is None


def test_atom_job_carries_exactly_one_atom() -> None:
    req = molecule(H2, kind="atom", mults={"H": 2})
    result, _ = run(req)
    assert result["status"] == "failed"
    assert "exactly one atom" in result["messages"][0]


# --------------------------------------------------------------------------------------------
# Statuses: never raise


@pytest.mark.parametrize(
    ("request_", "fragment"),
    [
        ("not a dict", "JSON object"),
        ({"kind": "molecule"}, "molecule is missing"),
        ({"molecule": {"atoms": []}}, "non-empty list"),
        ({"molecule": {"atoms": [{"position": [0, 0, 0]}]}}, "needs a symbol"),
        ({"molecule": {"atoms": [{"symbol": "H", "position": [0, 0]}]}}, "three finite numbers"),
        ({"molecule": {"atoms": [{"symbol": "H", "position": [0, 0, float("nan")]}]}}, "three finite numbers"),
        ({"kind": "crystal", "molecule": {"atoms": [{"symbol": "H"}]}}, "kind must be"),
        ({"molecule": {"atoms": [{"symbol": "H"}]}, "method": "ccsd"}, "unknown method"),
        ({"molecule": {"atoms": [{"symbol": "H"}], "charge": "x"}}, "integers"),
    ],
)
def test_invalid_requests_are_reported_as_failed(request_, fragment) -> None:
    result, wf = run(request_)
    assert result["status"] == "failed"
    assert result["schema"] == "quantumblocks/compute-result/1"
    assert fragment in result["messages"][0]
    assert wf is None
    json.dumps(result, allow_nan=False)  # the echoed input is made strict JSON too


def test_impossible_multiplicity_is_failed() -> None:
    result, _ = run(molecule(H2, multiplicity=2))
    assert result["status"] == "failed"
    assert "impossible" in result["messages"][0]


@pytest.mark.parametrize("symbol", ["Ce", "Fr", "Xx"])
def test_unsupported_element(symbol: str) -> None:
    result, wf = run(molecule([(symbol, (0, 0, 0)), ("O", (0, 0, 1.8))]))
    assert result["status"] == "unsupported-element"
    assert symbol in result["messages"][0]
    assert result["method"]["id"] == SVP
    assert wf is None


def test_heavy_element_with_ecp_runs() -> None:
    result, _ = run(molecule([("H", (0, 0, 0)), ("I", (0, 0, 1.61))]))
    assert result["status"] == "ok"


@pytest.mark.skipif(methods.tblite_available(), reason="tblite is installed here")
def test_xtb_without_tblite_is_reported() -> None:
    result, _ = run(molecule(H2, method="gfn2-xtb"))
    assert result["status"] == "failed"
    assert "tblite" in result["messages"][0]


def test_unexpected_exception_becomes_failed(monkeypatch) -> None:
    def boom(*_args):
        raise MemoryError("out of memory in the integral code")

    monkeypatch.setattr(runner, "_run_molecule", boom)
    result, wf = run(molecule(H2))
    assert result["status"] == "failed"
    assert "MemoryError" in result["messages"][0]
    assert wf is None
    assert "total" in result["timing_s"]


def test_water_dimer_restart_removes_a_spurious_imaginary_mode() -> None:
    """A loosely converged hydrogen-bonded minimum must not be reported as a saddle point.

    Before the restart along the imaginary mode, this start ended with one imaginary mode
    near 69i cm^-1 and minimum == "saddle".
    """
    atoms = [
        {"symbol": "O", "position": [0.000, 0.000, 0.000]},
        {"symbol": "H", "position": [0.960, 0.000, 0.000]},
        {"symbol": "H", "position": [-0.240, 0.930, 0.000]},
        {"symbol": "O", "position": [2.900, 0.000, 0.000]},
        {"symbol": "H", "position": [3.240, 0.000, 0.900]},
        {"symbol": "H", "position": [3.240, 0.000, -0.900]},
    ]
    request = {
        "kind": "molecule",
        "molecule": {"atoms": atoms, "charge": 0, "multiplicity": 1},
        "method": "b3lyp/def2-svp",
        "tasks": {"optimize": True, "frequencies": True, "ledger": False},
    }
    result, _ = runner.run_job(request, lambda *a, **k: None)
    assert result["status"] == "ok"
    assert result["geometry"]["fragments_final"] == 2
    assert result["frequencies"]["imaginary_count"] == 0
    assert result["stability"]["minimum"] == "minimum"
