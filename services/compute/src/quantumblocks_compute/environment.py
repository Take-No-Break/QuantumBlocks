"""Report which compute tiers are available on this machine."""

from __future__ import annotations

import importlib.metadata
import platform
import sys
from dataclasses import dataclass


@dataclass(frozen=True)
class TierStatus:
    tier: str
    package: str
    version: str | None

    @property
    def available(self) -> bool:
        return self.version is not None


def _version(package: str) -> str | None:
    try:
        return importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        return None


def tier_status() -> list[TierStatus]:
    """Installed packages for each compute tier (B: PySCF, B': tblite / GFN2-xTB)."""
    return [
        TierStatus("B", "pyscf", _version("pyscf")),
        TierStatus("B'", "tblite", _version("tblite")),
    ]


def main() -> None:
    print(f"Python {sys.version.split()[0]} on {platform.system()} {platform.machine()}")
    for status in tier_status():
        state = status.version if status.available else "not installed"
        print(f"Tier {status.tier:<2} {status.package:<7} {state}")


if __name__ == "__main__":
    main()
