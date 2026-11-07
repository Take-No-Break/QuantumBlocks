"""Periodic-table position, block, category and glyph electron counts.

Conventions (docs/decisions/0004-element-conventions.md):
- 18-column layout with Lu and Lr in group 3 and the f-block rows La-Yb and Ac-No
  (IUPAC provisional recommendation; the f rows have 14 members).
- Categories follow IUPAC collective names where one exists.
- Valence electrons depend on the block (see `glyph_counts`).
"""

from __future__ import annotations

from dataclasses import dataclass

from .configuration import Subshell

PERIOD_ENDS = [2, 10, 18, 36, 54, 86, 118]


@dataclass(frozen=True)
class Position:
    period: int
    group: int | None  # 1-18, None for the f-block rows
    block: str  # "s" | "p" | "d" | "f"
    f_row_index: int | None  # 0-13 within the lanthanoid/actinoid row of the table


def position(z: int) -> Position:
    start = 1
    for period, end in enumerate(PERIOD_ENDS, start=1):
        if z <= end:
            index = z - start
            size = end - start + 1
            break
        start = end + 1
    else:
        raise ValueError(f"Z={z} is outside periods 1-7")

    if size == 2:
        group = 1 if index == 0 else 18
        return Position(period, group, "s", None)
    if size == 8:
        group = index + 1 if index < 2 else index + 11
    elif size == 18:
        group = index + 1
    else:  # size 32
        if 2 <= index <= 15:
            return Position(period, None, "f", index - 2)
        group = index + 1 if index < 2 else index - 13
    block = "s" if group <= 2 else "d" if group <= 12 else "p"
    return Position(period, group, block, None)


def category(z: int, pos: Position) -> str:
    if z == 1:
        return "hydrogen"
    if 57 <= z <= 71:
        return "lanthanoid"
    if 89 <= z <= 103:
        return "actinoid"
    group = pos.group
    if group == 1:
        return "alkali-metal"
    if group == 2:
        return "alkaline-earth-metal"
    if group is not None and 3 <= group <= 12:
        return "transition-metal"
    if group == 17:
        return "halogen"
    if group == 18:
        return "noble-gas"
    return "p-block-element"


@dataclass(frozen=True)
class GlyphCounts:
    valence_electrons: int
    valence_capacity: int
    valence_subshells: list[str]
    inner_shells: list[dict[str, int]]
    outer_shell_n: int
    outer_shell_electrons: int


def glyph_counts(z: int, pos: Position, subshells: list[Subshell]) -> GlyphCounts:
    """Electron counts used by the glyph (SPEC 4.3).

    Valence electrons, with n = period:
    - s and p block: ns + np                     (capacity 8; 2 for H and He)
    - d block:       ns + np + (n-1)d            (capacity 18)
    - f block:       ns + np + (n-1)d + (n-2)f   (capacity 32)
    Inner shells: all other electrons, grouped by principal quantum number.
    """
    n = pos.period

    def is_valence(s: Subshell) -> bool:
        if s.n == n and s.l <= 1:
            return True
        if pos.block in ("d", "f") and s.n == n - 1 and s.l == 2:
            return True
        return pos.block == "f" and s.n == n - 2 and s.l == 3

    capacity = 2 if z <= 2 else {"s": 8, "p": 8, "d": 18, "f": 32}[pos.block]
    valence = [s for s in subshells if s.occupancy > 0 and is_valence(s)]
    inner: dict[int, int] = {}
    for s in subshells:
        if s.occupancy > 0 and not is_valence(s):
            inner[s.n] = inner.get(s.n, 0) + s.occupancy
    outer_n = max(s.n for s in subshells if s.occupancy > 0)
    return GlyphCounts(
        valence_electrons=sum(s.occupancy for s in valence),
        valence_capacity=capacity,
        valence_subshells=[s.label for s in valence],
        inner_shells=[{"n": k, "electrons": v} for k, v in sorted(inner.items())],
        outer_shell_n=outer_n,
        outer_shell_electrons=sum(s.occupancy for s in subshells if s.n == outer_n),
    )
