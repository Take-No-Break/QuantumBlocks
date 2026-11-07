"""Parser for the NUBASE2020 table (nubase_4.mas20.txt, fixed-width format given in its header)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from .numbers import concise_uncertainty, parse_decimal

# Half-life units in seconds. Year-based units use the tropical year, 1 y = 365.2422 d.
# NUBASE2020 section 2.3 is reported to adopt the tropical year; the exact constant was not
# read from the paper (see docs/decisions/0004-element-conventions.md).
SECONDS_PER_YEAR = 365.2422 * 86400
TIME_UNITS = {
    "ys": 1e-24, "zs": 1e-21, "as": 1e-18, "fs": 1e-15, "ps": 1e-12, "ns": 1e-9, "us": 1e-6, "ms": 1e-3,
    "s": 1.0, "m": 60.0, "h": 3600.0, "d": 86400.0,
    "y": SECONDS_PER_YEAR, "ky": 1e3 * SECONDS_PER_YEAR, "My": 1e6 * SECONDS_PER_YEAR,
    "Gy": 1e9 * SECONDS_PER_YEAR, "Ty": 1e12 * SECONDS_PER_YEAR, "Py": 1e15 * SECONDS_PER_YEAR,
    "Ey": 1e18 * SECONDS_PER_YEAR, "Zy": 1e21 * SECONDS_PER_YEAR, "Yy": 1e24 * SECONDS_PER_YEAR,
}

STATE_KINDS = {
    "": "ground", "m": "isomer", "n": "isomer", "x": "isomer",
    "p": "level", "q": "level", "r": "resonance", "i": "isobaric-analog-state", "j": "isobaric-analog-state",
}


def _col(line: str, start: int, end: int) -> str:
    """1-based inclusive column slice, as in the file header."""
    return line[start - 1 : end].strip()


@dataclass
class Measured:
    value: float
    uncertainty: float | None
    status: str  # "measured" | "systematics"


def _measured(value_text: str, unc_text: str) -> Measured | None:
    if not value_text:
        return None
    systematics = "#" in value_text or "#" in unc_text
    value = parse_decimal(value_text.replace("#", ""))
    unc_clean = unc_text.replace("#", "")
    uncertainty = parse_decimal(unc_clean) if re.fullmatch(r"[0-9.]+", unc_clean) else None
    return Measured(value, uncertainty, "systematics" if systematics else "measured")


@dataclass
class HalfLife:
    kind: str  # "stable" | "radioactive" | "particle-unstable" | "unknown"
    value: float | None = None
    unit: str | None = None
    relation: str = "="
    uncertainty: float | None = None
    uncertainty_text: str | None = None
    status: str | None = None
    seconds: float | None = None


def _half_life(t_text: str, unit: str, dt_text: str) -> HalfLife:
    if t_text == "stbl":
        return HalfLife("stable")
    if t_text == "p-unst":
        return HalfLife("particle-unstable")
    if not t_text:
        return HalfLife("unknown")
    relation = "="
    if t_text[0] in "<>~":
        relation, t_text = t_text[0], t_text[1:]
    status = "systematics" if "#" in t_text else "measured"
    value = parse_decimal(t_text.replace("#", ""))
    if unit not in TIME_UNITS:
        raise ValueError(f"unknown half-life unit {unit!r}")
    uncertainty = parse_decimal(dt_text) if re.fullmatch(r"[0-9.]+", dt_text) else None
    return HalfLife(
        kind="radioactive",
        value=value,
        unit=unit,
        relation=relation,
        uncertainty=uncertainty,
        uncertainty_text=dt_text or None,
        status=status,
        seconds=float(f"{value * TIME_UNITS[unit]:.6g}"),
    )


@dataclass
class DecayMode:
    raw: str
    mode: str | None
    relation: str | None  # "=", "~", "<", ">" or None (intensity not given)
    intensity_percent: float | None
    uncertainty_percent: float | None
    questionable: bool
    systematics: bool = False
    note: str | None = None  # e.g. "[gs=0,m=100]": branching split between ground state and isomer


_MODE = re.compile(r"^([^\s=~<>?]+)\s*(.*)$")
_REST = re.compile(
    r"^(=|~|<|>)?\s*(\?)?\s*([0-9.]+(?:e[+-]?\d+)?)?(#)?\s*([0-9.]+|[+-][0-9.]+[+-][0-9.]+)?\s*(\[[^\]]*\])?\s*$"
)


def _decay_mode(token: str) -> DecayMode:
    raw = token.strip()
    head = _MODE.match(raw)
    rest = _REST.match(head.group(2)) if head else None
    if not head or not rest:
        return DecayMode(raw, None, None, None, None, False)
    value_text, unc_text = rest.group(3), rest.group(5)
    uncertainty = None
    if value_text and unc_text:
        if unc_text.isdigit():
            uncertainty = concise_uncertainty(value_text, unc_text)
        elif re.fullmatch(r"[0-9.]+", unc_text):
            uncertainty = parse_decimal(unc_text)
        # asymmetric uncertainties such as "+18-8" stay in `raw` only
    return DecayMode(
        raw=raw,
        mode=head.group(1),
        relation=rest.group(1),
        intensity_percent=parse_decimal(value_text) if value_text else None,
        uncertainty_percent=uncertainty,
        questionable=rest.group(2) is not None,
        systematics=rest.group(4) is not None,
        note=rest.group(6),
    )


@dataclass
class NuclearState:
    a: int
    z: int
    state_index: int
    state_label: str
    kind: str
    mass_excess_keV: Measured | None
    excitation_keV: Measured | None
    half_life: HalfLife
    spin_parity: str | None
    discovery_year: int | None
    decay_modes: list[DecayMode] = field(default_factory=list)
    abundance_percent: float | None = None
    abundance_uncertainty_percent: float | None = None
    ordering_uncertain: bool = False
    reported_non_existent: bool = False


def parse(text: str) -> list[NuclearState]:
    states: list[NuclearState] = []
    for line in text.splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        a = int(_col(line, 1, 3))
        zi = _col(line, 5, 8)
        z, index = int(zi[:3]), int(zi[3])
        label = _col(line, 17, 17)
        modes: list[DecayMode] = []
        abundance = abundance_unc = None
        br = _col(line, 120, 209)
        for token in filter(None, (t.strip() for t in br.split(";"))):
            if token.startswith("IS="):
                parts = token[3:].split()
                abundance = parse_decimal(parts[0])
                abundance_unc = concise_uncertainty(parts[0], parts[1]) if len(parts) > 1 else None
            else:
                modes.append(_decay_mode(token))
        excitation_text = _col(line, 43, 54)
        # NUBASE marks some formerly reported isomers as "non-exist" in the excitation-energy column.
        non_existent = excitation_text == "non-exist"
        discovery = _col(line, 115, 118)
        jpi = _col(line, 89, 102)
        states.append(
            NuclearState(
                a=a,
                z=z,
                state_index=index,
                state_label=label,
                kind=STATE_KINDS[label],
                mass_excess_keV=_measured(_col(line, 19, 31), _col(line, 32, 42)),
                excitation_keV=None if non_existent else _measured(excitation_text, _col(line, 55, 65)),
                half_life=_half_life(_col(line, 70, 78), _col(line, 79, 80), _col(line, 82, 88)),
                spin_parity=jpi or None,
                discovery_year=int(discovery) if discovery.isdigit() else None,
                decay_modes=modes,
                abundance_percent=abundance,
                abundance_uncertainty_percent=abundance_unc,
                ordering_uncertain=_col(line, 68, 68) == "*",
                reported_non_existent=non_existent,
            )
        )
    return states
