"""Parse NIST ASD level designations such as "5D<4>", "1S0", "4S*<3/2>" or "<5/2>"."""

from __future__ import annotations

import re
from dataclasses import dataclass
from fractions import Fraction

L_TERM_LETTERS = "SPDFGHIKLMNOQRTUV"  # spectroscopic L letters (J is skipped)

_LS = re.compile(r"^(\d+)([SPDFGHIKLMNOQRTUV])(\*)?(?:<(\d+(?:/2)?)>|(\d+(?:/2)?))?$")
_JJ = re.compile(r"^\((\d+(?:/2)?),(\d+(?:/2)?)\)(\*)?(?:<(\d+(?:/2)?)>|(\d+(?:/2)?))$")
_J_ONLY = re.compile(r"^<?(\d+(?:/2)?)>?$")


@dataclass(frozen=True)
class Term:
    raw: str
    coupling: str  # "LS" | "jj" | "J-only"
    multiplicity: int | None
    L: int | None
    parity: str | None  # "even" | "odd" | None (not given)
    J: Fraction | None

    @property
    def two_s(self) -> int | None:
        return None if self.multiplicity is None else self.multiplicity - 1

    def symbol(self) -> str | None:
        """Plain-text term symbol, for example "5D4", "4S3/2" or "2P°1/2" (° marks odd parity)."""
        if self.L is None or self.multiplicity is None:
            return None
        odd = "°" if self.parity == "odd" else ""
        j = "" if self.J is None else str(self.J)
        return f"{self.multiplicity}{L_TERM_LETTERS[self.L]}{odd}{j}"


def parse_level(text: str) -> Term:
    raw = text.strip()
    ls = _LS.match(raw)
    if ls:
        j_text = ls.group(4) or ls.group(5)
        return Term(
            raw=raw,
            coupling="LS",
            multiplicity=int(ls.group(1)),
            L=L_TERM_LETTERS.index(ls.group(2)),
            parity="odd" if ls.group(3) else "even",
            J=Fraction(j_text) if j_text else None,
        )
    jj = _JJ.match(raw)
    if jj:
        # jj coupling (e.g. Pb "(1/2,1/2)0"): no total S or L is defined.
        return Term(raw=raw, coupling="jj", multiplicity=None, L=None,
                    parity="odd" if jj.group(3) else "even", J=Fraction(jj.group(4) or jj.group(5)))
    j_only = _J_ONLY.match(raw)
    if j_only:
        return Term(raw=raw, coupling="J-only", multiplicity=None, L=None, parity=None, J=Fraction(j_only.group(1)))
    raise ValueError(f"cannot parse level designation {raw!r}")
