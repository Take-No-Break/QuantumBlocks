"""Free atoms: ground-state SCF for the ledger and Tier B atomic orbitals (ADR 0007, "Free atoms").

Atoms are always computed unrestricted (UKS or UHF) in the ground-state multiplicity that the
request passes in (taken by the client from data/elements/*.json).

Orbital labels: each atomic orbital gets the dominant atomic-orbital character, found from
``mol.ao_labels()`` and the Mulliken weights c_i (S c)_i summed per angular function (for
example all ``p_x`` basis functions). The principal quantum number is assigned by counting
within each angular-momentum channel in order of orbital energy, starting from the lowest
shell present in the basis (PySCF already starts after the ECP core, e.g. 4s for iodine): the
first (2l+1) orbitals of l character get n = n_min(l), the next (2l+1) get n_min(l) + 1, and
so on. This is a labelling heuristic; for virtual orbitals of a finite basis the labels name
the character, not a physical Rydberg state.
"""

from __future__ import annotations

import itertools
from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

from .methods import MethodSpec
from .scf import ScfOutcome, build_mol, internal_stability, run_scf

Progress = Callable[[dict], None]

_L_LETTERS = "spdfghi"


@dataclass
class AtomOutcome:
    symbol: str
    multiplicity: int
    scf: ScfOutcome
    mol: object
    warnings: list[str] = field(default_factory=list)

    @property
    def energy(self) -> float:
        return self.scf.energy


def run_atom(
    symbol: str,
    multiplicity: int,
    method: MethodSpec,
    *,
    charge: int = 0,
    progress: Progress | None = None,
    stage: str = "atoms",
    check_stability: bool = False,
) -> AtomOutcome:
    """UKS/UHF SCF of a free atom in the given multiplicity.

    The internal stability check of open-shell atoms is often noisy (degenerate partially
    filled shells), so an instability is reported as a warning only.
    """
    mol = build_mol([symbol], [[0.0, 0.0, 0.0]], method, charge=charge, spin=int(multiplicity) - 1)
    outcome = run_scf(mol, method, unrestricted=True, progress=progress, stage=stage)
    warnings: list[str] = []
    if check_stability and outcome.converged:
        outcome.stable = internal_stability(outcome.mf)
        if outcome.stable is False:
            warnings.append(
                f"{symbol} atom: the internal stability check reports an instability. For atoms with "
                "partially filled degenerate shells this check is often noisy; treated as a warning only."
            )
    return AtomOutcome(symbol, int(multiplicity), outcome, mol, warnings)


def _parse_ao_label(label: tuple) -> tuple[int, int, str]:
    """(n, l, m-label) from a PySCF ``ao_labels(fmt=False)`` entry like (0, 'O', '2p', 'x')."""
    nl = label[2]
    i = 0
    while i < len(nl) and nl[i].isdigit():
        i += 1
    n = int(nl[:i])
    l = _L_LETTERS.index(nl[i])
    return n, l, str(label[3])


def _assign(w: np.ndarray) -> tuple[int, ...]:
    """Distinct column for each row maximizing the summed weight (exhaustive up to f shells)."""
    rows, cols = w.shape
    if cols <= 7:
        return max(
            itertools.permutations(range(cols), rows),
            key=lambda perm: sum(w[i, j] for i, j in enumerate(perm)),
        )
    taken: set[int] = set()
    out = []
    for i in range(rows):  # greedy for g and higher shells
        j = max((j for j in range(cols) if j not in taken), key=lambda j: w[i, j])
        taken.add(j)
        out.append(j)
    return tuple(out)


def atomic_orbital_labels(mol, mo_coeff, mo_energy) -> list[str]:
    """Labels like ``1s``, ``2p_x``, ``3d_z^2`` for the orbitals of one spin channel of an atom."""
    ao = [_parse_ao_label(lab) for lab in mol.ao_labels(fmt=False)]
    s = mol.intor_symmetric("int1e_ovlp")
    c = np.asarray(mo_coeff)
    weights = c * (s @ c)  # Mulliken weights (nao, nmo); each column sums to 1
    keys = sorted({(l, m) for _, l, m in ao})
    key_index = {k: i for i, k in enumerate(keys)}
    n_min: dict[int, int] = {}
    for n, l, _ in ao:
        n_min[l] = min(n, n_min.get(l, n))
    member = np.zeros((len(ao), len(keys)))
    for row, (_, l, m) in enumerate(ao):
        member[row, key_index[(l, m)]] = 1.0
    per_key = weights.T @ member  # (nmo, nkeys)
    # Angular momentum of each orbital: the l with the largest summed weight.
    l_values = sorted(n_min)
    per_l = np.stack([per_key[:, [key_index[k] for k in keys if k[0] == l]].sum(axis=1) for l in l_values], axis=1)
    order = np.argsort(np.asarray(mo_energy), kind="stable")
    by_l: dict[int, list[int]] = {}
    for mo in order:
        by_l.setdefault(l_values[int(np.argmax(per_l[mo]))], []).append(int(mo))
    labels = [""] * c.shape[1]
    for l, mos in by_l.items():
        m_keys = [k for k in keys if k[0] == l]
        width = 2 * l + 1
        for shell, start in enumerate(range(0, len(mos), width)):
            group = mos[start : start + width]
            n = n_min[l] + shell
            # Within a shell, give each orbital a distinct m component (orbitals of a
            # degenerate set can be any rotation of the pure components).
            w = per_key[np.ix_(group, [key_index[k] for k in m_keys])]
            best = _assign(w)
            for mo, j in zip(group, best):
                m = m_keys[j][1]
                labels[mo] = f"{n}{_L_LETTERS[l]}" + (f"_{m}" if m else "")
    return labels
