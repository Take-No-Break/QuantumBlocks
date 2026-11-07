"""Tier A orbitals: closed forms, and agreement with the shared TS/Python test vectors."""

import json
import math
from pathlib import Path

import pytest

from quantumblocks_compute.tier_a import mean_radius, psi, radial, shared_test_vectors

VECTORS = Path(__file__).resolve().parents[3] / "packages" / "core" / "test-vectors" / "tier-a-orbitals.json"


def test_hydrogen_closed_forms() -> None:
    assert psi(1, 0, 0, 1.0, 0, 0, 0) == pytest.approx(1 / math.sqrt(math.pi), rel=1e-12)
    assert radial(2, 1, 1.0, 1.3) == pytest.approx(1.3 * math.exp(-0.65) / (2 * math.sqrt(6)), rel=1e-12)
    r = math.hypot(0.4, 0.2, 1.1)
    assert psi(2, 1, 0, 1.0, 0.4, 0.2, 1.1) == pytest.approx(1.1 * math.exp(-r / 2) / (4 * math.sqrt(2 * math.pi)), rel=1e-12)
    assert psi(2, 1, 1, 1.0, 1, 0, 0) > 0


def test_mean_radius_matches_numerical_integral() -> None:
    n, l, zeff = 4, 3, 2.5
    steps, end = 40000, 60 * mean_radius(n, l, zeff)
    h = end / steps
    total = sum(radial(n, l, zeff, (i + 0.5) * h) ** 2 * ((i + 0.5) * h) ** 3 for i in range(steps)) * h
    assert total == pytest.approx(mean_radius(n, l, zeff), rel=1e-6)


def test_shared_vectors_are_current() -> None:
    """The committed vector file must equal what this implementation produces."""
    stored = json.loads(VECTORS.read_text(encoding="utf-8"))
    fresh = shared_test_vectors()
    assert len(stored["cases"]) == len(fresh["cases"])
    for a, b in zip(stored["cases"], fresh["cases"], strict=True):
        assert a["psi"] == pytest.approx(b["psi"], rel=stored["relative_tolerance"], abs=1e-300)
        assert a["radial"] == pytest.approx(b["radial"], rel=stored["relative_tolerance"], abs=1e-300)
