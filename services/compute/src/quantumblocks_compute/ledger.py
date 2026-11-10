"""Computed energy ledger (ADR 0007, "Computed energy ledger"; docs/SPEC.md §4.5).

Process: free neutral atoms in their ground states -> the molecule as computed, with the same
method and basis throughout. Entries (kJ/mol, negative = energy released):

- ``electronic``: E(molecule) - sum E(atoms)
- ``zero-point``: + ZPE of the molecule (when frequencies were computed)
- ``thermal-298``: thermal correction to H(298.15 K) of the molecule beyond its ZPE, minus that
  of the free atoms (5/2 RT each: translation of an ideal gas); when frequencies were computed

The total is computed independently as (E_mol + ZPE + H_thermal) - sum (E_atom + 5/2 RT) in
Hartree and converted once; the closure check compares it with the sum of the entries.
There are no per-bond entries: a split of a computed total over bonds is not unique.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

CLOSURE_TOLERANCE_KJ = 1e-6


def hartree_kj_per_mol() -> float:
    from pyscf.data import nist

    return float(nist.HARTREE2J * nist.AVOGADRO / 1000.0)


def rt_hartree(temperature: float) -> float:
    """R*T in Hartree (per particle k_B*T), with PySCF's CODATA constants."""
    from pyscf.data import nist

    return float(nist.BOLTZMANN * temperature / nist.HARTREE2J)


@dataclass(frozen=True)
class AtomEnergy:
    symbol: str
    multiplicity: int
    energy_hartree: float


def build_ledger(
    molecule_energy_hartree: float,
    atoms: Sequence[AtomEnergy],
    *,
    charge: int = 0,
    zpe_hartree: float | None = None,
    thermal_beyond_zpe_hartree: float | None = None,
    temperature: float = 298.15,
) -> dict:
    """The ``ledger`` section. ``atoms`` has one entry per atom of the molecule (repeats allowed)."""
    to_kj = hartree_kj_per_mol()
    e_atoms = sum(a.energy_hartree for a in atoms)
    electronic_detail = (
        "E(molecule) - sum E(free atoms): electronic binding energy; negative means energy is released."
    )
    if charge:
        electronic_detail += (
            f" The molecule has charge {charge:+d}: this entry includes the energy of adding or "
            "removing electrons, because the free atoms are neutral (no per-atom ionization is computed)."
        )
    entries = [
        {
            "kind": "electronic",
            "value_kJ": (molecule_energy_hartree - e_atoms) * to_kj,
            "detail": electronic_detail,
        }
    ]
    zpe = 0.0
    thermal = 0.0
    atoms_thermal = 0.0
    if zpe_hartree is not None:
        zpe = float(zpe_hartree)
        entries.append(
            {
                "kind": "zero-point",
                "value_kJ": zpe * to_kj,
                "detail": "Zero-point vibrational energy of the molecule (harmonic).",
            }
        )
    if thermal_beyond_zpe_hartree is not None:
        thermal = float(thermal_beyond_zpe_hartree)
        atoms_thermal = len(atoms) * 2.5 * rt_hartree(temperature)
        entries.append(
            {
                "kind": "thermal-298",
                "value_kJ": (thermal - atoms_thermal) * to_kj,
                "detail": (
                    f"Thermal correction to the enthalpy at {temperature:.2f} K beyond the ZPE "
                    "(translation, rotation, vibration; rigid rotor, harmonic oscillator) minus "
                    "5/2 RT for each free atom."
                ),
            }
        )
    # Independent total: final state minus initial state, summed in Hartree, converted once.
    final_state = molecule_energy_hartree + zpe + thermal
    initial_state = sum(a.energy_hartree for a in atoms) + atoms_thermal
    total = (final_state - initial_state) * to_kj
    entry_sum = sum(e["value_kJ"] for e in entries)
    closure = total - entry_sum
    return {
        "entries": entries,
        "total_kJ": total,
        "closure_error_kJ": closure,
        "closure_ok": abs(closure) <= CLOSURE_TOLERANCE_KJ,
        "atoms": [
            {"symbol": a.symbol, "multiplicity": int(a.multiplicity), "energy_hartree": float(a.energy_hartree)}
            for a in atoms
        ],
    }


def binding_energy_kj(ledger: dict) -> float:
    """Electronic + zero-point entries (kJ/mol): the stability report's "bound" criterion."""
    return sum(e["value_kJ"] for e in ledger["entries"] if e["kind"] in ("electronic", "zero-point"))
