"""Geometry optimization (ADR 0007, "Geometry optimization")."""

from __future__ import annotations

import numpy as np
import pytest

from quantumblocks_compute import optimize
from quantumblocks_compute.chemistry import bohr_in_angstrom, distance
from quantumblocks_compute.methods import get_method
from quantumblocks_compute.scf import build_mol, run_scf

SVP = get_method("b3lyp/def2-svp")
BOHR = bohr_in_angstrom()


def pair_potential(dv_dr, v):
    """Energy/gradient function for a diatomic with potential v(r) (r in bohr)."""

    def energy_gradient(positions_angstrom):
        x = np.asarray(positions_angstrom, dtype=float) / BOHR
        d = x[0] - x[1]
        r = float(np.linalg.norm(d))
        g0 = dv_dr(r) * d / r
        return v(r), np.array([g0, -g0])

    return energy_gradient


def morse(de=0.17, a=1.03, re=1.40):
    v = lambda r: de * (1 - np.exp(-a * (r - re))) ** 2  # noqa: E731
    dv = lambda r: 2 * de * a * np.exp(-a * (r - re)) * (1 - np.exp(-a * (r - re)))  # noqa: E731
    return pair_potential(dv, v)


def repulsive(amplitude=0.5, width=0.3):
    v = lambda r: amplitude * np.exp(-r / width)  # noqa: E731
    dv = lambda r: -amplitude / width * np.exp(-r / width)  # noqa: E731
    return pair_potential(dv, v)


def test_constants_follow_the_adr() -> None:
    assert optimize.MAX_STEPS == 100
    assert optimize.DISSOCIATION_STEPS == 3
    assert optimize.DISSOCIATION_GRADIENT_MAX == 5e-3


def test_dissociation_tracker_needs_three_split_steps_and_a_small_gradient() -> None:
    tracker = optimize.DissociationTracker(["H", "H"])
    apart = [[0, 0, 0], [0, 0, 3.0]]
    bonded = [[0, 0, 0], [0, 0, 0.74]]
    small, large = np.full((2, 3), 1e-3), np.full((2, 3), 1e-2)
    assert not tracker.update(apart, small)
    assert not tracker.update(apart, small)
    assert not tracker.update(apart, large)  # three split steps, but the gradient is too large
    assert tracker.update(apart, small)
    tracker = optimize.DissociationTracker(["H", "H"])
    assert not tracker.update(apart, small)
    assert not tracker.update(bonded, small)  # the streak is broken
    assert not tracker.update(apart, small)
    assert not tracker.update(apart, small)
    assert tracker.update(apart, small)
    assert tracker.history == [2, 1, 2, 2, 2]


def test_dissociation_compares_with_the_fragment_count_at_the_start() -> None:
    """A complex that starts as two fragments (water dimer, van der Waals pair) is not
    dissociated while it stays two fragments; it is when it splits further."""
    symbols = ["H", "H", "H", "H"]
    two_pairs = [[0, 0, 0], [0, 0, 0.74], [3, 0, 0], [3, 0, 0.74]]
    three = [[0, 0, 0], [0, 0, 0.74], [3, 0, 0], [6, 0, 0.74]]
    small = np.full((4, 3), 1e-4)
    tracker = optimize.DissociationTracker(symbols, two_pairs)
    assert tracker.initial == 2
    assert not any(tracker.update(two_pairs, small) for _ in range(5))
    assert not tracker.update(three, small)
    assert not tracker.update(three, small)
    assert tracker.update(three, small)


def test_generic_optimizer_keeps_a_complex_that_starts_apart() -> None:
    """Two Morse-bound H2 copies 3 Å apart, no force between them: the optimizer converges and
    reports two fragments before and after, not a dissociation."""
    single = morse()

    def two_molecules(positions_angstrom):
        x = np.asarray(positions_angstrom, dtype=float)
        e1, g1 = single(x[:2])
        e2, g2 = single(x[2:])
        return e1 + e2, np.vstack([g1, g2])

    start = [[0, 0, 0], [0, 0, 0.76], [3, 0, 0], [3, 0, 0.76]]
    out = optimize.optimize_generic(["H"] * 4, start, two_molecules)
    assert out.converged and out.stop_reason is None
    assert out.fragments_initial == out.fragments_final == 2


def test_generic_optimizer_reports_an_scf_failure() -> None:
    def failing(_positions):
        raise optimize.ScfFailure("SCC did not converge")

    out = optimize.optimize_generic(["H", "H"], [[0, 0, 0], [0, 0, 0.8]], failing)
    assert out.stop_reason == "scf-not-converged"
    assert "SCC did not converge" in out.messages[0]


def test_generic_optimizer_finds_the_morse_minimum() -> None:
    events: list[dict] = []
    out = optimize.optimize_generic(["H", "H"], [[0, 0, 0], [0, 0, 0.9]], morse(), progress=events.append)
    assert out.converged and out.stop_reason is None
    assert distance(out.positions_angstrom, 0, 1) == pytest.approx(1.40 * BOHR, abs=2e-3)
    assert out.steps == len(out.energies) == len(events) == len(out.fragment_history)
    assert [e["step"] for e in events] == list(range(1, out.steps + 1))
    assert all(e["stage"] == "optimize" for e in events)
    assert out.energies[-1] < out.energies[0]


def test_generic_optimizer_stops_on_dissociation() -> None:
    out = optimize.optimize_generic(["H", "H"], [[0, 0, 0], [0, 0, 0.7]], repulsive())
    assert out.stop_reason == "dissociated"
    assert not out.converged
    assert out.fragment_history[0] == 1
    assert out.fragment_history[-3:] == [2, 2, 2]
    assert (out.fragments_initial, out.fragments_final) == (1, 2)
    assert out.steps < optimize.MAX_STEPS
    assert "fell apart" in out.messages[0]


def test_generic_optimizer_reports_the_step_limit() -> None:
    out = optimize.optimize_generic(["H", "H"], [[0, 0, 0], [0, 0, 1.5]], morse(), maxsteps=2)
    assert out.stop_reason == "max-steps"
    assert out.steps == 2
    assert "did not converge in 2 steps" in out.messages[0]


def test_generic_optimizer_reports_a_failing_energy_function() -> None:
    def broken(_positions):
        raise RuntimeError("energy source crashed")

    out = optimize.optimize_generic(["H", "H"], [[0, 0, 0], [0, 0, 0.8]], broken)
    assert out.stop_reason == "error"
    assert "energy source crashed" in out.messages[0]


def h2_scf(r: float):
    mol = build_mol(["H", "H"], [[0, 0, 0], [0, 0, r]], SVP)
    out = run_scf(mol, SVP)
    assert out.converged
    return out.mf


def test_pyscf_optimizer_with_progress() -> None:
    events: list[dict] = []
    out = optimize.optimize_pyscf(h2_scf(0.80), ["H", "H"], progress=events.append)
    assert out.converged and out.stop_reason is None
    assert distance(out.positions_angstrom, 0, 1) == pytest.approx(0.7606, abs=2e-3)  # B3LYP/def2-SVP
    assert len(events) == out.steps == len(out.energies)
    assert all(np.isfinite(e["energy_hartree"]) for e in events)


def test_pyscf_optimizer_step_limit() -> None:
    out = optimize.optimize_pyscf(h2_scf(0.95), ["H", "H"], maxsteps=1)
    assert out.stop_reason == "max-steps"
    assert out.steps == 1


def test_pyscf_optimizer_stops_when_the_scf_fails() -> None:
    mf = h2_scf(0.95)
    mf.max_cycle = 1  # the gradient scanner inherits it: the next geometry cannot converge
    out = optimize.optimize_pyscf(mf, ["H", "H"])
    assert out.stop_reason == "scf-not-converged"
    assert "SCF did not converge" in out.messages[0]
