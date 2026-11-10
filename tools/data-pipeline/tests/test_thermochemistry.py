"""NASA Glenn parser, 0 K thermochemistry and Pyykko radii, checked against independent reference values."""

import json
import re
from pathlib import Path

import pytest

from quantumblocks_data import nasa_glenn, nist, pyykko, thermochemistry
from quantumblocks_data.__main__ import SOURCES_DIR
from quantumblocks_data.build import render

EV = thermochemistry.EV_IN_KJ_PER_MOL


@pytest.fixture(scope="module")
def species():
    return nasa_glenn.parse((SOURCES_DIR / "nasa_glenn_thermo.inp").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def gases(species):
    return nasa_glenn.gas_products(species)


@pytest.fixture(scope="module")
def rendered():
    return render(SOURCES_DIR)


@pytest.fixture(scope="module")
def thermo(rendered):
    return json.loads(rendered["thermochemistry.json"])


# --- parser -----------------------------------------------------------------------------------------


def test_electron_record(gases):
    e = gases["e-"]
    assert e.elements == {"E": 1.0}
    assert e.charge == -1
    assert (e.dfh298_J, e.h298_minus_h0_J) == (0.0, 6197.428)
    assert e.molar_mass == pytest.approx(0.000548579903)
    assert (e.reference_code, e.compilation, e.phase) == ("g12/98", "g", 0)


def test_ion_and_molecule_records(gases):
    na_plus = gases["Na+"]
    assert na_plus.elements == {"NA": 1.0, "E": -1.0} and na_plus.charge == 1
    assert (na_plus.dfh298_J, na_plus.h298_minus_h0_J) == (609542.928, 6197.428)
    cl_minus = gases["CL-"]
    assert cl_minus.elements == {"CL": 1.0, "E": 1.0} and cl_minus.charge == -1
    assert cl_minus.dfh298_J == -233957.972
    water = gases["H2O"]
    assert water.elements == {"H": 2.0, "O": 1.0}
    assert (water.dfh298_J, water.h298_minus_h0_J, water.molar_mass) == (-241826.0, 9904.092, 18.01528)
    assert (water.reference_code, water.compilation) == ("g 8/89", "g")
    assert gases["SiF4"].elements == {"SI": 1.0, "F": 4.0}


def test_sections_and_excluded_compilations(species, gases):
    assert {s.section for s in species} == {"products", "reactants"}
    assert gases["GeH4"].compilation == "bar" and gases["GeH4"].excluded
    assert gases["C4H8,1-butene"].compilation == "n" and gases["C4H8,1-butene"].excluded
    assert nasa_glenn.compilation_of("tpis89") == "tpis"
    assert not gases["HCL"].excluded


def test_excluded_records_are_never_used(thermo, gases):
    used = [s["nasa_name"] for s in thermo["species"]] + [m["nasa_name"] for m in thermo["molecules"]]
    assert used and not [name for name in used if gases[name].excluded]


# --- convention checks against NIST ionization energies ---------------------------------------------


@pytest.mark.parametrize("symbol", ["Na", "K"])
def test_ionization_energy_reproduces_nist(gases, symbol):
    """The thermal-electron convention must reproduce NIST ASD first ionization energies (0 K)."""
    rows, _ = nist.parse((SOURCES_DIR / "nist_asd_ionization_energies.csv").read_text(encoding="utf-8"))
    nist_eV = next(r.energy_eV for r in rows if r.symbol == symbol and r.charge == 0)
    assert thermochemistry.ionization_energy_kJ(gases, symbol) == pytest.approx(nist_eV * EV, abs=0.2)


def test_ionization_energy_of_sodium_value(gases):
    assert thermochemistry.ionization_energy_kJ(gases, "Na") == pytest.approx(495.85, abs=0.2)


# --- electron affinities -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("symbol", "reference_eV"),
    # T. Andersen, H. K. Haugen, H. Hotop, Binding energies in atomic negative ions: III,
    # J. Phys. Chem. Ref. Data 28, 1511 (1999).
    [("Cl", 3.6127), ("F", 3.4011), ("O", 1.4611), ("H", 0.7542)],
)
def test_electron_affinities_match_andersen_1999(thermo, symbol, reference_eV):
    ea = {a["symbol"]: a["value_eV"] for a in thermo["electron_affinities"]}
    assert ea[symbol] == pytest.approx(reference_eV, abs=0.01)


def test_electron_affinities_are_written_to_element_files(rendered, thermo):
    by_symbol = {a["symbol"]: a for a in thermo["electron_affinities"]}
    for name, content in rendered.items():
        if not name.startswith("elements/"):
            continue
        element = json.loads(content)
        ea = element["energies"].get("electron_affinity_eV")
        if element["symbol"] in by_symbol:
            assert ea == {"value": by_symbol[element["symbol"]]["value_eV"], "status": "derived",
                          "method": "nasa-glenn-thermo"}
            assert "nasa-glenn-thermo" in element["provenance"]["sources"]
        else:
            assert ea is None


def test_atomic_anion_symbol(gases):
    assert thermochemistry.atomic_anion_symbol(gases["CL-"]) == "CL"
    assert thermochemistry.atomic_anion_symbol(gases["D-"]) == "D"
    for name in ["D2-", "O2-", "OH-", "CL", "Na+", "e-"]:
        assert thermochemistry.atomic_anion_symbol(gases[name]) is None, name


def test_skipped_anions_are_atomic(thermo, gases):
    """Only atomic anions X- can give an electron affinity; molecular anions such as D2- must not be listed."""
    anions = [s["anion"] for s in thermo["skipped"] if "anion" in s]
    assert "D-" in anions
    for name in anions:
        nuclei = {k: v for k, v in gases[name].elements.items() if k != "E"}
        assert gases[name].charge == -1 and list(nuclei.values()) == [1.0], name


# --- atomization and bond energies --------------------------------------------------------------------


def test_dissociation_energy_of_h2(thermo):
    # Reference: D0(H2) = 36118.07 cm^-1 = 432.07 kJ/mol, J. Liu et al., J. Chem. Phys. 130, 174306 (2009).
    h2 = next(m for m in thermo["molecules"] if m["id"] == "H2")
    assert h2["atomization_energy_0K_kJ"] == pytest.approx(432.07, abs=0.5)


def test_required_bond_types_are_present(thermo):
    have = {(b["a"], b["b"], b["order"]) for b in thermo["bond_energies"]}
    required = ["H-H", "O=O", "N#N", "F-F", "Cl-Cl", "Br-Br", "I-I", "F-H", "Cl-H", "Br-H", "H-I", "H-O",
                "C-H", "H-N", "H-S", "H-P", "H-Si", "C#O", "C=O", "C-C", "C=C", "C#C", "C-O", "N=O", "N-N",
                "O-O", "C-F", "C-Cl", "F-Si", "B-F", "F-S", "O=S", "C#N", "H-Li", "Cl-Na", "F-Li"]
    signs = {"-": 1, "=": 2, "#": 3}
    for label in required:
        a, sign, b = re.match(r"^([A-Z][a-z]?)([-=#])([A-Z][a-z]?)$", label).groups()
        assert (a, b, signs[sign]) in have, label
    # C-N needs CH3NH2, which the NASA file does not contain: it must be logged, not silently missing.
    assert any(s.get("bond") == "C-N" and s["molecule"] == "CH3NH2" for s in thermo["skipped"])


def test_bond_list_has_no_duplicates_and_derivations_use_earlier_bonds(thermo):
    sign = {1: "-", 2: "=", 3: "#"}
    seen: set[str] = set()
    molecules = {m["id"]: m for m in thermo["molecules"]}
    for b in thermo["bond_energies"]:
        label = f"{b['a']}{sign[b['order']]}{b['b']}"
        assert b["a"] <= b["b"], label
        assert label not in seen, f"duplicate bond {label}"
        used = re.findall(r"E\(([^)]+)\)", b["derivation"])
        assert set(used) <= seen, f"{label} uses bonds not derived before it: {set(used) - seen}"
        molecule = molecules[b["derived_from"]]
        assert f"D0({molecule['id']})" in b["derivation"]
        lewis = {f"{x['a']}{sign[x['order']]}{x['b']}" for x in molecule["bonds"]}
        assert lewis == set(used) | {label}
        seen.add(label)


def test_bond_energies_are_reproducible_from_the_file(thermo):
    """value = (D0 - sum of the other bonds, as stored) / count, within rounding."""
    sign = {1: "-", 2: "=", 3: "#"}
    values = {}
    molecules = {m["id"]: m for m in thermo["molecules"]}
    for b in thermo["bond_energies"]:
        label = f"{b['a']}{sign[b['order']]}{b['b']}"
        molecule = molecules[b["derived_from"]]
        rest, count = 0.0, 0
        for x in molecule["bonds"]:
            other = f"{x['a']}{sign[x['order']]}{x['b']}"
            if other == label:
                count = x["count"]
            else:
                rest += x["count"] * values[other]
        assert b["value_kJ"] == pytest.approx((molecule["atomization_energy_0K_kJ"] - rest) / count, abs=0.051)
        values[label] = b["value_kJ"]


def test_atomization_energies_are_reproducible_from_the_file(thermo):
    he = next(s for s in thermo["species"] if s["nasa_name"] == "e-")["h298_minus_h0_kJ"]
    atoms = {s["symbol"]: s for s in thermo["species"] if s.get("symbol") and s["charge"] == 0}
    for m in thermo["molecules"]:
        d0 = sum(n * (atoms[sym]["dfH298_kJ"] - atoms[sym]["h298_minus_h0_kJ"]) for sym, n in m["elements"].items())
        d0 -= m["dfH298_kJ"] - m["h298_minus_h0_kJ"]
        assert m["atomization_energy_0K_kJ"] == pytest.approx(d0, abs=0.0006), m["id"]
    for a in thermo["electron_affinities"]:
        x = atoms[a["symbol"]]
        x_minus = next(s for s in thermo["species"] if s["nasa_name"] == a["anion_nasa_name"])
        value = (x["dfH298_kJ"] - x["h298_minus_h0_kJ"]) - (x_minus["dfH298_kJ"] - x_minus["h298_minus_h0_kJ"] + he)
        assert a["value_eV"] == pytest.approx(value / EV, abs=0.00006), a["symbol"]


def test_hill_formula():
    assert thermochemistry.hill_formula({"C": 1, "H": 4, "O": 1}) == "CH4O"
    assert thermochemistry.hill_formula({"H": 2, "O": 1}) == "H2O"
    assert thermochemistry.hill_formula({"Cl": 1, "Na": 1}) == "ClNa"
    assert thermochemistry.hill_formula({"C": 1, "Cl": 4}) == "CCl4"


# --- covalent radii -------------------------------------------------------------------------------------


def test_only_the_pyykko_columns_are_read():
    assert pyykko.COLUMNS == (
        "covalent_radius_pyykko",
        "covalent_radius_pyykko_double",
        "covalent_radius_pyykko_triple",
    )


@pytest.mark.parametrize(
    ("z", "single", "double", "triple"),
    [(6, 75.0, 67.0, 60.0), (1, 32.0, None, None), (8, 63.0, 57.0, 53.0), (14, 116.0, 107.0, 102.0)],
)
def test_pyykko_radii_spot_checks(z, single, double, triple):
    r = pyykko.parse(SOURCES_DIR / "mendeleev_elements.db")[z]
    assert (r.single, r.double, r.triple) == (single, double, triple)


def test_every_element_has_a_single_bond_radius(rendered):
    elements = [json.loads(v) for k, v in rendered.items() if k.startswith("elements/")]
    assert len(elements) == 118
    for e in elements:
        assert e["covalent_radius_pm"]["single"] > 0
        assert e["covalent_radius_pm"]["source"] == "pyykko-radii"


def test_reading_the_database_does_not_modify_it():
    path = SOURCES_DIR / "mendeleev_elements.db"
    before = path.read_bytes()
    pyykko.parse(path)
    assert path.read_bytes() == before
    assert not Path(str(path) + "-journal").exists()
