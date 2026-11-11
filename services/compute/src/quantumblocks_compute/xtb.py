"""GFN2-xTB through tblite (ADR 0007, method ``gfn2-xtb``, tier B').

This module imports tblite at import time, so it is only importable where tblite is installed
(Linux or WSL2; tblite has no Windows build). ``runner.run_job`` imports it lazily.

- Energies and gradients: ``tblite.interface.Calculator("GFN2-xTB", ...)``, positions in bohr,
  ``uhf`` = multiplicity - 1 unpaired electrons.
- Geometry optimization: the ``berny.Berny`` generator (optimize.optimize_generic) with the
  same dissociation rule as the PySCF path.
- Frequencies: central finite differences of the tblite gradients, then the same harmonic
  analysis and thermochemistry as the PySCF path.
- SCC failures (tblite raises) give the status ``scf-not-converged``, also during the
  optimization.
- Orbitals: tblite uses Fermi smearing, so occupations are fractional. An orbital counts as
  occupied (HOMO / LUMO, labels) when its occupation exceeds half its capacity: 1.0 for a
  restricted channel (capacity 2), 0.5 for a spin channel (capacity 1). ``restricted`` is
  false whenever uhf > 0; spin-resolved occupations then give an alpha and a beta channel
  (tblite uses one set of orbital energies for both unless it reports them per spin).
- Ledger: free atoms are single tblite calculations in the requested ground-state
  multiplicity. GFN2-xTB was parametrized for molecules, not for isolated atoms, so the
  ledger message says that the atomization energy is qualitative.

No wavefunction is returned: orbital grids are a PySCF feature.
"""

from __future__ import annotations

import time

import numpy as np
from tblite.interface import Calculator

from .chemistry import atomic_number, fragment_count
from .frequencies import analyze, finite_difference_hessian, mass_only_mol
from .ledger import AtomEnergy, binding_energy_kj, build_ledger
from .optimize import ScfFailure, optimize_generic
from .runner import (
    JobInput,
    Progress,
    Timer,
    check_spin,
    geometry_section,
    input_geometry_frequency_message,
    program_versions,
)
from .scf import Channel, orbitals_section
from .stability import STATIONARY_GRADIENT_MAX, stability_report

METHOD_NAME = "GFN2-xTB"


def _bohr() -> float:
    from pyscf.lib import param

    return float(param.BOHR)


class XtbModel:
    """tblite single points for one molecule (fixed elements, charge and spin)."""

    def __init__(self, symbols: list[str], charge: int, multiplicity: int):
        self.numbers = np.array([atomic_number(s) for s in symbols])
        self.charge = float(charge)
        self.uhf = int(multiplicity) - 1

    def singlepoint(self, positions_angstrom):
        positions = np.asarray(positions_angstrom, dtype=float).reshape(-1, 3) / _bohr()
        return self.singlepoint_bohr(positions)

    def singlepoint_bohr(self, positions_bohr):
        calc = Calculator(
            METHOD_NAME, self.numbers, np.asarray(positions_bohr, dtype=float), charge=self.charge, uhf=self.uhf
        )
        calc.set("verbosity", 0)
        return calc.singlepoint()

    @property
    def restricted(self) -> bool:
        return self.uhf == 0

    def energy_gradient(self, positions_angstrom) -> tuple[float, np.ndarray]:
        try:
            res = self.singlepoint(positions_angstrom)
        except Exception as exc:  # tblite raises when the SCC does not converge
            raise ScfFailure(str(exc)) from exc
        return float(res.get("energy")), np.asarray(res.get("gradient"), dtype=float)

    def gradient_bohr(self, positions_bohr) -> np.ndarray:
        return np.asarray(self.singlepoint_bohr(positions_bohr).get("gradient"), dtype=float)


def _orbital_channels(res, restricted: bool) -> list[Channel]:
    """Orbital channels from tblite energies and (Fermi-smeared) occupations.

    Restricted: one channel with occupations 0..2, occupied above 1.0. Unrestricted (uhf > 0)
    with spin-resolved occupations: alpha and beta channels with occupations 0..1, occupied
    above 0.5. Spin-resolved occupations of a restricted calculation are summed.
    """
    try:
        energies = np.asarray(res.get("orbital-energies"), dtype=float)
        occ = np.asarray(res.get("orbital-occupations"), dtype=float)
    except Exception:
        return []
    norb = energies.shape[-1]
    if occ.ndim == 2 and occ.shape[0] != 2 and occ.shape[-1] == 2:
        occ = occ.T  # (norb, 2) -> (2, norb)
    if occ.ndim == 2 and not restricted:
        e = energies if energies.ndim == 2 else np.vstack([energies, energies])
        return [
            Channel(spin, e[k], occ[k], np.zeros((0, norb)), occupied_threshold=0.5)
            for k, spin in enumerate(("alpha", "beta"))
        ]
    if occ.ndim == 2:
        occ = occ.sum(axis=0)
    if energies.ndim == 2:
        energies = energies[0]
    return [Channel("alpha", energies, occ, np.zeros((0, norb)), occupied_threshold=1.0)]


def run_xtb_job(job: JobInput, result: dict, emit: Progress) -> None:
    import importlib.metadata

    import tblite

    # The module's own __version__ when it has one; tblite 0.8.0 has none, so then the installed
    # distribution's metadata.
    tblite_version = getattr(tblite, "__version__", None)
    if tblite_version is None:
        try:
            tblite_version = importlib.metadata.version("tblite")
        except importlib.metadata.PackageNotFoundError:
            tblite_version = None
    result["program"] = program_versions({"tblite": tblite_version})
    timing = result["timing_s"]
    messages = result["messages"]
    symbols = job.symbols
    natm = len(symbols)
    model = XtbModel(symbols, job.charge, job.multiplicity)
    frag0 = fragment_count(symbols, job.positions)
    positions = job.positions
    status = "ok"
    opt = None

    try:
        with Timer(timing, "scf"):
            res = model.singlepoint(positions)
        energy = float(res.get("energy"))
        emit({"stage": "scf", "step": 1, "energy_hartree": energy, "message": "GFN2-xTB single point"})
    except Exception as exc:  # tblite raises when the SCC does not converge
        result["status"] = "scf-not-converged"
        messages.append(f"GFN2-xTB single point failed (SCC not converged): {exc}")
        result["geometry"] = geometry_section(symbols, positions, fragments_initial=frag0, fragments_final=frag0)
        return None

    if job.tasks.optimize and natm > 1:
        with Timer(timing, "optimize"):
            opt = optimize_generic(symbols, positions, model.energy_gradient, progress=emit)
        messages.extend(opt.messages)
        positions = opt.positions_angstrom
        if opt.stop_reason == "dissociated":
            status = "dissociated"
        elif opt.stop_reason == "scf-not-converged":
            status = "scf-not-converged"
        elif opt.stop_reason in ("max-steps", "error"):
            status = "optimization-not-converged"
        try:
            res = model.singlepoint(positions)
            energy = float(res.get("energy"))
        except Exception as exc:
            result["status"] = "scf-not-converged"
            messages.append(f"GFN2-xTB single point at the final geometry failed: {exc}")
            return None

    frag_final = opt.fragments_final if opt else fragment_count(symbols, positions)
    result["geometry"] = geometry_section(
        symbols,
        positions,
        optimized=bool(opt),
        converged=bool(opt and opt.converged),
        steps=opt.steps if opt else 0,
        fragments_initial=frag0,
        fragments_final=frag_final,
        energies=opt.energies if opt else [],
    )
    result["scf"] = {
        "energy_hartree": energy,
        "converged": True,
        "cycles": None,
        "s2": None,
        "s2_ideal": (job.multiplicity - 1) / 2 * ((job.multiplicity - 1) / 2 + 1),
        "stable": None,
        "stable_external": None,
        "restricted": model.restricted,
    }
    chans = _orbital_channels(res, model.restricted)
    result["orbitals"] = orbitals_section(chans) if chans else None

    freq = None
    stationary = None
    if job.tasks.frequencies and natm > 1:
        if status != "ok":
            messages.append("Frequencies skipped: the geometry is not a converged stationary point.")
        else:
            if opt:
                stationary = True
            else:
                gmax = float(np.abs(np.asarray(res.get("gradient"), dtype=float)).max())
                stationary = gmax < STATIONARY_GRADIENT_MAX
                messages.append(input_geometry_frequency_message(gmax, stationary))
            emit({"stage": "hessian", "step": 0, "energy_hartree": energy, "message": "Finite-difference Hessian"})
            try:
                with Timer(timing, "hessian"):
                    hess = finite_difference_hessian(model.gradient_bohr, np.asarray(positions) / _bohr())
                    mol = mass_only_mol(symbols, positions, job.charge, job.multiplicity - 1)
                    freq = analyze(mol, hess, energy)
                    freq.pop("_imaginary_mode", None)  # no restart on the xTB path yet
                result["frequencies"] = freq
            except Exception as exc:
                messages.append(f"Frequencies failed: {type(exc).__name__}: {exc}")

    ledger = None
    if job.tasks.ledger:
        t0 = time.perf_counter()
        ledger = _xtb_ledger(job, energy, freq, emit, messages)
        timing["atoms"] = time.perf_counter() - t0
        result["ledger"] = ledger

    result["stability"] = stability_report(
        binding_kj=binding_energy_kj(ledger) if ledger else None,
        optimized=bool(opt),
        dissociated=status == "dissociated",
        fragments_initial=frag0,
        fragments_final=frag_final,
        imaginary_count=freq["imaginary_count"] if freq else None,
        stationary=stationary,
        gap_ev=result["orbitals"]["gap_eV"] if result["orbitals"] else None,
        restricted=model.restricted,
        ledger_closure_ok=ledger["closure_ok"] if ledger else None,
    )
    result["status"] = status
    return None


def _xtb_ledger(job: JobInput, energy: float, freq: dict | None, emit: Progress, messages: list[str]):
    unique = sorted(set(job.symbols), key=atomic_number)
    missing = [s for s in unique if s not in job.atom_multiplicities]
    if missing:
        messages.append("Ledger skipped: atom_multiplicities lacks " + ", ".join(missing) + ".")
        return None
    energies = {}
    for i, symbol in enumerate(unique, start=1):
        mult = job.atom_multiplicities[symbol]
        error = check_spin([symbol], 0, mult)
        if error:
            messages.append(f"Ledger skipped: free {symbol} atom: {error}.")
            return None
        try:
            res = XtbModel([symbol], 0, mult).singlepoint([[0.0, 0.0, 0.0]])
        except Exception as exc:
            messages.append(f"Ledger skipped: GFN2-xTB free {symbol} atom failed: {exc}")
            return None
        energies[symbol] = float(res.get("energy"))
        emit({"stage": "atoms", "step": i, "energy_hartree": energies[symbol], "message": f"Free {symbol} atom"})
    messages.append(
        "GFN2-xTB ledger: the method was parametrized for molecules, not isolated atoms; treat the "
        "atomization energy as qualitative."
    )
    atoms = [AtomEnergy(s, job.atom_multiplicities[s], energies[s]) for s in job.symbols]
    return build_ledger(
        energy,
        atoms,
        charge=job.charge,
        zpe_hartree=freq["zpe_hartree"] if freq else None,
        thermal_beyond_zpe_hartree=freq["thermal_enthalpy_beyond_zpe_hartree"] if freq else None,
    )
