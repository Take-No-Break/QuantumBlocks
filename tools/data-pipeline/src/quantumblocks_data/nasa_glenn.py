"""Parser for the NASA Glenn thermodynamic database (CEA `thermo.inp`, 9-coefficient format).

Record layout (B. J. McBride, M. J. Zehe, S. Gordon, NASA/TP-2002-211556, appendix on the data format;
column numbers are 1-based and were checked against the file itself):

Record 1   cols 1-18   species name; cols 19-80 comments (data sources)
Record 2   cols 1-2    number of temperature intervals (I2)
           cols 4-9    reference-date code, e.g. "g 8/97", "j 3/82", "tpis89" (letters = compilation)
           cols 11-50  elemental formula, five pairs (A2 symbol, F6.2 count); electrons appear as
                       element "E": a cation has "E -1.00", an anion "E 1.00"
           col  52     phase: 0 gas, nonzero condensed
           cols 53-65  molar mass, g/mol
           cols 66-80  enthalpy of formation at 298.15 K, J/mol (assigned enthalpy for some reactants)
Record 3   cols 1-22   temperature range (one such line per interval, each followed by two
                       coefficient lines); cols 66-80 H(298.15 K) - H(0 K), J/mol
A species with zero intervals has a single record 3 and no coefficient lines.

The species before the line "END PRODUCTS" are products (gases first, then condensed phases);
the species after it are reactants only.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

_ELEMENT = re.compile(r"^[A-Z][A-Za-z]?$")

# Reference-code letters (header of thermo.inp). TRC ("n") and Barin ("bar") are proprietary
# compilations: records taken from them are parsed but never used for derived values.
EXCLUDED_COMPILATIONS = {"n": "TRC Thermodynamic Tables", "bar": "Barin, Thermochemical Data of Pure Substances"}


@dataclass(frozen=True)
class Species:
    name: str
    comment: str
    reference_code: str
    compilation: str  # letters of the reference code: g, j, tpis, coda, srd, n, bar, ...
    elements: dict[str, float] = field(hash=False)  # NASA symbols, upper case (e.g. "CL"); "E" = electrons
    phase: int
    molar_mass: float
    dfh298_J: float
    h298_minus_h0_J: float | None  # None when the field is blank
    section: str  # "products" | "reactants"
    line: int  # 1-based line number of record 1

    @property
    def excluded(self) -> bool:
        return self.compilation in EXCLUDED_COMPILATIONS

    @property
    def charge(self) -> int:
        return -round(self.elements.get("E", 0.0))


def compilation_of(code: str) -> str:
    """Letters of a reference-date code: "g 8/97" -> "g", "tpis89" -> "tpis", "bar89" -> "bar"."""
    match = re.match(r"^([a-z]+)", code.strip())
    if not match:
        raise ValueError(f"reference code without letters: {code!r}")
    return match.group(1)


def _float(text: str) -> float:
    return float(text.strip().replace("D", "E"))


def _formula(text: str) -> dict[str, float]:
    elements: dict[str, float] = {}
    for i in range(0, 40, 8):
        symbol, count = text[i : i + 2].strip(), text[i + 2 : i + 8].strip()
        if not symbol:
            if count and float(count) != 0:
                raise ValueError(f"count without element in formula {text!r}")
            continue
        if not _ELEMENT.match(symbol):
            raise ValueError(f"bad element symbol {symbol!r} in formula {text!r}")
        value = float(count)
        if value != 0:
            elements[symbol] = elements.get(symbol, 0.0) + value
    return elements


def parse(text: str) -> list[Species]:
    lines = text.replace("\r\n", "\n").split("\n")
    i = 0
    while lines[i].strip() != "thermo":
        i += 1
    i += 2  # "thermo" and the line with the default temperature ranges
    section = "products"
    species: list[Species] = []
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.startswith("!"):
            i += 1
            continue
        if line.startswith("END PRODUCTS"):
            section = "reactants"
            i += 1
            continue
        if line.startswith("END REACTANTS"):
            break
        record2 = lines[i + 1].ljust(80)
        intervals = int(record2[0:2])
        code = record2[3:9]
        h_values = []
        for k in range(max(intervals, 1)):
            record3 = lines[i + 2 + 3 * k].ljust(80)
            field_text = record3[65:80].strip()
            h_values.append(_float(field_text) if field_text else None)
        if intervals and len(set(h_values)) != 1:
            raise ValueError(f"line {i + 1}: H298-H0 differs between temperature intervals: {h_values}")
        species.append(
            Species(
                name=line[:18].strip(),
                comment=line[18:].strip(),
                reference_code=code.strip(),
                compilation=compilation_of(code),
                elements=_formula(record2[10:50]),
                phase=int(record2[51]),
                molar_mass=_float(record2[52:65]),
                dfh298_J=_float(record2[65:80]),
                h298_minus_h0_J=h_values[0],
                section=section,
                line=i + 1,
            )
        )
        i += 2 + 3 * intervals if intervals else 3
    return species


def gas_products(species: list[Species]) -> dict[str, Species]:
    """Gas-phase species of the products section, by NASA name (names are unique there)."""
    gases: dict[str, Species] = {}
    for s in species:
        if s.section == "products" and s.phase == 0:
            if s.name in gases:
                raise ValueError(f"duplicate gas species {s.name}")
            gases[s.name] = s
    return gases
