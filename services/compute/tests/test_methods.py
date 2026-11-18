"""Method catalog (ADR 0007, "Methods")."""

from __future__ import annotations

import json

import pytest

from quantumblocks_compute import methods


def test_catalog_has_the_adr_methods_in_order() -> None:
    ids = [m["id"] for m in methods.catalog()]
    assert ids == ["hf/def2-svp", "b3lyp/def2-svp", "b3lyp/def2-tzvp", "b3lyp-x2c/dyall-v2z", "hf-x2c/dyall-v2z", "gfn2-xtb"]
    assert methods.DEFAULT_METHOD == "b3lyp/def2-svp"


def test_catalog_entries_are_complete_and_json_serializable() -> None:
    catalog = methods.catalog()
    json.dumps(catalog, allow_nan=False)
    tiers = {m["id"]: m["tier"] for m in catalog}
    assert tiers == {
        "hf/def2-svp": "B",
        "b3lyp/def2-svp": "B",
        "b3lyp/def2-tzvp": "B",
        "b3lyp-x2c/dyall-v2z": "C",
        "hf-x2c/dyall-v2z": "C",
        "gfn2-xtb": "B'",
    }
    for m in catalog:
        assert m["label"] and m["label"].isascii()  # English labels
        assert m["description"]
        assert m["validation"]
        assert m["citations"]
        assert m["elements"]["max_z"] == (118 if m["tier"] == "C" else 86)
        assert isinstance(m["available"], bool)
        assert (m["reason"] is None) == m["available"]


def test_every_citation_is_verified_and_has_a_doi() -> None:
    for m in methods.catalog():
        for c in m["citations"]:
            assert c["verification"].startswith(("checked against Crossref", "generated with basis_set_exchange"))
            assert c["doi"] and c["doi"].startswith("10.")
            assert c["text"]


def test_citations_per_method() -> None:
    keys = {m["id"]: [c["key"] for c in m["citations"]] for m in methods.catalog()}
    assert keys["hf/def2-svp"] == ["pyscf", "def2"]
    assert keys["b3lyp/def2-svp"] == ["pyscf", "def2", "b3lyp-becke", "b3lyp-lyp"]
    assert keys["b3lyp/def2-tzvp"] == keys["b3lyp/def2-svp"]
    assert keys["gfn2-xtb"] == ["gfn2-xtb"]
    texts = " ".join(c.text for c in (methods.PYSCF, methods.DEF2, methods.BECKE_1993, methods.LYP_1988, methods.GFN2))
    for fragment in (
        "J. Chem. Phys. 153, 024109 (2020)",
        "Phys. Chem. Chem. Phys. 7, 3297 (2005)",
        "J. Chem. Phys. 98, 5648 (1993)",
        "Phys. Rev. B 37, 785 (1988)",
        "J. Chem. Theory Comput. 15, 1652 (2019)",
    ):
        assert fragment in texts


@pytest.mark.parametrize("method_id", ["b3lyp/def2-svp", "b3lyp/def2-tzvp"])
def test_validation_text_states_the_enforced_tolerances(method_id: str) -> None:
    text = methods.get_method(method_id).validation
    tol = methods.REFERENCE_TOLERANCES[method_id]
    assert f"±{tol['bond_angstrom']:g} Å" in text
    assert f"±{tol['angle_deg']:g}°" in text
    assert f"±{tol['d0_kj_per_mol']:g} kJ/mol" in text
    if tol["harmonic_frequency_relative"] is not None:
        assert f"±{tol['harmonic_frequency_relative'] * 100:g} %" in text
    else:
        assert "frequenc" not in text
    for name in tol["geometry_molecules"]:
        assert name in text


def test_unvalidated_methods_say_so() -> None:
    assert "Not validated" in methods.get_method("hf/def2-svp").validation
    assert "Not validated" in methods.get_method("gfn2-xtb").validation


def test_unknown_method_is_a_value_error() -> None:
    with pytest.raises(ValueError, match="unknown method"):
        methods.get_method("mp2/cc-pvdz")


def test_xtb_availability_follows_tblite() -> None:
    assert methods.is_available("gfn2-xtb") == methods.tblite_available()
    assert methods.is_available("b3lyp/def2-svp") is True


def test_element_support() -> None:
    m = "b3lyp/def2-svp"
    for symbol in ("H", "C", "Fe", "I", "La", "Hf", "Rn"):
        assert methods.element_supported(symbol, m), symbol
    # Lanthanides Ce-Lu have no def2 basis in PySCF; Fr (Z = 87) is above the limit; Xx is no element.
    for symbol in ("Ce", "Lu", "Fr", "Xx", ""):
        assert not methods.element_supported(symbol, m), symbol
    assert methods.unsupported_elements(["C", "Ce", "Xx", "Ce"], m) == ["Ce", "Xx"]
    assert methods.element_supported("Ce", "gfn2-xtb")  # GFN2-xTB is parametrized for Z <= 86
    assert len(methods.supported_atomic_numbers(m)) == 86 - 14


def test_ecp_assignment_for_heavy_elements() -> None:
    assert not methods.uses_ecp("Kr")  # Z = 36
    assert methods.uses_ecp("Rb")  # Z = 37
    assert methods.ecp_for(["H", "I", "Xe", "I"], "def2-svp") == {"I": "def2-svp", "Xe": "def2-svp"}
    assert methods.ecp_for(["C", "O"], "def2-tzvp") == {}


def test_method_reference_section() -> None:
    ref = methods.method_reference("b3lyp/def2-tzvp")
    assert set(ref) == {"id", "label", "tier", "citations"}
    assert ref["label"] == "B3LYP / def2-TZVP"
