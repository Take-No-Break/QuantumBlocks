"""Parser for the AME2020 atomic mass table (mass_1.mas20.txt).

Fortran format from the file header:
a1,i3,i5,i5,i5,1x,a3,a4,1x,f14.6,f12.6,f13.5,1x,f10.5,1x,a2,f13.5,f11.5,1x,i3,1x,f13.6,f12.6
A "#" in place of the decimal point marks an estimated (non-experimental) value.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal


@dataclass(frozen=True)
class AtomicMass:
    a: int
    z: int
    value_u: float
    uncertainty_u: float
    status: str  # "measured" | "systematics"


def _number(text: str) -> tuple[Decimal, bool]:
    text = text.strip()
    estimated = "#" in text
    return Decimal(text.replace("#", ".")), estimated


def parse(text: str) -> dict[tuple[int, int], AtomicMass]:
    lines = text.splitlines()
    start = next(i for i, line in enumerate(lines) if "(micro-u)" in line) + 1
    masses: dict[tuple[int, int], AtomicMass] = {}
    for line in lines[start:]:
        if len(line) < 130 or not line[9:19].strip():
            continue
        z = int(line[9:14])
        a = int(line[14:19])
        integer_part = int(line[106:109])
        fraction, est_value = _number(line[110:123])
        uncertainty, est_unc = _number(line[123:135])
        micro_u = Decimal(integer_part) * Decimal(10**6) + fraction
        masses[(a, z)] = AtomicMass(
            a=a,
            z=z,
            value_u=float(micro_u / Decimal(10**6)),
            uncertainty_u=float(uncertainty / Decimal(10**6)),
            status="systematics" if est_value or est_unc else "measured",
        )
    return masses
