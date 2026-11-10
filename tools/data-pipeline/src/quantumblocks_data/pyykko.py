"""Pyykkö covalent radii, read from the mendeleev package database (SQLite).

Only the three Pyykkö columns are read. The database holds many other columns (several derived from the
CRC Handbook); they are never queried, so they cannot reach the generated data.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from pathlib import Path

COLUMNS = ("covalent_radius_pyykko", "covalent_radius_pyykko_double", "covalent_radius_pyykko_triple")


@dataclass(frozen=True)
class CovalentRadii:
    z: int
    symbol: str
    single: float | None
    double: float | None
    triple: float | None


def _pm(value: float | None) -> float | None:
    """Round to 0.1 pm: the database stores e.g. 115.99999999999999 for 116."""
    return None if value is None else round(float(value), 1)


def parse(path: Path) -> dict[int, CovalentRadii]:
    # Read-only and immutable: opening the pinned file must never modify it.
    connection = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro&immutable=1", uri=True)
    try:
        rows = connection.execute(
            f"SELECT atomic_number, symbol, {', '.join(COLUMNS)} FROM elements ORDER BY atomic_number"
        ).fetchall()
    finally:
        connection.close()
    return {z: CovalentRadii(z, symbol, _pm(s), _pm(d), _pm(t)) for z, symbol, s, d, t in rows}
