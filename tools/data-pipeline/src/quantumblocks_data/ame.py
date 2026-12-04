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
    # AME's binding energy per nucleon B/A (keV), from atomic masses; None where AME gives none.
    binding_per_nucleon_keV: float | None = None
    binding_per_nucleon_uncertainty_keV: float | None = None
    binding_status: str | None = None  # "measured" | "systematics"


def _number(text: str) -> tuple[Decimal, bool]:
    text = text.strip()
    estimated = "#" in text
    return Decimal(text.replace("#", ".")), estimated


def parse(text: str) -> dict[tuple[int, int], AtomicMass]:
    lines = text.splitlines()
    start = next(i for i, line in enumerate(lines) if "(micro-u)" in line) + 1
    masses: dict[tuple[int, int], AtomicMass] = {}
    for raw in lines[start:]:
        # Estimated entries ("#") are written shorter, without trailing columns: pad to the full
        # record width instead of skipping them (they were skipped before 2026-11-24).
        line = raw.ljust(135)
        if not raw.strip() or not line[9:19].strip() or not line[106:123].strip():
            continue
        z = int(line[9:14])
        a = int(line[14:19])
        integer_part = int(line[106:109])
        fraction, est_value = _number(line[110:123])
        uncertainty, est_unc = _number(line[123:135])
        micro_u = Decimal(integer_part) * Decimal(10**6) + fraction
        # f13.5 and f10.5 at columns 55-67 and 69-78 (0-based slices 54:67 and 68:78).
        be_text, be_unc_text = line[54:67].strip(), line[68:78].strip()
        binding: tuple[Decimal, bool] | None = None
        binding_unc: tuple[Decimal, bool] | None = None
        if be_text and be_text != "*":
            binding = _number(be_text)
            binding_unc = _number(be_unc_text)
        masses[(a, z)] = AtomicMass(
            a=a,
            z=z,
            value_u=float(micro_u / Decimal(10**6)),
            uncertainty_u=float(uncertainty / Decimal(10**6)),
            status="systematics" if est_value or est_unc else "measured",
            binding_per_nucleon_keV=None if binding is None else float(binding[0]),
            binding_per_nucleon_uncertainty_keV=None if binding_unc is None else float(binding_unc[0]),
            binding_status=None
            if binding is None
            else ("systematics" if binding[1] or (binding_unc is not None and binding_unc[1]) else "measured"),
        )
    return masses
