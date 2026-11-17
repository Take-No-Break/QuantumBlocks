"""SCF calculations with PySCF (ADR 0007, "Calculations / SCF").

- RKS/RHF for closed-shell singlets, UKS/UHF otherwise; spin = multiplicity - 1.
- Grid level 3, conv_tol 1e-9, max_cycle 100, no chkfile.
- A non-converged SCF is retried with second-order SCF (``.newton()``); if that also fails,
  the outcome says so and the caller reports ``scf-not-converged``.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field

import numpy as np

from .methods import MethodSpec, ecp_for

# Module-level settings, read at call time (tests may monkeypatch MAX_CYCLE).
MAX_CYCLE = 100
CONV_TOL = 1e-9
GRID_LEVEL = 3

Progress = Callable[[dict], None]


def build_mol(
    symbols: Sequence[str],
    positions_angstrom,
    method: MethodSpec,
    charge: int = 0,
    spin: int = 0,
):
    """A PySCF Mole in Å with the method's basis and, for Z > 36, the def2 ECPs."""
    from pyscf import gto

    xyz = np.asarray(positions_angstrom, dtype=float).reshape(-1, 3)
    atom = [[s, tuple(float(c) for c in p)] for s, p in zip(symbols, xyz)]
    ecp = ecp_for(list(symbols), method.basis, method)
    mol = gto.Mole()
    mol.atom = atom
    mol.unit = "Angstrom"
    mol.basis = method.basis
    if ecp:
        mol.ecp = ecp
    mol.charge = int(charge)
    mol.spin = int(spin)
    mol.verbose = 0
    mol.output = None
    mol.build()
    return mol


def make_mf(mol, method: MethodSpec, unrestricted: bool):
    """A configured mean-field object (not yet run)."""
    from pyscf import dft, scf

    if method.is_dft:
        mf = dft.UKS(mol) if unrestricted else dft.RKS(mol)
        mf.xc = method.xc
        mf.grids.level = GRID_LEVEL
    else:
        mf = scf.UHF(mol) if unrestricted else scf.RHF(mol)
    if method.relativistic == "sfx2c1e":
        # Spin-free one-electron X2C (Tier C, ADR 0011); grids and settings stay on the object.
        if method.is_dft:
            # PySCF's default Treutler-Ahlrichs radial grid has parameters only up to Z = 103;
            # Tier C uses the Mura-Knowles grid for every element so that all its energies
            # (molecule, ions, free atoms) share one grid.
            from pyscf.dft import radi

            mf.grids.radi_method = radi.mura_knowles
        mf = mf.sfx2c1e()
    mf.conv_tol = CONV_TOL
    mf.max_cycle = MAX_CYCLE
    mf.chkfile = None
    mf.verbose = 0
    return mf


def is_unrestricted(mf) -> bool:
    from pyscf import scf

    return isinstance(mf, scf.uhf.UHF)


@dataclass
class ScfOutcome:
    mf: object
    energy: float
    converged: bool
    cycles: int
    second_order: bool
    s2: float
    s2_ideal: float
    restricted: bool
    messages: list[str] = field(default_factory=list)
    stable: bool | None = None
    stable_external: bool | None = None

    def section(self) -> dict:
        """The ``scf`` section of a ComputeResult."""
        return {
            "energy_hartree": float(self.energy),
            "converged": bool(self.converged),
            "cycles": int(self.cycles),
            "s2": float(self.s2),
            "s2_ideal": float(self.s2_ideal),
            "stable": self.stable,
            "stable_external": self.stable_external,
            "restricted": bool(self.restricted),
            "second_order": bool(self.second_order),
        }


def _progress_callback(progress: Progress | None, stage: str, offset: list[int]):
    if progress is None:
        return None

    def cb(env: dict) -> None:
        offset[0] += 1
        e = env.get("e_tot")
        progress(
            {
                "stage": stage,
                "step": offset[0],
                "energy_hartree": None if e is None else float(e),
                "message": "SCF cycle",
            }
        )

    return cb


def run_scf(
    mol,
    method: MethodSpec,
    *,
    unrestricted: bool | None = None,
    progress: Progress | None = None,
    stage: str = "scf",
    dm0=None,
) -> ScfOutcome:
    """Run the SCF with the Newton fallback. Never raises for non-convergence."""
    if unrestricted is None:
        unrestricted = mol.spin != 0
    mf = make_mf(mol, method, unrestricted)
    counter = [0]
    mf.callback = _progress_callback(progress, stage, counter)
    messages: list[str] = []
    mf.kernel(dm0=dm0)
    cycles = int(getattr(mf, "cycles", 0) or 0)
    second_order = False
    if not mf.converged:
        messages.append(
            f"SCF did not converge in {mf.max_cycle} cycles; retried with second-order SCF (Newton)."
        )
        second_order = True
        newton = mf.newton()
        newton_cycles = [0]

        user_cb = mf.callback

        def count(env: dict) -> None:
            newton_cycles[0] += 1
            if user_cb is not None:
                user_cb(env)

        newton.callback = count
        try:
            newton.kernel(mf.mo_coeff, mf.mo_occ)
            cycles += max(newton_cycles[0], int(getattr(newton, "cycles", 0) or 0))
            if newton.converged:
                mf = newton.undo_soscf()
                mf.converged = True
            else:
                mf = newton.undo_soscf()
                mf.converged = False
                messages.append("Second-order SCF did not converge either.")
        except Exception as exc:  # numerical breakdown in SOSCF: report, keep the first result
            messages.append(f"Second-order SCF failed: {exc}")
    mf.callback = None
    s = mol.spin / 2.0
    s2_ideal = s * (s + 1.0)
    if unrestricted:
        s2 = float(mf.spin_square()[0])
    else:
        s2 = s2_ideal
    return ScfOutcome(
        mf=mf,
        energy=float(mf.e_tot),
        converged=bool(mf.converged),
        cycles=cycles,
        second_order=second_order,
        s2=s2,
        s2_ideal=s2_ideal,
        restricted=not unrestricted,
        messages=messages,
    )


def internal_stability(mf) -> bool | None:
    """Internal stability of the converged SCF solution (``mf.stability``); None if it failed."""
    try:
        result = mf.stability(internal=True, external=False, return_status=True)
    except Exception:
        return None
    # (mo_internal, mo_external, stable_internal, stable_external)
    return bool(result[2])


@dataclass
class StabilityCheck:
    internal: bool | None
    #: RHF -> UHF / RKS -> UKS (spin-symmetry breaking); None when not run or not available.
    external: bool | None
    #: Why the external check is missing, when it was wanted but could not run.
    note: str | None = None


def stability_check(mf) -> StabilityCheck:
    """Internal stability, plus the external RHF->UHF / RKS->UKS check for restricted
    closed-shell solutions.

    PySCF 2.15 implements the external check for RHF and RKS (``rhf_external``, with the
    triplet response kernel of the functional) in ``mf.stability(external=True)``; for UHF/UKS
    the external direction would be UHF->GHF, which is not part of this screen. If the external
    check raises (for example a functional without a triplet response kernel), the internal
    check is repeated alone and ``note`` says why the external one is missing.
    """
    if is_unrestricted(mf):
        return StabilityCheck(internal_stability(mf), None)
    try:
        result = mf.stability(internal=True, external=True, return_status=True)
    except Exception as exc:
        return StabilityCheck(
            internal_stability(mf),
            None,
            "The external (restricted -> unrestricted) stability check is not available for this "
            f"method in PySCF: {type(exc).__name__}: {exc}",
        )
    return StabilityCheck(bool(result[2]), bool(result[3]))


# --------------------------------------------------------------------------------------------
# Orbital channels


OCCUPIED_THRESHOLD = 1e-8


@dataclass
class Channel:
    spin: str
    energies: np.ndarray
    occupations: np.ndarray
    coefficients: np.ndarray
    #: An orbital counts as occupied (for HOMO / LUMO and labels) above this occupation. PySCF
    #: occupations are integers, so any non-zero value counts; fractional (Fermi-smeared)
    #: occupations, as from GFN2-xTB, use half the orbital's capacity instead.
    occupied_threshold: float = OCCUPIED_THRESHOLD


def channels(mf) -> list[Channel]:
    """Orbital channels: one ``alpha`` channel for restricted, ``alpha`` and ``beta`` otherwise."""
    if is_unrestricted(mf):
        return [
            Channel("alpha", np.asarray(mf.mo_energy[0]), np.asarray(mf.mo_occ[0]), np.asarray(mf.mo_coeff[0])),
            Channel("beta", np.asarray(mf.mo_energy[1]), np.asarray(mf.mo_occ[1]), np.asarray(mf.mo_coeff[1])),
        ]
    return [Channel("alpha", np.asarray(mf.mo_energy), np.asarray(mf.mo_occ), np.asarray(mf.mo_coeff))]


def frontier_labels(channel: Channel) -> list[str]:
    """Labels relative to the channel's own HOMO: ``HOMO-1``, ``HOMO``, ``LUMO``, ``LUMO+1``..."""
    occ = np.flatnonzero(channel.occupations > channel.occupied_threshold)
    homo = int(occ.max()) if occ.size else -1
    labels = []
    for i in range(channel.energies.size):
        if i <= homo:
            k = homo - i
            labels.append("HOMO" if k == 0 else f"HOMO-{k}")
        else:
            k = i - homo - 1
            labels.append("LUMO" if k == 0 else f"LUMO+{k}")
    return labels


def orbitals_section(chans: list[Channel], labels: list[list[str]] | None = None) -> dict:
    """The ``orbitals`` section: per-channel energies, occupations, labels; HOMO, LUMO, gap."""
    if labels is None:
        labels = [frontier_labels(c) for c in chans]
    homo = lumo = None
    for c in chans:
        for i, (e, n) in enumerate(zip(c.energies, c.occupations)):
            if n > c.occupied_threshold:
                if homo is None or e > homo["energy_hartree"]:
                    homo = {"spin": c.spin, "index": i, "energy_hartree": float(e)}
            else:
                if lumo is None or e < lumo["energy_hartree"]:
                    lumo = {"spin": c.spin, "index": i, "energy_hartree": float(e)}
    gap = None
    if homo is not None and lumo is not None:
        from pyscf.data import nist

        gap = (lumo["energy_hartree"] - homo["energy_hartree"]) * nist.HARTREE2EV
    return {
        "channels": [
            {
                "spin": c.spin,
                "energies_hartree": [float(x) for x in c.energies],
                "occupations": [float(x) for x in c.occupations],
                "labels": list(lab),
            }
            for c, lab in zip(chans, labels)
        ],
        "homo": homo,
        "lumo": lumo,
        "gap_eV": None if gap is None else float(gap),
    }


def wavefunction(mol, chans: list[Channel]) -> dict:
    """Server-side wavefunction for later grid evaluation (not part of the ComputeResult)."""
    return {
        "mol": mol.dumps(),
        "spins": [c.spin for c in chans],
        "mo_coeff": [c.coefficients.tolist() for c in chans],
        "mo_occ": [c.occupations.tolist() for c in chans],
    }
