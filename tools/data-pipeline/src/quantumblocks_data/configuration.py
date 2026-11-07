"""Electron configurations: parsing, noble-gas notation, Madelung prediction, Hund's-rule assignment."""

from __future__ import annotations

import re
from dataclasses import dataclass

L_LETTERS = "spdfghik"
NOBLE_GASES = {2: "He", 10: "Ne", 18: "Ar", 36: "Kr", 54: "Xe", 86: "Rn", 118: "Og"}


def capacity(l: int) -> int:
    return 4 * l + 2


@dataclass(frozen=True)
class Subshell:
    n: int
    l: int
    occupancy: int

    @property
    def label(self) -> str:
        return f"{self.n}{L_LETTERS[self.l]}"

    @property
    def is_full(self) -> bool:
        return self.occupancy == capacity(self.l)


_SHELL = re.compile(r"^(\d+)([spdfghik])(\d*)$")
_CORE = re.compile(r"^\[(\w+)\]$")


def parse_shells(text: str, cores: dict[str, str]) -> list[Subshell]:
    """Parse NIST ASD "Ground Shells" text such as "[Ar].3d6.4s2" into subshells.

    `cores` maps core symbols used by NIST (for example "Ar") to their shell lists,
    as given in the notes of the NIST output file.
    """
    result: dict[tuple[int, int], int] = {}
    for part in text.split("."):
        core = _CORE.match(part)
        if core:
            for sub in parse_shells(cores[core.group(1)], cores):
                result[(sub.n, sub.l)] = sub.occupancy
            continue
        shell = _SHELL.match(part)
        if not shell:
            raise ValueError(f"cannot parse shell {part!r} in {text!r}")
        n, l = int(shell.group(1)), L_LETTERS.index(shell.group(2))
        occupancy = int(shell.group(3) or 1)
        if occupancy > capacity(l) or l >= n:
            raise ValueError(f"impossible shell {part!r} in {text!r}")
        result[(n, l)] = occupancy
    return [Subshell(n, l, occ) for (n, l), occ in sorted(result.items())]


def madelung(electrons: int) -> list[Subshell]:
    """Fill subshells in Madelung (n + l, then n) order. Used only where no source gives a configuration."""
    order = sorted(
        ((n, l) for n in range(1, 9) for l in range(0, min(n, 4))),
        key=lambda nl: (nl[0] + nl[1], nl[0]),
    )
    remaining = electrons
    filled: list[Subshell] = []
    for n, l in order:
        if remaining == 0:
            break
        occ = min(capacity(l), remaining)
        filled.append(Subshell(n, l, occ))
        remaining -= occ
    return sorted(filled, key=lambda s: (s.n, s.l))


def noble_gas_notation(subshells: list[Subshell], z: int) -> tuple[str | None, list[Subshell]]:
    """Split a configuration into the largest preceding noble-gas core and the remaining subshells."""
    occupied = {(s.n, s.l): s.occupancy for s in subshells}
    for core_z in sorted((cz for cz in NOBLE_GASES if cz < z), reverse=True):
        core = madelung(core_z)  # noble-gas cores are closed shells; Madelung order is exact for them
        if all(occupied.get((c.n, c.l)) == c.occupancy for c in core):
            core_keys = {(c.n, c.l) for c in core}
            rest = [s for s in subshells if (s.n, s.l) not in core_keys and s.occupancy > 0]
            return NOBLE_GASES[core_z], rest
    return None, [s for s in subshells if s.occupancy > 0]


def format_configuration(subshells: list[Subshell], z: int) -> str:
    core, rest = noble_gas_notation(subshells, z)
    parts = ([f"[{core}]"] if core else []) + [f"{s.label}{s.occupancy}" for s in rest]
    return " ".join(parts)


@dataclass(frozen=True)
class Electron:
    n: int
    l: int
    ml: int
    ms: float


def assign_electrons(subshells: list[Subshell], target_two_s: int | None) -> tuple[list[Electron], str]:
    """Place electrons in (n, l, ml, ms) spin-orbitals.

    Within each subshell, Hund's first rule is applied: spin-up electrons fill ml = +l ... -l first,
    then spin-down electrons in the same order. If the source term symbol gives a smaller total spin
    than this (for example Ce, whose 4f 5d 6s2 ground level is a singlet), unpaired electrons in the
    open subshells listed last are flipped to spin-down until M_S equals S. Returns the electrons and
    the method label.
    """
    electrons: list[Electron] = []
    for sub in subshells:
        orbitals = list(range(sub.l, -sub.l - 1, -1))
        for i in range(sub.occupancy):
            ml = orbitals[i % len(orbitals)]
            ms = 0.5 if i < len(orbitals) else -0.5
            electrons.append(Electron(sub.n, sub.l, ml, ms))

    hund_two_s = round(2 * sum(e.ms for e in electrons))
    if target_two_s is None or target_two_s == hund_two_s:
        return electrons, "hund"
    if target_two_s > hund_two_s or (hund_two_s - target_two_s) % 2:
        raise ValueError(f"term spin 2S={target_two_s} is not reachable from configuration (Hund 2S={hund_two_s})")

    flips = (hund_two_s - target_two_s) // 2
    paired = {(e.n, e.l, e.ml) for e in electrons if e.ms < 0}
    for index in range(len(electrons) - 1, -1, -1):
        if flips == 0:
            break
        e = electrons[index]
        if e.ms > 0 and (e.n, e.l, e.ml) not in paired:
            electrons[index] = Electron(e.n, e.l, e.ml, -0.5)
            flips -= 1
    return electrons, "hund-adjusted-to-term"


def unpaired_electrons(subshells: list[Subshell]) -> int:
    """Number of singly occupied spatial orbitals when each subshell follows Hund's first rule."""
    return sum(min(s.occupancy, capacity(s.l) - s.occupancy) for s in subshells)


REAL_ORBITAL_LABELS = {
    0: {0: "s"},
    1: {-1: "p_y", 0: "p_z", 1: "p_x"},
    2: {-2: "d_xy", -1: "d_yz", 0: "d_z2", 1: "d_xz", 2: "d_x2-y2"},
    3: {
        -3: "f_y(3x2-y2)",
        -2: "f_xyz",
        -1: "f_yz2",
        0: "f_z3",
        1: "f_xz2",
        2: "f_z(x2-y2)",
        3: "f_x(x2-3y2)",
    },
}
