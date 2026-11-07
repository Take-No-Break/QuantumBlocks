"""Parser for the CIAAW standard and abridged atomic weight tables (HTML)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from html.parser import HTMLParser

from .numbers import concise_uncertainty, parse_decimal


class _TableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: list[list[str]] = []
        self._row: list[str] | None = None
        self._cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "tr":
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []

    def handle_endtag(self, tag: str) -> None:
        if tag in ("td", "th") and self._row is not None and self._cell is not None:
            self._row.append(re.sub(r"\s+", " ", "".join(self._cell)).strip())
            self._cell = None
        elif tag == "tr" and self._row is not None:
            self.rows.append(self._row)
            self._row = None

    def handle_data(self, data: str) -> None:
        if self._cell is not None:
            self._cell.append(data)


@dataclass(frozen=True)
class AtomicWeight:
    z: int
    symbol: str
    name: str
    kind: str  # "value" | "interval" | "none"
    value: float | None = None
    uncertainty: float | None = None
    lower: float | None = None
    upper: float | None = None
    text: str = ""
    notes: list[str] = field(default_factory=list)


_VALUE = re.compile(r"^([0-9.]+)\((\d+)\)$")
_PLUS_MINUS = re.compile(r"^([0-9.]+)±([0-9.]+)$")
_INTERVAL = re.compile(r"^\[([0-9.]+), ?([0-9.]+)\]$")


def parse(html: str) -> dict[int, AtomicWeight]:
    parser = _TableParser()
    parser.feed(html)
    result: dict[int, AtomicWeight] = {}
    for row in parser.rows:
        if len(row) < 4 or not row[0].isdigit():
            continue
        z, symbol, name, weight = int(row[0]), row[1], row[2], row[3]
        notes = [n for n in " ".join(row[4:]).split() if n in ("g", "m", "r")]
        compact = weight.replace(" ", "").replace(" ", "")
        if compact in ("—", "-", ""):
            item = AtomicWeight(z, symbol, name, "none", text=weight, notes=notes)
        elif match := _VALUE.match(compact):
            item = AtomicWeight(
                z, symbol, name, "value",
                value=parse_decimal(match.group(1)),
                uncertainty=concise_uncertainty(match.group(1), match.group(2)),
                text=weight, notes=notes,
            )
        elif match := _PLUS_MINUS.match(compact):
            item = AtomicWeight(
                z, symbol, name, "value",
                value=parse_decimal(match.group(1)), uncertainty=parse_decimal(match.group(2)),
                text=weight, notes=notes,
            )
        elif match := _INTERVAL.match(compact):
            item = AtomicWeight(
                z, symbol, name, "interval",
                lower=parse_decimal(match.group(1)), upper=parse_decimal(match.group(2)),
                text=weight, notes=notes,
            )
        elif re.fullmatch(r"[0-9.]+", compact):
            item = AtomicWeight(z, symbol, name, "value", value=parse_decimal(compact), text=weight, notes=notes)
        else:
            raise ValueError(f"cannot parse CIAAW atomic weight {weight!r} for Z={z}")
        result[z] = item
    return result
