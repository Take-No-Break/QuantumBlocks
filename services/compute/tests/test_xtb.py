"""GFN2-xTB through tblite (ADR 0007, method ``gfn2-xtb``).

tblite has no Windows build, so the tests against the real library skip there
(``pytest.importorskip``); the Linux CI job runs them. The plumbing of xtb.py (optimization,
finite-difference frequencies, ledger, result sections) is also tested everywhere with a
stand-in ``tblite.interface.Calculator`` built on a Morse pair potential.
"""

from __future__ import annotations

import importlib
import importlib.machinery
import json
import sys
import types

import numpy as np
import pytest

from quantumblocks_compute import methods, runner

H2 = {"atoms": [{"symbol": "H", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0, 0.80]}]}


def xtb_request(molecule: dict, tasks: dict | None = None) -> dict:
    return {
        "kind": "molecule",
        "molecule": {**molecule, "charge": 0, "multiplicity": 1},
        "method": "gfn2-xtb",
        "tasks": tasks or {},
        "atom_multiplicities": {"H": 2, "O": 3},
    }


# --------------------------------------------------------------------------------------------
# Real tblite (Linux / WSL2)


def test_real_tblite_h2_full_job() -> None:
    pytest.importorskip("tblite.interface")
    result, wf = runner.run_job(xtb_request(H2, {"optimize": True, "frequencies": True, "ledger": True}), None)
    assert result["status"] == "ok", result["messages"]
    assert wf is None  # orbital grids are a PySCF feature
    assert result["method"]["tier"] == "B'"
    assert result["program"]["tblite"]
    assert result["geometry"]["converged"]
    r = np.linalg.norm(np.subtract(*[a["position"] for a in result["geometry"]["atoms"]]))
    assert 0.70 < r < 0.80
    assert result["frequencies"]["imaginary_count"] == 0
    assert abs(result["ledger"]["closure_error_kJ"]) <= 1e-6
    assert result["stability"]["bound"] is True
    json.dumps(result, allow_nan=False)


def test_real_tblite_water_optimization() -> None:
    pytest.importorskip("tblite.interface")
    water = {
        "atoms": [
            {"symbol": "O", "position": [0, 0, 0.12]},
            {"symbol": "H", "position": [0, 0.78, -0.48]},
            {"symbol": "H", "position": [0, -0.78, -0.48]},
        ]
    }
    result, _ = runner.run_job(xtb_request(water, {"optimize": True}), None)
    assert result["status"] == "ok", result["messages"]
    assert result["orbitals"]["gap_eV"] > 1


# --------------------------------------------------------------------------------------------
# Stand-in calculator (everywhere)

DE, A, RE = 0.17, 1.03, 1.40  # Morse parameters in Eh, 1/bohr, bohr


class FakeResult(dict):
    def get(self, key):  # tblite's Result.get raises for unknown keys
        return self[key]


class FakeCalculator:
    """Morse pair potential between all atoms; mimics tblite.interface.Calculator."""

    def __init__(self, method, numbers, positions, charge=None, uhf=None):
        assert method == "GFN2-xTB"
        self.numbers = np.asarray(numbers)
        self.positions = np.asarray(positions, dtype=float)
        self.uhf = uhf

    def set(self, key, value):
        assert key == "verbosity"

    def singlepoint(self):
        x = self.positions
        energy = -0.5 * len(x)  # free atoms at -0.5 Eh each
        grad = np.zeros_like(x)
        for i in range(len(x)):
            for j in range(i + 1, len(x)):
                d = x[i] - x[j]
                r = np.linalg.norm(d)
                e = np.exp(-A * (r - RE))
                energy += DE * (1 - e) ** 2 - DE
                g = 2 * DE * A * e * (1 - e) * d / r
                grad[i] += g
                grad[j] -= g
        n = len(x)
        return FakeResult(
            {
                "energy": energy,
                "gradient": grad,
                "orbital-energies": np.linspace(-0.6, 0.4, 2 * n),
                "orbital-occupations": np.array([2.0] * (n // 2) + [0.0] * (2 * n - n // 2)),
            }
        )


@pytest.fixture
def fake_tblite(monkeypatch):
    package = types.ModuleType("tblite")
    package.__version__ = "0.0-test"
    package.__path__ = []
    package.__spec__ = importlib.machinery.ModuleSpec("tblite", None, is_package=True)
    interface = types.ModuleType("tblite.interface")
    interface.Calculator = FakeCalculator
    interface.__spec__ = importlib.machinery.ModuleSpec("tblite.interface", None)
    package.interface = interface
    monkeypatch.setitem(sys.modules, "tblite", package)
    monkeypatch.setitem(sys.modules, "tblite.interface", interface)
    monkeypatch.delitem(sys.modules, "quantumblocks_compute.xtb", raising=False)
    yield
    sys.modules.pop("quantumblocks_compute.xtb", None)


def test_xtb_plumbing_full_job(fake_tblite) -> None:
    assert methods.is_available("gfn2-xtb")
    events: list[dict] = []
    req = xtb_request(H2, {"optimize": True, "frequencies": True, "ledger": True})
    result, wf = runner.run_job(req, events.append)
    assert result["status"] == "ok", result["messages"]
    assert wf is None
    assert result["program"]["tblite"] == "0.0-test"
    r = np.linalg.norm(np.subtract(*[a["position"] for a in result["geometry"]["atoms"]]))
    assert r == pytest.approx(RE * 0.52917721, abs=2e-3)
    # Morse harmonic wavenumber: omega = a sqrt(2 De / mu)
    from pyscf.data import elements, nist

    mu = elements.MASSES[1] / 2 * nist.AMU2AU
    omega_au = A * np.sqrt(2 * DE / mu)
    expected_cm1 = omega_au * nist.HARTREE2WAVENUMBER
    assert result["frequencies"]["wavenumbers_cm1"][0] == pytest.approx(expected_cm1, rel=5e-3)
    entries = {e["kind"]: e["value_kJ"] for e in result["ledger"]["entries"]}
    assert entries["electronic"] == pytest.approx(-DE * 2625.4996, rel=1e-4)
    assert abs(result["ledger"]["closure_error_kJ"]) <= 1e-6
    assert any("qualitative" in m for m in result["messages"])
    assert result["stability"]["bound"] is True
    assert {e["stage"] for e in events} >= {"scf", "optimize", "hessian", "atoms"}
    json.dumps(result, allow_nan=False)


def test_xtb_plumbing_reports_a_failed_single_point(fake_tblite, monkeypatch) -> None:
    def fail(self):
        raise RuntimeError("SCC did not converge")

    monkeypatch.setattr(FakeCalculator, "singlepoint", fail)
    result, _ = runner.run_job(xtb_request(H2), None)
    assert result["status"] == "scf-not-converged"
    assert "SCC did not converge" in result["messages"][0]


def test_xtb_module_needs_tblite() -> None:
    if methods.tblite_available():
        pytest.skip("tblite is installed here")
    sys.modules.pop("quantumblocks_compute.xtb", None)
    with pytest.raises(ImportError):
        importlib.import_module("quantumblocks_compute.xtb")


def test_xtb_open_shell_is_not_restricted(fake_tblite, monkeypatch) -> None:
    """uhf > 0: restricted is false, and spin-resolved occupations give alpha and beta channels."""
    original = FakeCalculator.singlepoint

    def spin_resolved(self):
        res = original(self)
        assert self.uhf == 2
        n = 6
        res["orbital-energies"] = np.linspace(-0.6, 0.4, n)
        res["orbital-occupations"] = np.array([[1, 1, 1, 1, 0, 0], [1, 1, 0, 0, 0, 0]], dtype=float)
        return res

    monkeypatch.setattr(FakeCalculator, "singlepoint", spin_resolved)
    req = xtb_request(H2)
    req["molecule"]["multiplicity"] = 3
    result, _ = runner.run_job(req, None)
    assert result["status"] == "ok", result["messages"]
    assert result["scf"]["restricted"] is False
    assert [c["spin"] for c in result["orbitals"]["channels"]] == ["alpha", "beta"]
    assert result["orbitals"]["homo"] == {"spin": "alpha", "index": 3, "energy_hartree": pytest.approx(0.0, abs=1e-12)}
    assert result["orbitals"]["lumo"]["spin"] == "beta" and result["orbitals"]["lumo"]["index"] == 2


def test_xtb_closed_shell_is_restricted(fake_tblite) -> None:
    result, _ = runner.run_job(xtb_request(H2), None)
    assert result["scf"]["restricted"] is True


def test_xtb_fermi_smeared_occupations_give_the_right_frontier_orbitals(fake_tblite, monkeypatch) -> None:
    """tblite smears occupations (electronic temperature): an orbital counts as occupied above
    half its capacity, so a LUMO with occupation 1e-4 is not taken for the HOMO."""
    original = FakeCalculator.singlepoint

    def smeared(self):
        res = original(self)
        res["orbital-energies"] = np.array([-0.6, -0.4, -0.1, 0.05, 0.3])
        res["orbital-occupations"] = np.array([2.0, 2.0, 1.9998, 2e-4, 1e-9])
        return res

    monkeypatch.setattr(FakeCalculator, "singlepoint", smeared)
    result, _ = runner.run_job(xtb_request(H2), None)
    orbitals = result["orbitals"]
    assert orbitals["homo"]["index"] == 2
    assert orbitals["lumo"]["index"] == 3
    assert orbitals["gap_eV"] == pytest.approx(0.15 * 27.211386, rel=1e-4)
    assert orbitals["channels"][0]["labels"][2:4] == ["HOMO", "LUMO"]
    assert orbitals["channels"][0]["occupations"][3] == pytest.approx(2e-4)  # reported as computed


def test_xtb_scc_failure_during_optimization_is_scf_not_converged(fake_tblite, monkeypatch) -> None:
    original = FakeCalculator.singlepoint
    calls = {"n": 0}

    def fails_later(self):
        calls["n"] += 1
        if calls["n"] > 2:  # the start single point and the first optimization step succeed
            raise RuntimeError("SCC did not converge")
        return original(self)

    monkeypatch.setattr(FakeCalculator, "singlepoint", fails_later)
    result, _ = runner.run_job(xtb_request(H2, {"optimize": True}), None)
    assert result["status"] == "scf-not-converged"
    assert any("SCC did not converge" in m for m in result["messages"])


def test_xtb_frequencies_at_a_non_stationary_input(fake_tblite) -> None:
    result, _ = runner.run_job(xtb_request(H2, {"frequencies": True}), None)
    assert result["frequencies"] is not None
    assert result["stability"]["minimum"] == "not-computed"
    assert any("not a stationary point" in m for m in result["messages"])
