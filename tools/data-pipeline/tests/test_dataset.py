"""Checks on the generated dataset: reference values, SPEC Phase 1 acceptance, determinism."""

import json
from pathlib import Path

import pytest

from quantumblocks_data import nist
from quantumblocks_data.__main__ import DATA_DIR, SOURCES_DIR, check
from quantumblocks_data.build import load_lock, render
from quantumblocks_data.configuration import parse_shells


@pytest.fixture(scope="module")
def rendered():
    return render(SOURCES_DIR)


@pytest.fixture(scope="module")
def elements(rendered):
    return [json.loads(v) for k, v in sorted(rendered.items()) if k.startswith("elements/")]


def test_committed_data_matches_sources():
    """data/ must be exactly what the pipeline produces (no hand edits)."""
    assert check(DATA_DIR) == 0


def test_build_is_deterministic(rendered):
    assert render(SOURCES_DIR) == rendered


def test_source_hashes_are_enforced(tmp_path):
    for path in SOURCES_DIR.iterdir():
        (tmp_path / path.name).write_bytes(path.read_bytes())
    target = tmp_path / "ciaaw_abridged_atomic_weights.html"
    target.write_bytes(target.read_bytes() + b" ")
    with pytest.raises(RuntimeError, match="sha256"):
        load_lock(tmp_path)


def test_configurations_match_nist_for_every_element_nist_covers(elements):
    """SPEC 10, Phase 1: configurations match NIST for all elements NIST covers."""
    rows, cores = nist.parse((SOURCES_DIR / "nist_asd_ionization_energies.csv").read_text(encoding="utf-8"))
    neutral = {r.z: r for r in rows if r.charge == 0}
    for e in elements:
        z = e["Z"]
        if z not in neutral:
            assert e["ground_state"]["status"] == "predicted"
            continue
        expected = [(s.n, s.l, s.occupancy) for s in parse_shells(neutral[z].ground_shells, cores)]
        actual = [(s["n"], s["l"], s["occupancy"]) for s in e["ground_state"]["subshells"]]
        assert actual == expected, e["symbol"]
        assert e["ground_state"]["source"] == "nist-asd"


@pytest.mark.parametrize(
    ("symbol", "configuration"),
    [
        ("Cr", "[Ar] 3d5 4s1"),
        ("Cu", "[Ar] 3d10 4s1"),
        ("Pd", "[Kr] 4d10"),
        ("La", "[Xe] 5d1 6s2"),
        ("Gd", "[Xe] 4f7 5d1 6s2"),
        ("Pt", "[Xe] 4f14 5d9 6s1"),
        ("Th", "[Rn] 6d2 7s2"),
        ("Lr", "[Rn] 5f14 7s2 7p1"),
    ],
)
def test_known_anomalous_configurations(elements, symbol, configuration):
    element = next(e for e in elements if e["symbol"] == symbol)
    assert element["ground_state"]["configuration"] == configuration


def test_term_and_hund_spin_agree_except_documented_cases(elements):
    adjusted = [e["symbol"] for e in elements if e["ground_state"]["electron_assignment"] != "hund"]
    assert adjusted == ["Ce"]


def test_every_value_has_provenance(elements):
    """SPEC 10, Phase 1: every value has provenance."""
    manifest = json.loads((DATA_DIR / "manifest.json").read_text(encoding="utf-8"))
    known = set(manifest["datasets"]) | set(manifest["methods"])
    for e in elements:
        assert set(e["provenance"]["sources"]) <= known
        assert e["standard_atomic_weight"]["source"] in known
        assert e["ground_state"]["source"] in known
        assert all(o["zeff"]["method"] in known for o in e["orbitals"])
        for ie in e["energies"]["ionization_eV"]:
            assert ie["status"] in manifest["status_values"]
        assert e["isotopes"]["source"] in known and e["isotopes"]["mass_source"] in known
        assert e["covalent_radius_pm"]["source"] in known
        if "electron_affinity_eV" in e["energies"]:
            assert e["energies"]["electron_affinity_eV"]["method"] in known
            assert e["energies"]["electron_affinity_eV"]["status"] in manifest["status_values"]
        assert len(e["provenance"]["sources"]) == len(set(e["provenance"]["sources"]))


def test_stable_isotopes_exist_exactly_for_z_1_to_82_except_tc_and_pm(elements):
    with_stable = [e["Z"] for e in elements if e["isotopes"]["has_stable_isotope"]]
    assert with_stable == [z for z in range(1, 83) if z not in (43, 61)]


def test_natural_abundances_sum_to_100_percent(elements):
    for e in elements:
        total = sum(n["natural_abundance_percent"]["value"] for n in e["isotopes"]["nuclides"]
                    if "natural_abundance_percent" in n)
        total += sum(x["natural_abundance_percent"]["value"] for n in e["isotopes"]["nuclides"]
                     for x in n["excited_states"] if "natural_abundance_percent" in x)
        if total:
            assert total == pytest.approx(100, abs=0.05), e["symbol"]


def test_first_ionization_energies(elements):
    first = {e["symbol"]: ie["value"] for e in elements for ie in e["energies"]["ionization_eV"] if ie["stage"] == 1}
    assert len(first) == 108
    assert first["H"] == pytest.approx(13.598, abs=1e-3)
    assert first["He"] == pytest.approx(24.587, abs=1e-3)
    assert max(first, key=first.get) == "He"
    assert min(first, key=first.get) == "Cs"


def test_iron_has_all_26_successive_ionization_energies(elements):
    fe = elements[25]
    stages = [ie["stage"] for ie in fe["energies"]["ionization_eV"]]
    assert stages == list(range(1, 27))


def test_representative_nuclides(rendered):
    index = {e["symbol"]: e for e in json.loads(rendered["elements.json"])["elements"]}
    assert all("representative_nuclide" in e for e in index.values())
    fe = index["Fe"]["representative_nuclide"]
    assert (fe["nuclide"], fe["basis"], fe["binding_energy_per_nucleon_keV"]["value"]) == ("56Fe", "most-abundant", 8790.3563)
    assert (index["H"]["representative_nuclide"]["nuclide"], index["U"]["representative_nuclide"]["nuclide"]) == ("1H", "238U")
    # No natural isotope: the longest-lived nuclide with a measured half-life.
    assert index["Tc"]["representative_nuclide"]["nuclide"] == "97Tc"
    assert index["Pm"]["representative_nuclide"]["basis"] == "longest-lived"
    # Superheavy values are AME2020 estimates and keep that status.
    assert index["Og"]["representative_nuclide"]["binding_energy_per_nucleon_keV"]["status"] == "systematics"
    assert index["Fm"]["representative_nuclide"]["binding_energy_per_nucleon_keV"]["status"] == "measured"
