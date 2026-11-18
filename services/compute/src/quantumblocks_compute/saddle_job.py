"""Barrier search job: saddle point, verification, barriers and lifetime class (ADR 0010).

Flow for ``request["saddle"]``:

1. ``start = "guess"``: the input structure is the transition-state guess; the lowest Hessian mode
   is followed. ``start = "mode"``: the input is optimized to a minimum (tight criteria), its
   normal modes are computed, and mode ``mode`` (0 = lowest vibration) is followed uphill.
2. P-RFO search (saddle.py) in the internal (vibrational) Cartesian subspace.
3. Verification: frequencies at the saddle (exactly one imaginary mode above 20 cm^-1), then a
   downhill optimization from the saddle displaced by +/- 0.1 Å along that mode. The two
   endpoints are compared with each other (bonds formed and broken) and, for ``mode`` starts,
   with the start minimum.
4. For every endpoint that is a converged minimum: dE, dE + ZPE and dG(298.15 K) barriers, and
   the Eyring lifetime class (lifetime.py), labelled "for this pathway only".

Nothing raises for chemistry problems: failures are messages and ``barrier.issues``.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .chemistry import bohr_in_angstrom, bonds, fragment_count
from .frequencies import IMAGINARY_THRESHOLD
from .lifetime import HARTREE_KJ_PER_MOL, lifetime_summary
from .runner import JobInput, Progress, Timer, geometry_section
from .saddle import MAX_STEPS, find_saddle, vibrational_basis

#: Largest atom displacement (Å) from the saddle along the imaginary mode before each downhill run.
DOWNHILL_DISPLACEMENT_A = 0.1
#: Largest atom displacement (Å) from the minimum along the followed mode before a mode search.
MODE_START_DISPLACEMENT_A = 0.05
#: Step limit for each direction of a mode search (two directions may be tried).
MODE_MAX_STEPS = 60
#: Two structures count as the same minimum when their interatomic distances differ by less than
#: this (Å, RMS over all pairs; independent of orientation).
SAME_STRUCTURE_RMS_A = 0.05


@dataclass
class Point:
    """A converged structure with its energy and (optionally) frequencies."""

    positions_angstrom: np.ndarray
    energy: float
    converged: bool
    freq: dict | None = None
    dissociated: bool = False
    messages: list[str] | None = None

    @property
    def zpe(self) -> float | None:
        return None if self.freq is None else float(self.freq["zpe_hartree"])

    @property
    def free_energy(self) -> float | None:
        if self.freq is None or self.freq.get("gibbs_correction_hartree") is None:
            return None
        return self.energy + float(self.freq["gibbs_correction_hartree"])


# ------------------------------------------------------------------------------------- engines


class PyscfEngine:
    def __init__(self, job: JobInput, emit: Progress, timing: dict):
        self.job, self.emit, self.timing = job, emit, timing
        self.spin = job.multiplicity - 1
        self.dm = None
        self.last = None  # the last converged ScfOutcome

    def scf_at(self, positions_angstrom):
        from .scf import build_mol, run_scf

        mol = build_mol(self.job.symbols, np.asarray(positions_angstrom), self.job.method, self.job.charge, self.spin)
        with Timer(self.timing, "scf"):
            sc = run_scf(mol, self.job.method, dm0=self.dm)
        if sc.converged:
            self.dm = sc.mf.make_rdm1()
            self.last = sc
        return sc

    def energy_gradient_bohr(self, x):
        from .optimize import ScfFailure

        pos = np.asarray(x, dtype=float).reshape(-1, 3) * bohr_in_angstrom()
        sc = self.scf_at(pos)
        if not sc.converged:
            raise ScfFailure("SCF did not converge")
        with Timer(self.timing, "gradient"):
            g = np.asarray(sc.mf.nuc_grad_method().kernel(), dtype=float).reshape(-1)
        return float(sc.energy), g

    def hessian_bohr(self, x):
        from .frequencies import analytic_hessian
        from .optimize import ScfFailure

        pos = np.asarray(x, dtype=float).reshape(-1, 3) * bohr_in_angstrom()
        sc = self.scf_at(pos)
        if not sc.converged:
            raise ScfFailure("SCF did not converge")
        with Timer(self.timing, "hessian"):
            h = analytic_hessian(sc.mf)
        n = h.shape[0]
        return h.transpose(0, 2, 1, 3).reshape(3 * n, 3 * n)

    def frequencies(self, positions_angstrom, energy: float) -> dict:
        from .frequencies import analyze

        h = self.hessian_bohr(np.asarray(positions_angstrom) / bohr_in_angstrom())
        return analyze(self.last.mf.mol, h.reshape(len(self.job.symbols), 3, len(self.job.symbols), 3).transpose(0, 2, 1, 3), energy)

    def mass_mol(self):
        return self.last.mf.mol

    def optimize(self, positions_angstrom):
        from .optimize import optimize_pyscf

        sc = self.scf_at(positions_angstrom)
        if not sc.converged:
            return None, None
        with Timer(self.timing, "optimize"):
            opt = optimize_pyscf(sc.mf, self.job.symbols, progress=self.emit, tight=True)
        final = self.scf_at(opt.positions_angstrom)
        return opt, (float(final.energy) if final.converged else None)


class XtbEngine:
    def __init__(self, job: JobInput, emit: Progress, timing: dict):
        from .xtb import XtbModel

        self.job, self.emit, self.timing = job, emit, timing
        self.model = XtbModel(job.symbols, job.charge, job.multiplicity)

    def energy_gradient_bohr(self, x):
        pos = np.asarray(x, dtype=float).reshape(-1, 3) * bohr_in_angstrom()
        energy, g = self.model.energy_gradient(pos)
        return energy, np.asarray(g, dtype=float).reshape(-1)

    def hessian_bohr(self, x):
        from .frequencies import finite_difference_hessian

        with Timer(self.timing, "hessian"):
            h = finite_difference_hessian(self.model.gradient_bohr, np.asarray(x, dtype=float).reshape(-1, 3))
        n = h.shape[0]
        return h.transpose(0, 2, 1, 3).reshape(3 * n, 3 * n)

    def frequencies(self, positions_angstrom, energy: float) -> dict:
        from .frequencies import analyze

        n = len(self.job.symbols)
        h = self.hessian_bohr(np.asarray(positions_angstrom) / bohr_in_angstrom())
        return analyze(self.mass_mol(positions_angstrom), h.reshape(n, 3, n, 3).transpose(0, 2, 1, 3), energy)

    def mass_mol(self, positions_angstrom=None):
        from .frequencies import mass_only_mol

        pos = self.job.positions if positions_angstrom is None else positions_angstrom
        return mass_only_mol(self.job.symbols, pos, self.job.charge, self.job.multiplicity - 1)

    def optimize(self, positions_angstrom):
        from .optimize import optimize_generic

        with Timer(self.timing, "optimize"):
            opt = optimize_generic(self.job.symbols, positions_angstrom, self.model.energy_gradient, progress=self.emit)
        try:
            energy, _ = self.model.energy_gradient(opt.positions_angstrom)
        except Exception:
            energy = None
        return opt, energy


# ------------------------------------------------------------------------------------- helpers


def distance_rms(a, b) -> float:
    """RMS difference of all interatomic distances (Å): orientation-independent structure match."""
    a = np.asarray(a, dtype=float).reshape(-1, 3)
    b = np.asarray(b, dtype=float).reshape(-1, 3)
    da = np.linalg.norm(a[:, None] - a[None], axis=-1)
    db = np.linalg.norm(b[:, None] - b[None], axis=-1)
    iu = np.triu_indices(len(a), 1)
    if not iu[0].size:
        return 0.0
    return float(np.sqrt(np.mean((da[iu] - db[iu]) ** 2)))


def aligned_rmsd(a, b) -> float:
    """RMSD (Å) after the best PROPER rotation and translation (Kabsch), atoms kept in order.

    Two structures with identical interatomic distances are either the same structure (RMSD ~ 0)
    or mirror images of each other with the atoms labelled (RMSD > 0), as the two minima of an
    NH3 inversion are.
    """
    p = np.asarray(a, dtype=float).reshape(-1, 3)
    q = np.asarray(b, dtype=float).reshape(-1, 3)
    p = p - p.mean(axis=0)
    q = q - q.mean(axis=0)
    u, _, vt = np.linalg.svd(p.T @ q)
    d = np.sign(np.linalg.det(u @ vt)) or 1.0
    rotation = u @ np.diag([1.0, 1.0, d]) @ vt
    return float(np.sqrt(np.mean(np.sum((p @ rotation - q) ** 2, axis=1))))


def bond_set(symbols, positions) -> set[tuple[int, int]]:
    return {(i, j) for i, j, _ in bonds(symbols, positions)}


def _bond_labels(symbols, pairs) -> list[str]:
    return [f"{symbols[i]}{i + 1}-{symbols[j]}{j + 1}" for i, j in sorted(pairs)]


def _scaled(mode) -> np.ndarray:
    m = np.asarray(mode, dtype=float).reshape(-1, 3)
    return m / np.abs(m).max()


def _kj(hartree: float | None) -> float | None:
    return None if hartree is None else hartree * HARTREE_KJ_PER_MOL


def _barriers(ts: Point, start: Point) -> dict:
    de = ts.energy - start.energy
    out = {
        "electronic_kj_per_mol": _kj(de),
        "electronic_zpe_kj_per_mol": None,
        "gibbs_kj_per_mol": None,
        "lifetime": None,
    }
    if ts.zpe is not None and start.zpe is not None:
        out["electronic_zpe_kj_per_mol"] = _kj(de + ts.zpe - start.zpe)
    if ts.free_energy is not None and start.free_energy is not None:
        dg = _kj(ts.free_energy - start.free_energy)
        out["gibbs_kj_per_mol"] = dg
        out["lifetime"] = lifetime_summary(dg)
    return out


# ------------------------------------------------------------------------------------- job


def run_saddle_job(job: JobInput, result: dict, emit: Progress):
    timing = result["timing_s"]
    messages = result["messages"]
    symbols = job.symbols
    engine = XtbEngine(job, emit, timing) if job.method.engine == "xtb" else PyscfEngine(job, emit, timing)
    spec = job.saddle or {"start": "guess", "mode": 0}
    issues: list[str] = []
    barrier: dict = {
        "start": spec["start"],
        "followed_mode": None,
        "search": None,
        "transition_state": None,
        "endpoints": [],
        "lifetime": None,
        "verified": False,
        "issues": issues,
        "method_note": (
            "P-RFO saddle search (Baker 1986) with Bofill Hessian updates (Bofill 1994), exact Hessian "
            "every 5 steps; RRHO free energies at 298.15 K and 1 atm; Eyring rate with transmission "
            "coefficient 1 and no tunnelling correction (ADR 0010)."
        ),
    }
    result["barrier"] = barrier
    bohr = bohr_in_angstrom()
    frag0 = fragment_count(symbols, job.positions)

    # 1. Start point
    start_point: Point | None = None
    follow = None
    x0 = np.asarray(job.positions, dtype=float) / bohr
    if spec["start"] == "mode":
        emit({"stage": "optimize", "step": 0, "message": "Optimizing the start minimum"})
        opt, energy = engine.optimize(job.positions)
        if opt is None or energy is None or not opt.converged:
            result["status"] = "optimization-not-converged" if opt is not None else "scf-not-converged"
            messages.extend(opt.messages if opt else [])
            messages.append("The start minimum could not be optimized, so no mode could be followed.")
            result["geometry"] = geometry_section(symbols, job.positions, fragments_initial=frag0, fragments_final=frag0)
            return None
        messages.extend(opt.messages)
        start_freq = engine.frequencies(opt.positions_angstrom, energy)
        start_freq.pop("_imaginary_mode", None)
        start_point = Point(np.asarray(opt.positions_angstrom), energy, True, start_freq)
        if start_freq["imaginary_count"] > 0:
            issues.append("The start structure is not a minimum (it has an imaginary mode); the lifetime class is not computed.")
        from .frequencies import normal_modes

        mol = engine.mass_mol() if isinstance(engine, PyscfEngine) else engine.mass_mol(opt.positions_angstrom)
        h = engine.hessian_bohr(np.asarray(opt.positions_angstrom) / bohr)
        n = len(symbols)
        wn, modes = normal_modes(mol, h.reshape(n, 3, n, 3).transpose(0, 2, 1, 3))
        vib = [k for k in range(len(wn)) if abs(wn[k]) > 1.0]  # drop projected translations/rotations
        if spec["mode"] >= len(vib):
            result["status"] = "failed"
            messages.append(f"saddle.mode {spec['mode']} does not exist: this molecule has {len(vib)} vibrational modes.")
            return None
        k = vib[spec["mode"]]
        barrier["followed_mode"] = {"index": spec["mode"], "wavenumber_cm1": float(wn[k])}
        mode_vector = _scaled(modes[k])
        # A normal mode has no sign of its own. Fix one (largest component positive) so that runs
        # are reproducible, and try the opposite direction when the first finds no saddle point:
        # uphill along a mode in the wrong direction (NH3 umbrella towards a sharper pyramid)
        # has no saddle point nearby.
        flat = mode_vector.reshape(-1)
        if flat[np.argmax(np.abs(flat))] < 0:
            mode_vector = -mode_vector
        starts = [
            ((np.asarray(opt.positions_angstrom) + sign * MODE_START_DISPLACEMENT_A * mode_vector) / bohr, sign * mode_vector.reshape(-1), label)
            for sign, label in ((1.0, "+"), (-1.0, "-"))
        ]
    else:
        starts = [(x0, None, None)]

    # 2. Search
    def progress(step: int, energy: float, gmax: float) -> None:
        emit({"stage": "saddle", "step": step, "energy_hartree": energy, "message": f"max |gradient| {gmax:.2e} Eh/bohr"})

    out = None
    direction = None
    for x_start, follow, direction in starts:
        with Timer(timing, "saddle"):
            out = find_saddle(
                x_start,
                engine.energy_gradient_bohr,
                engine.hessian_bohr,
                basis=lambda x: vibrational_basis(np.asarray(x).reshape(-1, 3)),
                follow=follow,
                progress=progress,
                maxsteps=MODE_MAX_STEPS if follow is not None else MAX_STEPS,
            )
        if out.converged:
            break
        if follow is not None:
            messages.append(f"No saddle point along the {direction} direction of the mode ({out.stop_reason}).")
        else:
            messages.extend(out.messages)
    assert out is not None
    ts_pos = out.x.reshape(-1, 3) * bohr
    barrier["search"] = {
        "converged": out.converged,
        "steps": out.steps,
        "exact_hessians": out.exact_hessians,
        "stop_reason": out.stop_reason,
        "direction": direction,
        "energies_hartree": out.energies,
    }
    result["geometry"] = geometry_section(
        symbols,
        ts_pos,
        optimized=True,
        converged=out.converged,
        steps=out.steps,
        fragments_initial=frag0,
        fragments_final=fragment_count(symbols, ts_pos),
        energies=out.energies,
    )
    if not out.converged:
        result["status"] = "scf-not-converged" if out.stop_reason == "energy-failure" else "optimization-not-converged"
        issues.append("No saddle point was found, so no barrier is reported.")
        return _finish_scf(engine, ts_pos, result)

    # 3. Verify
    emit({"stage": "hessian", "step": 0, "energy_hartree": out.energy, "message": "Frequencies at the saddle point"})
    ts_freq = engine.frequencies(ts_pos, out.energy)
    mode = ts_freq.pop("_imaginary_mode", None)
    result["frequencies"] = ts_freq
    ts = Point(ts_pos, out.energy, True, ts_freq)
    imag = [w for w in ts_freq["wavenumbers_cm1"] if w < -IMAGINARY_THRESHOLD]
    barrier["transition_state"] = {
        "energy_hartree": out.energy,
        "imaginary_count": ts_freq["imaginary_count"],
        "imaginary_wavenumber_cm1": min(imag) if imag else None,
        "zpe_hartree": ts.zpe,
        "free_energy_hartree": ts.free_energy,
    }
    if ts_freq["imaginary_count"] != 1 or mode is None:
        issues.append(
            f"The stationary point has {ts_freq['imaginary_count']} imaginary modes; a transition state has exactly one."
        )
        result["status"] = "ok"
        return _finish_scf(engine, ts_pos, result)

    endpoints: list[Point] = []
    for sign, label in ((1.0, "+"), (-1.0, "-")):
        emit({"stage": "optimize", "step": 0, "message": f"Downhill from the saddle point ({label} side)"})
        start = ts_pos + sign * DOWNHILL_DISPLACEMENT_A * _scaled(mode)
        opt, energy = engine.optimize(start)
        if opt is None or energy is None:
            endpoints.append(Point(start, float("nan"), False, messages=["SCF did not converge"]))
            continue
        point = Point(np.asarray(opt.positions_angstrom), energy, opt.converged, dissociated=opt.stop_reason == "dissociated", messages=opt.messages)
        if opt.converged:
            freq = engine.frequencies(point.positions_angstrom, energy)
            freq.pop("_imaginary_mode", None)
            point.freq = freq
        endpoints.append(point)

    sets = [bond_set(symbols, p.positions_angstrom) for p in endpoints]
    for idx, (point, label) in enumerate(zip(endpoints, ("+", "-"))):
        other = sets[1 - idx]
        entry: dict = {
            "side": label,
            "converged": point.converged,
            "dissociated": point.dissociated,
            "energy_hartree": point.energy if np.isfinite(point.energy) else None,
            "atoms": [{"symbol": s, "position": [float(c) for c in p]} for s, p in zip(symbols, point.positions_angstrom)],
            "fragments": fragment_count(symbols, point.positions_angstrom),
            "imaginary_count": point.freq["imaginary_count"] if point.freq else None,
            "bonds_only_here": _bond_labels(symbols, sets[idx] - other),
            "same_as_start": None,
            "barrier": None,
            "messages": point.messages or [],
        }
        if start_point is not None:
            entry["same_as_start"] = distance_rms(point.positions_angstrom, start_point.positions_angstrom) < SAME_STRUCTURE_RMS_A
        is_minimum = point.converged and point.freq is not None and point.freq["imaginary_count"] == 0
        if is_minimum:
            entry["barrier"] = _barriers(ts, point)
        else:
            entry["barrier"] = None
            issues.append(f"The {label} side did not end in a converged minimum, so no barrier from that side is reported.")
        barrier["endpoints"].append(entry)

    converged_ends = [e for e in barrier["endpoints"] if e["barrier"] is not None]
    if start_point is not None:
        matches = [e for e in barrier["endpoints"] if e["same_as_start"]]
        if not matches:
            issues.append("Neither downhill run returned to the start minimum: the saddle does not connect to it.")
        elif start_point.freq and start_point.freq["imaginary_count"] == 0:
            b = _barriers(ts, start_point)
            barrier["lifetime"] = b["lifetime"]
            barrier["from_start"] = b
    same_basin = False
    if len(converged_ends) == 2 and not sets[0] ^ sets[1] and distance_rms(endpoints[0].positions_angstrom, endpoints[1].positions_angstrom) < SAME_STRUCTURE_RMS_A:
        if aligned_rmsd(endpoints[0].positions_angstrom, endpoints[1].positions_angstrom) < SAME_STRUCTURE_RMS_A:
            # Superimposable by a proper rotation: both downhill runs fell back into one basin, so
            # the stationary point does not connect two minima.
            same_basin = True
            issues.append(
                "Both downhill runs returned to the same minimum (superimposable by a rotation): the "
                "stationary point does not connect two distinct minima, so the barrier is not verified."
            )
        else:
            messages.append(
                "Both sides end in mirror-image structures with the atoms labelled (a degenerate "
                "rearrangement such as an inversion)."
            )
    barrier["verified"] = (
        len(converged_ends) == 2 and not same_basin and (start_point is None or bool(barrier.get("from_start")))
    )
    result["status"] = "ok"
    return _finish_scf(engine, ts_pos, result)


def _finish_scf(engine, ts_pos, result: dict):
    """SCF and orbitals at the reported structure, so orbitals and exports refer to it."""
    from .stability import stability_report

    freq = result.get("frequencies")
    if isinstance(engine, PyscfEngine):
        from .scf import channels, orbitals_section, wavefunction

        sc = engine.scf_at(ts_pos)
        result["scf"] = sc.section()
        if not sc.converged:
            return None
        chans = channels(sc.mf)
        result["orbitals"] = orbitals_section(chans)
        result["stability"] = stability_report(
            optimized=True,
            fragments_initial=result["geometry"]["fragments_initial"],
            fragments_final=result["geometry"]["fragments_final"],
            imaginary_count=freq["imaginary_count"] if freq else None,
            stationary=bool(result["barrier"]["search"] and result["barrier"]["search"]["converged"]),
            gap_ev=result["orbitals"]["gap_eV"],
            scf_converged=sc.converged,
            restricted=sc.restricted,
            s2=sc.s2,
            s2_ideal=sc.s2_ideal,
        )
        return wavefunction(sc.mf.mol, chans)
    try:
        energy, _ = engine.model.energy_gradient(ts_pos)
    except Exception:
        energy = None
    result["scf"] = {
        "energy_hartree": energy,
        "converged": energy is not None,
        "cycles": None,
        "s2": None,
        "s2_ideal": None,
        "stable": None,
        "stable_external": None,
        "restricted": engine.model.restricted,
    }
    result["stability"] = stability_report(
        optimized=True,
        fragments_initial=result["geometry"]["fragments_initial"],
        fragments_final=result["geometry"]["fragments_final"],
        imaginary_count=freq["imaginary_count"] if freq else None,
        stationary=bool(result["barrier"]["search"] and result["barrier"]["search"]["converged"]),
        restricted=engine.model.restricted,
    )
    return None
