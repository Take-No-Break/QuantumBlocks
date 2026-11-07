"""Number parsing shared by the source parsers."""

from __future__ import annotations

import re
from decimal import Decimal

_DECIMAL = re.compile(r"^[+-]?(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$")


def parse_decimal(text: str) -> float:
    """Parse a plain decimal number (optionally with exponent)."""
    if not _DECIMAL.match(text):
        raise ValueError(f"not a decimal number: {text!r}")
    return float(text)


def concise_uncertainty(value_text: str, digits: str) -> float:
    """Convert the concise notation used by CIAAW and NUBASE into an absolute uncertainty.

    "99.9855" with digits "78" means 99.9855(78), i.e. an uncertainty of 0.0078.
    "2.1e-5" with digits "3" means (2.1 +/- 0.3) x 10^-5.
    """
    match = _DECIMAL.match(value_text)
    if not match or not digits.isdigit():
        raise ValueError(f"cannot apply uncertainty {digits!r} to {value_text!r}")
    decimals = len(match.group(2) or "")
    exponent = int(match.group(3) or 0)
    return float(Decimal(int(digits)).scaleb(exponent - decimals))
