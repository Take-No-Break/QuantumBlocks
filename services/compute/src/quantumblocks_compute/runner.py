"""Run one compute job and build its ComputeResult (ADR 0007, "ComputeResult").

``run_job(request, progress)`` never raises for chemistry problems: every outcome is a status
(``ok``, ``scf-not-converged``, ``optimization-not-converged``, ``dissociated``,
``unsupported-element`` or ``failed``) with messages, and every section is optional (partial
results). ``timeout`` and ``cancelled`` are set by the job manager, not here.

It returns ``(result, wavefunction)``. The wavefunction (molecule, MO coefficients and
occupations per spin channel) stays on the server for ``orbitals.orbital_grid``; it is None
when no converged PySCF SCF is available.
"""

from __future__ import annotations

import importlib.metadata
import math
import platform
import time
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np

from . import __version__
from .chemistry import atomic_number, electron_count, fragment_count, normalize_symbol
from .methods import MethodSpec, get_method, is_available, method_reference, unsupported_elements

SCHEMA = "quantumblocks/compute-result/1"

Progress = Callable[[dict], None]


class RequestError(ValueError):
    """The request is malformed (reported as status ``failed``)."""


@dataclass
class Tasks:
    optimize: bool = False
    frequencies: bool = False
    ledger: bool = False


@dataclass
class JobInput:
    kind: str
    symbols: list[str]
    positions: np.ndarray  # Å
    charge: int
    multiplicity: int
    method: MethodSpec
    tasks: Tasks
    atom_multiplicities: dict[str, int]
    #: Barrier search request (ADR 0010): {"start": "guess" | "mode", "mode": int}, or None.
    saddle: dict | None = None


# --------------------------------------------------------------------------------------------
# Request parsing


def _symbol(raw: str) -> str:
    """Canonical element symbol, or the raw text when unknown (reported as unsupported)."""
    try:
        return normalize_symbol(raw)
    except ValueError:
        return raw


def _z_or_zero(symbol: str) -> int:
    try:
        return atomic_number(symbol)
    except ValueError:
        return 0


def parse_request(request: dict) -> JobInput:
    if not isinstance(request, dict):
        raise RequestError("the request must be a JSON object")
    kind = request.get("kind", "molecule")
    if kind not in ("molecule", "atom"):
        raise RequestError(f"kind must be 'molecule' or 'atom', got {kind!r}")
    molecule = request.get("molecule")
    if not isinstance(molecule, dict):
        raise RequestError("molecule is missing")
    atoms = molecule.get("atoms")
    if not isinstance(atoms, list) or not atoms:
        raise RequestError("molecule.atoms must be a non-empty list")
    symbols, positions = [], []
    for i, atom in enumerate(atoms):
        try:
            symbols.append(_symbol(str(atom["symbol"])))
            pos = [float(x) for x in atom.get("position", [0.0, 0.0, 0.0])]
        except (KeyError, TypeError, ValueError) as exc:
            raise RequestError(f"atom {i}: needs a symbol and a position [x, y, z] in Å ({exc})") from None
        if len(pos) != 3 or not all(np.isfinite(pos)):
            raise RequestError(f"atom {i}: position must be three finite numbers")
        positions.append(pos)
    if kind == "atom" and len(symbols) != 1:
        raise RequestError("an atom request carries exactly one atom")
    try:
        method = get_method(str(request.get("method", "b3lyp/def2-svp")))
    except ValueError as exc:
        raise RequestError(str(exc)) from None
    try:
        charge = int(molecule.get("charge", 0))
        multiplicity = int(molecule.get("multiplicity", 1))
    except (TypeError, ValueError):
        raise RequestError("charge and multiplicity must be integers") from None
    tasks_in = request.get("tasks") or {}
    tasks = Tasks(
        optimize=bool(tasks_in.get("optimize", False)),
        frequencies=bool(tasks_in.get("frequencies", False)),
        ledger=bool(tasks_in.get("ledger", False)),
    )
    mults_in = request.get("atom_multiplicities") or {}
    atom_mults: dict[str, int] = {}
    for key, value in mults_in.items():
        try:
            atom_mults[normalize_symbol(str(key))] = int(value)
        except (TypeError, ValueError):
            continue  # unknown symbols are irrelevant; the unsupported-element check reports them
    saddle = request.get("saddle")
    if saddle is not None:
        if not isinstance(saddle, dict):
            raise RequestError("saddle must be an object")
        start = saddle.get("start", "guess")
        if start not in ("guess", "mode"):
            raise RequestError(f"saddle.start must be 'guess' or 'mode', got {start!r}")
        try:
            mode_index = int(saddle.get("mode", 0))
        except (TypeError, ValueError):
            raise RequestError("saddle.mode must be an integer") from None
        if mode_index < 0:
            raise RequestError("saddle.mode must be 0 or larger")
        if kind != "molecule" or len(symbols) < 2:
            raise RequestError("a barrier search (saddle) needs a molecule with at least two atoms")
        saddle = {"start": start, "mode": mode_index}
    return JobInput(
        kind=kind,
        symbols=symbols,
        positions=np.asarray(positions, dtype=float),
        charge=charge,
        multiplicity=multiplicity,
        method=method,
        tasks=tasks,
        atom_multiplicities=atom_mults,
        saddle=saddle,
    )


def check_spin(symbols: list[str], charge: int, multiplicity: int) -> str | None:
    """An error message when charge and multiplicity do not fit the electron count."""
    if multiplicity < 1:
        return f"multiplicity must be at least 1, got {multiplicity}"
    n = electron_count(symbols, charge)
    unpaired = multiplicity - 1
    if n < 0:
        return f"charge {charge:+d} leaves a negative number of electrons"
    if unpaired > n or (n - unpaired) % 2:
        return f"multiplicity {multiplicity} is impossible with {n} electrons"
    return None


# --------------------------------------------------------------------------------------------
# Result skeleton


def program_versions(extra: dict | None = None) -> dict:
    def version(pkg: str) -> str | None:
        try:
            return importlib.metadata.version(pkg)
        except importlib.metadata.PackageNotFoundError:
            return None

    out = {
        "quantumblocks_compute": __version__,
        "pyscf": version("pyscf"),
        "pyberny": version("pyberny"),
        "python": platform.python_version(),
    }
    if extra:
        out.update(extra)
    return out


def json_safe(value):
    """A strict-JSON copy: non-finite floats become None, numpy scalars and arrays plain values,
    other unknown objects their string form. Results must serialize with ``allow_nan=False``."""
    if isinstance(value, dict):
        return {str(k): json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [json_safe(v) for v in value]
    if isinstance(value, np.ndarray):
        return json_safe(value.tolist())
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, (int, np.integer)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        return float(value) if math.isfinite(value) else None
    if value is None or isinstance(value, str):
        return value
    return str(value)


def new_result(request: dict) -> dict:
    method = None
    if isinstance(request, dict):
        try:
            method = method_reference(str(request.get("method", "b3lyp/def2-svp")))
        except ValueError:
            method = None
    return {
        "schema": SCHEMA,
        "status": "ok",
        "messages": [],
        "method": method,
        "program": program_versions(),
        "input": json_safe(request),
        "geometry": None,
        "scf": None,
        "orbitals": None,
        "frequencies": None,
        "ledger": None,
        "stability": None,
        "barrier": None,
        "timing_s": {},
    }


def geometry_section(
    symbols: list[str],
    positions,
    *,
    optimized: bool = False,
    converged: bool = False,
    steps: int = 0,
    fragments_initial: int | None = None,
    fragments_final: int | None = None,
    energies: list[float] | None = None,
) -> dict:
    xyz = np.asarray(positions, dtype=float).reshape(-1, 3)
    return {
        "atoms": [{"symbol": s, "position": [float(c) for c in p]} for s, p in zip(symbols, xyz)],
        "optimized": bool(optimized),
        "converged": bool(converged),
        "steps": int(steps),
        "fragments_initial": fragments_initial,
        "fragments_final": fragments_final,
        "trajectory_energies_hartree": [float(e) for e in (energies or [])],
    }


def safe_progress(progress: Progress | None) -> Progress:
    def emit(event: dict) -> None:
        if progress is None:
            return
        try:
            progress(event)
        except Exception:
            pass  # a broken progress channel must not kill the calculation

    return emit


class Timer:
    def __init__(self, timing: dict, key: str):
        self.timing, self.key = timing, key

    def __enter__(self):
        self.t0 = time.perf_counter()
        return self

    def __exit__(self, *exc):
        self.timing[self.key] = self.timing.get(self.key, 0.0) + time.perf_counter() - self.t0
        return False


def input_geometry_frequency_message(gmax: float, stationary: bool) -> str:
    """Message for frequencies computed at an input geometry that was not optimized."""
    from .stability import STATIONARY_GRADIENT_MAX

    if stationary:
        return (
            "Frequencies were computed at the input geometry, which was not optimized but is "
            f"stationary (max |gradient| {gmax:.1e} Eh/bohr < {STATIONARY_GRADIENT_MAX:g})."
        )
    return (
        "Frequencies were computed at the input geometry, which was not optimized and is not a "
        f"stationary point (max |gradient| {gmax:.1e} Eh/bohr >= {STATIONARY_GRADIENT_MAX:g}); "
        "they are reported, but they cannot tell a minimum from a saddle point (minimum: "
        "not-computed)."
    )


# --------------------------------------------------------------------------------------------
# Entry point


def run_job(request: dict, progress: Progress | None = None) -> tuple[dict, dict | None]:
    t0 = time.perf_counter()
    emit = safe_progress(progress)
    result = new_result(request)
    wavefunction = None
    try:
        job = parse_request(request)
        result["method"] = method_reference(job.method.id)
        from .methods import PREDICTED_FROM_Z

        superheavy = sorted({s for s in job.symbols if _z_or_zero(s) >= PREDICTED_FROM_Z}, key=_z_or_zero)
        if superheavy:
            result["messages"].append(
                f"Prediction: {', '.join(superheavy)} (Z >= {PREDICTED_FROM_Z}) have no measured ground-state "
                "configuration; every result for them is a theoretical prediction. Spin-orbit coupling, which "
                "is large for these elements, is not included."
            )
        missing = unsupported_elements(job.symbols, job.method.id)
        if missing:
            result["status"] = "unsupported-element"
            result["messages"].append(
                f"{job.method.label} has no basis-set or parameter coverage for: {', '.join(missing)}."
            )
        elif job.kind == "atom" and job.symbols[0] not in job.atom_multiplicities and "multiplicity" not in (
            request.get("molecule") or {}
        ):
            result["status"] = "failed"
            result["messages"].append(
                "An atom request needs the ground-state multiplicity (atom_multiplicities)."
            )
        else:
            symbols = job.symbols
            multiplicity = job.multiplicity
            if job.kind == "atom":
                multiplicity = job.atom_multiplicities.get(symbols[0], job.multiplicity)
                job.multiplicity = multiplicity
            spin_error = check_spin(symbols, job.charge, multiplicity)
            if spin_error:
                result["status"] = "failed"
                result["messages"].append(spin_error)
            elif job.saddle is not None:
                if job.method.engine == "xtb" and not is_available(job.method.id):
                    result["status"] = "failed"
                    result["messages"].append(
                        "GFN2-xTB is not available on this machine: it needs the tblite package "
                        "(Linux or WSL2)."
                    )
                else:
                    from .saddle_job import run_saddle_job

                    wavefunction = run_saddle_job(job, result, emit)
            elif job.method.engine == "xtb":
                if not is_available(job.method.id):
                    result["status"] = "failed"
                    result["messages"].append(
                        "GFN2-xTB is not available on this machine: it needs the tblite package "
                        "(Linux or WSL2)."
                    )
                else:
                    from .xtb import run_xtb_job

                    wavefunction = run_xtb_job(job, result, emit)
            elif job.kind == "atom":
                wavefunction = _run_atom(job, result, emit)
            else:
                wavefunction = _run_molecule(job, result, emit)
    except RequestError as exc:
        result["status"] = "failed"
        result["messages"].append(f"Invalid request: {exc}")
    except Exception as exc:  # last resort: report, never raise
        result["status"] = "failed"
        result["messages"].append(f"Calculation failed: {type(exc).__name__}: {exc}")
        wavefunction = None
    result["timing_s"]["total"] = time.perf_counter() - t0
    return json_safe(result), wavefunction


# --------------------------------------------------------------------------------------------
# kind = "atom"


def _run_atom(job: JobInput, result: dict, emit: Progress) -> dict | None:
    from .atoms import atomic_orbital_labels, run_atom
    from .scf import channels, orbitals_section, wavefunction
    from .stability import stability_report

    symbol = job.symbols[0]
    timing = result["timing_s"]
    with Timer(timing, "scf"):
        atom = run_atom(
            symbol, job.multiplicity, job.method, charge=job.charge, progress=emit, stage="scf", check_stability=True
        )
    sc = atom.scf
    result["messages"].extend(sc.messages)
    result["geometry"] = geometry_section([symbol], [[0.0, 0.0, 0.0]], fragments_initial=1, fragments_final=1)
    result["scf"] = sc.section()
    chans = channels(sc.mf)
    with Timer(timing, "orbitals"):
        labels = [atomic_orbital_labels(atom.mol, c.coefficients, c.energies) for c in chans]
    result["orbitals"] = orbitals_section(chans, labels)
    emit({"stage": "orbitals", "step": 0, "energy_hartree": sc.energy, "message": "Atomic orbitals labelled"})
    result["stability"] = stability_report(
        gap_ev=result["orbitals"]["gap_eV"],
        scf_converged=sc.converged,
        scf_stable=None,  # atoms: the stability check is noisy, so it only adds a warning
        restricted=sc.restricted,
        s2=sc.s2,
        s2_ideal=sc.s2_ideal,
        extra_warnings=atom.warnings,
    )
    if not sc.converged:
        result["status"] = "scf-not-converged"
        return None
    return wavefunction(atom.mol, chans)


# --------------------------------------------------------------------------------------------
# kind = "molecule" (PySCF)


#: Largest atom displacement (Å) along an imaginary mode before the restart.
RESTART_DISPLACEMENT_A = 0.1
#: Only small imaginary modes trigger the restart: they typically come from a loosely converged
#: optimization on a flat surface (water dimer: about 69i cm^-1). Larger ones are reported as a
#: saddle point, because a genuine transition state (planar NH3: about 830i cm^-1) must stay one.
RESTART_MAX_IMAGINARY_CM1 = 100.0


def _optimize(sc, symbols, job, spin, timing, emit, messages, *, tight: bool):
    """Optimize, then run a clean final SCF at the final geometry. Returns (outcome, scf, status)."""
    from .optimize import optimize_pyscf
    from .scf import build_mol, run_scf

    status = "ok"
    with Timer(timing, "optimize"):
        opt = optimize_pyscf(sc.mf, symbols, progress=emit, tight=tight)
    messages.extend(opt.messages)
    if opt.stop_reason == "dissociated":
        status = "dissociated"
    elif opt.stop_reason == "scf-not-converged":
        status = "scf-not-converged"
    elif opt.stop_reason in ("max-steps", "error"):
        status = "optimization-not-converged"
    # Final SCF at the final geometry: a clean solution for orbitals, stability and ledger.
    mol = build_mol(symbols, opt.positions_angstrom, job.method, job.charge, spin)
    with Timer(timing, "scf"):
        sc_final = run_scf(mol, job.method, progress=emit, stage="scf", dm0=sc.mf.make_rdm1())
    messages.extend(sc_final.messages)
    if not sc_final.converged:
        status = "scf-not-converged"
    return opt, sc_final, status


def _restart_along_mode(positions, mode, freq, sc, symbols, job, spin, timing, emit, messages, compute_freq):
    """One restart after an optimization that ended with an imaginary mode.

    The structure is displaced along the most imaginary mode (largest atom shift
    RESTART_DISPLACEMENT_A), optimized again with tight criteria, and the frequencies are
    recomputed. A loosely converged minimum loses its imaginary mode; a saddle point that
    symmetry holds in place (planar NH3 started exactly planar) relaxes downhill. Returns
    (outcome, scf, frequencies) of the restart, or None if the restart failed (the first
    result is then kept).
    """
    from .scf import build_mol, run_scf

    lowest = min(freq["wavenumbers_cm1"])
    messages.append(
        f"An imaginary mode remained after optimization ({lowest:.0f} cm-1); the structure was "
        "displaced along it and optimized again."
    )
    displaced = np.asarray(positions, dtype=float) + RESTART_DISPLACEMENT_A * np.asarray(mode, dtype=float)
    mol = build_mol(symbols, displaced.tolist(), job.method, job.charge, spin)
    with Timer(timing, "scf"):
        sc2 = run_scf(mol, job.method, progress=emit, stage="scf", dm0=sc.mf.make_rdm1())
    messages.extend(sc2.messages)
    if not sc2.converged:
        messages.append("The restart SCF did not converge; the first optimized structure is kept.")
        return None
    opt2, sc2, status2 = _optimize(sc2, symbols, job, spin, timing, emit, messages, tight=True)
    if status2 != "ok":
        messages.append("The restart did not converge; the first optimized structure is kept.")
        return None
    with Timer(timing, "hessian"):
        freq2 = compute_freq(sc2.mf)
    freq2.pop("_imaginary_mode", None)
    return opt2, sc2, freq2


def _run_molecule(job: JobInput, result: dict, emit: Progress) -> dict | None:
    from .ledger import binding_energy_kj
    from .scf import build_mol, channels, orbitals_section, run_scf, stability_check, wavefunction
    from .stability import STATIONARY_GRADIENT_MAX, stability_report

    timing = result["timing_s"]
    messages = result["messages"]
    symbols = job.symbols
    natm = len(symbols)
    spin = job.multiplicity - 1
    frag0 = fragment_count(symbols, job.positions)

    mol = build_mol(symbols, job.positions, job.method, job.charge, spin)
    with Timer(timing, "scf"):
        sc = run_scf(mol, job.method, progress=emit, stage="scf")
    messages.extend(sc.messages)

    positions = job.positions
    optimized = False
    opt = None
    status = "ok"
    if not sc.converged:
        status = "scf-not-converged"
    elif job.tasks.optimize and natm > 1:
        optimized = True
        # Tight criteria when frequencies follow, so a loosely converged flat surface does not show
        # up as a spurious imaginary mode.
        opt, sc, status = _optimize(sc, symbols, job, spin, timing, emit, messages, tight=job.tasks.frequencies)
        positions = opt.positions_angstrom
    elif job.tasks.optimize:
        messages.append("Geometry optimization skipped: a single atom has no geometry to optimize.")

    frag_final = opt.fragments_final if opt else fragment_count(symbols, positions)
    result["geometry"] = geometry_section(
        symbols,
        positions,
        optimized=optimized,
        converged=bool(opt and opt.converged),
        steps=opt.steps if opt else 0,
        fragments_initial=frag0,
        fragments_final=frag_final,
        energies=opt.energies if opt else [],
    )
    result["scf"] = sc.section()
    stability_warnings: list[str] = []
    if sc.converged:
        with Timer(timing, "stability_check"):
            check = stability_check(sc.mf)
        sc.stable, sc.stable_external = check.internal, check.external
        result["scf"]["stable"] = sc.stable
        result["scf"]["stable_external"] = sc.stable_external
        if check.note:
            messages.append(check.note)
            stability_warnings.append(check.note)
    chans = channels(sc.mf)
    result["orbitals"] = orbitals_section(chans)

    # Frequencies
    freq = None
    stationary = None
    if job.tasks.frequencies:
        if natm < 2:
            messages.append("Frequencies skipped: a single atom has no vibrations.")
        elif status != "ok":
            messages.append("Frequencies skipped: the geometry is not a converged stationary point.")
        else:
            if optimized:
                stationary = True
            else:
                with Timer(timing, "gradient"):
                    gmax = float(np.abs(sc.mf.nuc_grad_method().kernel()).max())
                stationary = gmax < STATIONARY_GRADIENT_MAX
                messages.append(input_geometry_frequency_message(gmax, stationary))
            emit({"stage": "hessian", "step": 0, "energy_hartree": sc.energy, "message": "Analytic Hessian"})
            try:
                from .frequencies import compute_pyscf

                with Timer(timing, "hessian"):
                    freq = compute_pyscf(sc.mf)
                emit({"stage": "hessian", "step": 1, "energy_hartree": sc.energy, "message": "Hessian done"})
                mode = freq.pop("_imaginary_mode", None)
                if (
                    optimized
                    and mode is not None
                    and freq["imaginary_count"] > 0
                    and -min(freq["wavenumbers_cm1"]) < RESTART_MAX_IMAGINARY_CM1
                ):
                    restarted = _restart_along_mode(
                        positions, mode, freq, sc, symbols, job, spin, timing, emit, messages, compute_pyscf
                    )
                    if restarted is not None:
                        opt2, sc, freq = restarted
                        positions = opt2.positions_angstrom
                        opt2.steps += opt.steps
                        opt2.energies = opt.energies + opt2.energies
                        opt = opt2
                        frag_final = opt.fragments_final
                        result["geometry"] = geometry_section(
                            symbols,
                            positions,
                            optimized=True,
                            converged=opt.converged,
                            steps=opt.steps,
                            fragments_initial=frag0,
                            fragments_final=frag_final,
                            energies=opt.energies,
                        )
                        result["scf"] = sc.section()
                        check = stability_check(sc.mf)
                        sc.stable, sc.stable_external = check.internal, check.external
                        result["scf"]["stable"] = sc.stable
                        result["scf"]["stable_external"] = sc.stable_external
                        chans = channels(sc.mf)
                        result["orbitals"] = orbitals_section(chans)
                result["frequencies"] = freq
            except Exception as exc:
                messages.append(f"Frequencies failed: {type(exc).__name__}: {exc}")

    # Ledger
    ledger = None
    if job.tasks.ledger and sc.converged:
        with Timer(timing, "atoms"):
            ledger = _ledger(job, sc.energy, freq, emit, messages)
        result["ledger"] = ledger

    result["stability"] = stability_report(
        binding_kj=binding_energy_kj(ledger) if ledger else None,
        optimized=optimized,
        dissociated=status == "dissociated",
        fragments_initial=frag0,
        fragments_final=frag_final,
        imaginary_count=freq["imaginary_count"] if freq else None,
        stationary=stationary,
        gap_ev=result["orbitals"]["gap_eV"],
        scf_converged=sc.converged,
        scf_stable=sc.stable,
        scf_stable_external=sc.stable_external,
        restricted=sc.restricted,
        s2=sc.s2,
        s2_ideal=sc.s2_ideal,
        ledger_closure_ok=ledger["closure_ok"] if ledger else None,
        extra_warnings=stability_warnings,
    )
    result["status"] = status
    emit({"stage": "orbitals", "step": 0, "energy_hartree": sc.energy, "message": "Result assembled"})
    if not sc.converged:
        return None
    return wavefunction(sc.mf.mol, chans)  # the molecule of the final SCF (after optimization)


def _ledger(job: JobInput, molecule_energy: float, freq: dict | None, emit: Progress, messages: list[str]):
    from .atoms import run_atom
    from .ledger import AtomEnergy, build_ledger

    unique = sorted(set(job.symbols), key=lambda s: (atomic_number(s), s))
    missing = [s for s in unique if s not in job.atom_multiplicities]
    if missing:
        messages.append(
            "Ledger skipped: atom_multiplicities lacks the ground-state multiplicity of "
            + ", ".join(missing)
            + "."
        )
        return None
    energies: dict[str, float] = {}
    for i, symbol in enumerate(unique, start=1):
        mult = job.atom_multiplicities[symbol]
        error = check_spin([symbol], 0, mult)
        if error:
            messages.append(f"Ledger skipped: free {symbol} atom: {error}.")
            return None
        atom = run_atom(symbol, mult, job.method)
        emit(
            {
                "stage": "atoms",
                "step": i,
                "energy_hartree": atom.energy,
                "message": f"Free {symbol} atom, multiplicity {mult}",
            }
        )
        if not atom.scf.converged:
            messages.append(f"Ledger skipped: the SCF of the free {symbol} atom did not converge.")
            return None
        energies[symbol] = atom.energy
    atoms = [AtomEnergy(s, job.atom_multiplicities[s], energies[s]) for s in job.symbols]
    return build_ledger(
        molecule_energy,
        atoms,
        charge=job.charge,
        zpe_hartree=freq["zpe_hartree"] if freq else None,
        thermal_beyond_zpe_hartree=freq["thermal_enthalpy_beyond_zpe_hartree"] if freq else None,
    )
