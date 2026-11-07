"""Parser for the NIST ASD ionization-energy CSV output."""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass

from .numbers import parse_decimal

# NIST brackets: "[ ]" = interpolation, extrapolation or other semi-empirical procedure;
# "( )" = ab initio calculation or otherwise not derived from evaluated experimental data.
# (NIST ASD ionization energies help page, read 2026-11-07.)
BRACKET_STATUS = {"": "measured", "[": "semi-empirical", "(": "theoretical"}


@dataclass(frozen=True)
class IonizationRow:
    z: int
    charge: int
    symbol: str
    name: str
    ground_shells: str
    ground_configuration: str
    ground_level: str
    ionized_level: str
    energy_eV: float | None
    status: str | None
    uncertainty_eV: float | None
    references: str


def _cell(text: str) -> str:
    # NIST writes every cell as ="value" so that spreadsheets keep it as text.
    if text.startswith('="') and text.endswith('"'):
        return text[2:-1]
    return text


def parse(text: str) -> tuple[list[IonizationRow], dict[str, str]]:
    """Return the data rows and the core designations from the notes, e.g. {"Ar": "1s2.2s2.2p6.3s2.3p6"}."""
    lines = text.splitlines()
    header_index = next(i for i, line in enumerate(lines) if line.startswith("At. num"))
    reader = csv.reader(io.StringIO("\n".join(lines[header_index:])))
    # Footnote markers such as "(a)" differ between queries; drop them before comparing.
    header = [re.sub(r" \([a-z]\)", "", _cell(h)) for h in next(reader)]
    expected = ["At. num", "Sp. Name", "Ion Charge", "El. Name", "Isoel. Seq.", "Ground Shells",
                "Ground Config.", "Ground Level", "Ionized Level", "Prefix", "Ionization Energy (eV)",
                "Suffix", "Uncertainty (eV)", "References"]
    if header[: len(expected)] != expected:
        raise ValueError(f"unexpected NIST header: {header}")

    rows: list[IonizationRow] = []
    for raw in reader:
        cells = [_cell(c) for c in raw]
        if not cells or not cells[0].isdigit():
            continue
        prefix, value, suffix = cells[9], cells[10], cells[11]
        if (prefix, suffix) not in {("", ""), ("[", "]"), ("(", ")")}:
            raise ValueError(f"unexpected bracket {prefix!r}{suffix!r} in row {cells[:3]}")
        rows.append(
            IonizationRow(
                z=int(cells[0]),
                charge=int(cells[2]),
                symbol=cells[1].split(" ")[0],
                name=cells[3],
                ground_shells=cells[5],
                ground_configuration=cells[6],
                ground_level=cells[7],
                ionized_level=cells[8],
                energy_eV=parse_decimal(value) if value else None,
                status=BRACKET_STATUS[prefix] if value else None,
                uncertainty_eV=parse_decimal(cells[12]) if cells[12] else None,
                references=cells[13],
            )
        )

    cores: dict[str, str] = {}
    for line in lines:
        match = re.match(r"^\s*\[(\w+)\] = ([0-9spdf.]+)\s*$", line)
        if match:
            cores[match.group(1)] = match.group(2)
    return rows, cores
