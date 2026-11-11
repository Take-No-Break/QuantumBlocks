"""Stability report (ADR 0007, "Stability report")."""

from __future__ import annotations

from quantumblocks_compute.stability import SMALL_GAP_EV, SPIN_CONTAMINATION_THRESHOLD, stability_report


def test_clean_minimum() -> None:
    r = stability_report(
        binding_kj=-900.0,
        optimized=True,
        fragments_initial=1,
        fragments_final=1,
        imaginary_count=0,
        gap_ev=9.0,
        s2=0.0,
        s2_ideal=0.0,
        scf_stable=True,
        ledger_closure_ok=True,
    )
    assert r["bound"] is True
    assert r["survives_optimization"] is True
    assert r["minimum"] == "minimum"
    assert r["imaginary_count"] == 0
    assert r["gap_eV"] == 9.0
    assert r["warnings"] == []


def test_not_computed_items_are_null() -> None:
    r = stability_report()
    assert r["bound"] is None
    assert r["survives_optimization"] is None
    assert r["minimum"] == "not-computed"
    assert r["imaginary_count"] is None


def test_unbound_and_saddle() -> None:
    r = stability_report(binding_kj=12.0, imaginary_count=2)
    assert r["bound"] is False
    assert r["minimum"] == "saddle"
    assert any("2 imaginary frequencies" in w for w in r["warnings"])


def test_dissociation_and_extra_fragments() -> None:
    r = stability_report(optimized=True, dissociated=True, fragments_initial=4, fragments_final=2)
    assert r["survives_optimization"] is False
    assert any("fell apart" in w for w in r["warnings"])
    r = stability_report(optimized=True, fragments_initial=1, fragments_final=2)
    assert r["survives_optimization"] is False
    assert any("2 separate fragments" in w for w in r["warnings"])


def test_scf_warnings() -> None:
    r = stability_report(scf_converged=False)
    assert any("SCF not converged" in w for w in r["warnings"])
    r = stability_report(scf_stable=False, restricted=False, gap_ev=5.0)
    assert any("Internal instability" in w for w in r["warnings"])
    assert not any("multireference" in w for w in r["warnings"])


def test_spin_contamination_threshold() -> None:
    assert SPIN_CONTAMINATION_THRESHOLD == 0.1
    ok = stability_report(s2=0.75 + 0.09, s2_ideal=0.75, restricted=False)
    bad = stability_report(s2=0.75 + 0.11, s2_ideal=0.75, restricted=False)
    assert not any("spin contamination" in w for w in ok["warnings"])
    assert any("spin contamination" in w for w in bad["warnings"])
    assert bad["spin"] == {"s2": 0.86, "s2_ideal": 0.75}


def test_multireference_screening() -> None:
    small_gap = stability_report(gap_ev=SMALL_GAP_EV / 2)
    unstable_restricted = stability_report(scf_stable=False, restricted=True, gap_ev=5.0)
    for r in (small_gap, unstable_restricted):
        assert any("multireference" in w for w in r["warnings"])


def test_ledger_closure_failure_and_extra_warnings() -> None:
    r = stability_report(ledger_closure_ok=False, extra_warnings=["atom check noisy"])
    assert any("closure check failed" in w for w in r["warnings"])
    assert r["warnings"][-1] == "atom check noisy"


def test_frequencies_at_a_non_stationary_geometry_do_not_classify() -> None:
    r = stability_report(imaginary_count=1, stationary=False)
    assert r["minimum"] == "not-computed"
    assert r["imaginary_count"] == 1  # the count is still reported
    assert not any("imaginary frequenc" in w for w in r["warnings"])
    assert any("non-stationary geometry" in w for w in r["warnings"])
    assert stability_report(imaginary_count=1, stationary=True)["minimum"] == "saddle"
    assert stability_report(imaginary_count=0, stationary=True)["minimum"] == "minimum"


def test_external_instability_of_a_restricted_solution_is_multireference() -> None:
    r = stability_report(scf_stable=True, scf_stable_external=False, restricted=True, gap_ev=12.0)
    assert any("External instability" in w for w in r["warnings"])
    assert any("multireference" in w for w in r["warnings"])
    clean = stability_report(scf_stable=True, scf_stable_external=True, restricted=True, gap_ev=12.0)
    assert clean["warnings"] == []


def test_complex_that_starts_as_several_fragments() -> None:
    # A hydrogen-bonded dimer: two fragments before and after is not a warning.
    kept = stability_report(optimized=True, fragments_initial=2, fragments_final=2)
    assert kept["survives_optimization"] is True
    assert kept["warnings"] == []
    split = stability_report(optimized=True, fragments_initial=2, fragments_final=3)
    assert split["survives_optimization"] is False
    assert any("3 separate fragments (against 2 at the start)" in w for w in split["warnings"])
