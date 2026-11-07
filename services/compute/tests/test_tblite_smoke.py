"""Smoke test for Tier B' (GFN2-xTB via tblite). Skipped where tblite is not installed (Windows)."""

import math

import numpy as np
import pytest

tblite_interface = pytest.importorskip("tblite.interface")


def test_gfn2_h2_singlepoint_runs() -> None:
    numbers = np.array([1, 1])
    positions_bohr = np.array([[0.0, 0.0, 0.0], [0.0, 0.0, 1.4]])
    calc = tblite_interface.Calculator("GFN2-xTB", numbers, positions_bohr)
    calc.set("verbosity", 0)
    energy = calc.singlepoint().get("energy")
    assert math.isfinite(energy)
    assert energy < 0.0
