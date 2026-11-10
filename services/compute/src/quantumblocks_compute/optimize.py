"""Geometry optimization with pyberny (ADR 0007, "Geometry optimization").

- PySCF methods use ``pyscf.geomopt.berny_solver.kernel`` with a callback that records every step.
- Other energy/gradient sources (GFN2-xTB) use the ``berny.Berny`` generator directly.
- The fragments are found from covalent-radius connectivity (1.25 x the sum of the radii, see
  chemistry.py) at the start geometry and after each step. If the structure is in MORE
  fragments than at the start for 3 consecutive steps while max |g| < 5e-3 Eh/bohr, the
  optimization stops and is reported as dissociated. Comparing with the start count (not with
  one fragment) keeps complexes that start as several fragments (a hydrogen-bonded water dimer,
  van der Waals complexes) from being stopped as "dissociated" while they stay together.
- The step limit is 100.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

import numpy as np

from .chemistry import fragment_count

MAX_STEPS = 100
DISSOCIATION_STEPS = 3
DISSOCIATION_GRADIENT_MAX = 5e-3  # Eh/bohr

Progress = Callable[[dict], None]


class DissociationTracker:
    """Applies the ADR 0007 early-stop rule step by step.

    ``initial_positions`` (Å) gives the start geometry; its fragment count is the reference.
    Without it the reference is 1 (the structure is meant to be one molecule).
    """

    def __init__(self, symbols: Sequence[str], initial_positions=None):
        self.symbols = list(symbols)
        self.initial = 1 if initial_positions is None else fragment_count(self.symbols, initial_positions)
        self.history: list[int] = []

    def update(self, positions_angstrom, gradients) -> bool:
        """Record one step; True when the structure counts as dissociated."""
        self.history.append(fragment_count(self.symbols, positions_angstrom))
        gmax = float(np.abs(np.asarray(gradients)).max()) if np.size(gradients) else 0.0
        recent = self.history[-DISSOCIATION_STEPS:]
        return (
            len(recent) == DISSOCIATION_STEPS
            and all(n > self.initial for n in recent)
            and gmax < DISSOCIATION_GRADIENT_MAX
        )


@dataclass
class OptOutcome:
    symbols: list[str]
    positions_angstrom: np.ndarray
    converged: bool
    steps: int
    energies: list[float] = field(default_factory=list)
    fragment_history: list[int] = field(default_factory=list)
    fragments_initial: int = 1
    fragments_final: int = 1
    #: None (converged), "dissociated", "max-steps", "scf-not-converged" or "error"
    stop_reason: str | None = None
    messages: list[str] = field(default_factory=list)


class ScfFailure(RuntimeError):
    """Raised by an energy/gradient function when its SCF (or SCC) did not converge.

    ``optimize_generic`` reports it as ``scf-not-converged`` instead of a generic error.
    """


class _Stop(Exception):
    def __init__(self, reason: str, message: str):
        super().__init__(message)
        self.reason = reason
        self.message = message


def _event(step: int, energy: float, gmax: float, nfrag: int) -> dict:
    return {
        "stage": "optimize",
        "step": step,
        "energy_hartree": float(energy),
        "message": f"max |gradient| {gmax:.2e} Eh/bohr, {nfrag} fragment(s)",
    }


def _dissociation_message(tracker: DissociationTracker, step: int) -> str:
    return (
        f"The structure fell apart: {tracker.history[-1]} fragments against {tracker.initial} at the "
        f"start (stopped at step {step})."
    )


def _finish(outcome: OptOutcome, maxsteps: int, tracker: DissociationTracker) -> OptOutcome:
    outcome.fragment_history = list(tracker.history)
    outcome.fragments_initial = tracker.initial
    outcome.fragments_final = fragment_count(outcome.symbols, outcome.positions_angstrom)
    if outcome.stop_reason is None and not outcome.converged:
        outcome.stop_reason = "max-steps"
        outcome.messages.append(f"Geometry optimization did not converge in {maxsteps} steps.")
    return outcome


#: Tighter pyberny criteria (atomic units) used when frequencies follow. The defaults (gradientmax
#: 0.45e-3) can stop early on flat surfaces such as hydrogen-bonded complexes, which then shows up
#: as a spurious imaginary mode of a few tens of cm^-1.
TIGHT_CRITERIA = {"gradientmax": 1.5e-4, "gradientrms": 1.0e-4, "stepmax": 6.0e-4, "steprms": 4.0e-4}


def optimize_pyscf(
    mf,
    symbols: Sequence[str],
    *,
    progress: Progress | None = None,
    maxsteps: int = MAX_STEPS,
    tight: bool = False,
) -> OptOutcome:
    """Optimize the geometry of ``mf.mol`` with pyberny through PySCF's interface.

    ``tight`` applies TIGHT_CRITERIA (used before a frequency calculation).
    """
    from pyscf.geomopt.berny_solver import kernel as berny_kernel

    last = {"positions": mf.mol.atom_coords(unit="Angstrom")}
    tracker = DissociationTracker(symbols, last["positions"])
    energies: list[float] = []

    def callback(env: dict) -> None:
        mol = env["mol"]
        pos = mol.atom_coords(unit="Angstrom")
        last["positions"] = pos
        energy = float(env["energy"])
        grad = np.asarray(env["gradients"])
        energies.append(energy)
        if not env["g_scanner"].converged:
            raise _Stop("scf-not-converged", f"SCF did not converge at optimization step {len(energies)}.")
        dissociated = tracker.update(pos, grad)
        if progress is not None:
            progress(_event(len(energies), energy, float(np.abs(grad).max()), tracker.history[-1]))
        if dissociated:
            raise _Stop("dissociated", _dissociation_message(tracker, len(energies)))

    outcome = OptOutcome(list(symbols), last["positions"], converged=False, steps=0)
    try:
        converged, mol_eq = berny_kernel(
            mf,
            callback=callback,
            maxsteps=maxsteps,
            assert_convergence=False,
            symmetry="nowarn",
            **(TIGHT_CRITERIA if tight else {}),
        )
        outcome.converged = bool(converged)
        outcome.positions_angstrom = mol_eq.atom_coords(unit="Angstrom")
    except _Stop as stop:
        outcome.stop_reason = stop.reason
        outcome.messages.append(stop.message)
        outcome.positions_angstrom = last["positions"]
    except Exception as exc:  # pyberny or gradient failure: keep the last geometry, report it
        outcome.stop_reason = "error"
        outcome.messages.append(f"Geometry optimization failed: {type(exc).__name__}: {exc}")
        outcome.positions_angstrom = last["positions"]
    outcome.steps = len(energies)
    outcome.energies = energies
    return _finish(outcome, maxsteps, tracker)


EnergyGradient = Callable[[np.ndarray], tuple[float, np.ndarray]]


def optimize_generic(
    symbols: Sequence[str],
    positions_angstrom,
    energy_gradient: EnergyGradient,
    *,
    progress: Progress | None = None,
    maxsteps: int = MAX_STEPS,
) -> OptOutcome:
    """Optimize with the ``berny.Berny`` generator for any energy/gradient function.

    ``energy_gradient`` takes positions in Å and returns (energy in Eh, gradient in Eh/bohr).
    """
    from berny import Berny, Geometry

    pos0 = np.asarray(positions_angstrom, dtype=float).reshape(-1, 3)
    tracker = DissociationTracker(symbols, pos0)
    energies: list[float] = []
    outcome = OptOutcome(list(symbols), pos0, converged=False, steps=0)
    try:
        optimizer = Berny(Geometry(list(symbols), pos0.tolist()), maxsteps=maxsteps, symmetry="nowarn")
        for geom in optimizer:
            pos = np.asarray(geom.coords, dtype=float)
            outcome.positions_angstrom = pos
            energy, grad = energy_gradient(pos)
            grad = np.asarray(grad, dtype=float)
            energies.append(float(energy))
            dissociated = tracker.update(pos, grad)
            if progress is not None:
                progress(_event(len(energies), energy, float(np.abs(grad).max()), tracker.history[-1]))
            if dissociated:
                raise _Stop("dissociated", _dissociation_message(tracker, len(energies)))
            optimizer.send((float(energy), grad))
        outcome.converged = bool(optimizer.converged)
    except _Stop as stop:
        outcome.stop_reason = stop.reason
        outcome.messages.append(stop.message)
    except ScfFailure as exc:
        outcome.stop_reason = "scf-not-converged"
        outcome.messages.append(f"SCF did not converge at optimization step {len(energies) + 1}: {exc}")
    except Exception as exc:
        outcome.stop_reason = "error"
        outcome.messages.append(f"Geometry optimization failed: {type(exc).__name__}: {exc}")
    outcome.steps = len(energies)
    outcome.energies = energies
    return _finish(outcome, maxsteps, tracker)
