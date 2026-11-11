"""SPEC §10 Phase 4 acceptance: computed results against NIST CCCBDB (ADR 0007, "Validation").

Reference data: NIST Computational Chemistry Comparison and Benchmark Database, NIST Standard
Reference Database 101, Release 22 (May 2022), ed. R. D. Johnson III, doi:10.18434/T47C7Z.
Read from the CCCBDB pages on 2026-11-10. The values are used for these tests only.

Pages and tables (CAS number in the URL):

- Geometries: https://cccbdb.nist.gov/expgeom2x.asp?casno=<CAS>&charge=0, table
  "Internal coordinates"; bond lengths to 4 decimals from the table "Atom - Atom Distances (Å)"
  on the same page.
- Atomization energies at 0 K: https://cccbdb.nist.gov/ea2x.asp, table "Experimental
  Atomization Energies" (kJ mol-1), column 0 K. The page shows the species selected by the
  preceding https://cccbdb.nist.gov/exp2x.asp?casno=<CAS>&charge=0 request in the same session.
- Harmonic frequencies: https://cccbdb.nist.gov/exp2x.asp?casno=<CAS>&charge=0, table
  "Vibrational levels (cm-1)", column "harmonic".

Tolerances (ADR 0007) are the numbers in ``methods.REFERENCE_TOLERANCES``, which also generate
the validation summary shown with each method; ``test_tolerances_match_adr`` pins them to the ADR.
"""

from __future__ import annotations

import functools

import numpy as np
import pytest

from quantumblocks_compute import scf
from quantumblocks_compute.chemistry import angle_deg, distance
from quantumblocks_compute.methods import REFERENCE_TOLERANCES
from quantumblocks_compute.runner import run_job

TZVP = "b3lyp/def2-tzvp"
SVP = "b3lyp/def2-svp"

#: Ground-state multiplicities of the free atoms, as the client passes them from data/elements.
ATOM_MULTIPLICITIES = {"H": 2, "He": 1, "C": 3, "N": 4, "O": 3, "F": 2}

# --------------------------------------------------------------------------------------------
# CCCBDB reference values

EXPGEOM = "https://cccbdb.nist.gov/expgeom2x.asp?casno={cas}&charge=0"
EXP = "https://cccbdb.nist.gov/exp2x.asp?casno={cas}&charge=0"

CAS = {
    "H2": "1333740",
    "N2": "7727379",
    "CO": "630080",
    "HF": "7664393",
    "H2O": "7732185",
    "NH3": "7664417",
    "CH4": "74828",
    "CO2": "124389",
}

#: Experimental geometries: (kind, atom indices, value). Indices refer to START below.
#: Source: EXPGEOM page of each molecule, tables "Internal coordinates" and
#: "Atom - Atom Distances (Å)".
REFERENCE_GEOMETRY = {
    "H2": [("bond", (0, 1), 0.7414)],  # rHH re, ref 1979HUB/HER
    "N2": [("bond", (0, 1), 1.0977)],  # rNN re, ref 1979HUB/HER
    "CO": [("bond", (0, 1), 1.1282)],  # rCO re, ref NISTdiatomic
    "HF": [("bond", (0, 1), 0.9168)],  # rHF re, ref NISTdiatomic
    "H2O": [  # re, ref 1979Hoy/Bun:1
        ("bond", (0, 1), 0.9578),
        ("bond", (0, 2), 0.9578),
        ("angle", (1, 0, 2), 104.4776),
    ],
    "NH3": [  # ref 1966Herzberg
        ("bond", (0, 1), 1.0124),
        ("bond", (0, 2), 1.0124),
        ("bond", (0, 3), 1.0124),
        ("angle", (1, 0, 2), 106.67),
        ("angle", (1, 0, 3), 106.67),
        ("angle", (2, 0, 3), 106.67),
    ],
    "CH4": [  # rCH re, ref 1979Hir:213; aHCH ref 1974sve/kov
        *[("bond", (0, i), 1.0870) for i in (1, 2, 3, 4)],
        *[("angle", (i, 0, j), 109.471) for i, j in ((1, 2), (1, 3), (1, 4), (2, 3), (2, 4), (3, 4))],
    ],
    "CO2": [  # ref 1966Herzberg
        ("bond", (0, 1), 1.1621),
        ("bond", (0, 2), 1.1621),
        ("angle", (1, 0, 2), 180.0),
    ],
}

#: Experimental atomization energies at 0 K, kJ/mol. Source: ea2x.asp, table "Experimental
#: Atomization Energies", column 0 K, reached from the EXP page of each molecule in the same
#: session (EXP.format(cas=CAS[name])); the uncertainty column is quoted per molecule.
REFERENCE_D0_KJ = {
    "H2": 432.1,  # the uncertainty cell is empty on the page
    "N2": 941.6,  # uncertainty 0.8 kJ/mol on the page
    "CO": 1071.8,  # uncertainty 0.5 kJ/mol on the page
    "HF": 566.6,  # uncertainty 0.8 kJ/mol on the page
    "H2O": 917.8,  # uncertainty 0.1 kJ/mol on the page
    "NH3": 1157.9,  # uncertainty 0.5 kJ/mol on the page
    "CH4": 1642.0,  # uncertainty 0.5 kJ/mol on the page
    "CO2": 1598.0,  # uncertainty 0.5 kJ/mol on the page
}

#: Experimental harmonic wavenumbers, cm-1, each degenerate mode listed once per component.
#: Source: EXP page of each molecule, table "Vibrational levels (cm-1)", column "harmonic".
REFERENCE_HARMONIC_CM1 = {
    "H2O": [1649.0, 3832.0, 3943.0],  # bend (Shim), OH s-str (Shim), OH a-str (1979HUB/HER)
    # bend Πu (doubly degenerate), s-stretch Σg (unperturbed value, Fermi resonance), a-stretch Σu;
    # all ref 1945Herzberg
    "CO2": [672.0, 672.0, 1351.0, 2396.0],
}

# --------------------------------------------------------------------------------------------
# Start geometries (Å): deliberately off the reference so that the optimizer has work to do.

START = {
    "H2": [("H", [0, 0, 0]), ("H", [0, 0, 0.76])],
    "N2": [("N", [0, 0, 0]), ("N", [0, 0, 1.14])],
    "CO": [("C", [0, 0, 0]), ("O", [0, 0, 1.16])],
    "HF": [("H", [0, 0, 0]), ("F", [0, 0, 0.95])],
    "H2O": [("O", [0, 0, 0.12]), ("H", [0, 0.78, -0.48]), ("H", [0, -0.78, -0.48])],
    "NH3": [
        ("N", [0, 0, 0.12]),
        ("H", [0, 0.97, -0.26]),
        ("H", [0.84, -0.485, -0.26]),
        ("H", [-0.84, -0.485, -0.26]),
    ],
    "CH4": [
        ("C", [0, 0, 0]),
        ("H", [0.65, 0.65, 0.65]),
        ("H", [-0.65, -0.65, 0.65]),
        ("H", [-0.65, 0.65, -0.65]),
        ("H", [0.65, -0.65, -0.65]),
    ],
    "CO2": [("C", [0, 0, 0]), ("O", [0, 0, 1.18]), ("O", [0, 0, -1.18])],
    # Unstable or unbound test structures
    "NH3-planar": [
        ("N", [0, 0, 0]),
        ("H", [0, 1.01, 0]),
        ("H", [0.8747, -0.505, 0]),
        ("H", [-0.8747, -0.505, 0]),
    ],
    # Side 0.74 Å (the H2 bond length): the four atoms start as one connected ring.
    "H4-square": [("H", [0, 0, 0]), ("H", [0.74, 0, 0]), ("H", [0.74, 0.74, 0]), ("H", [0, 0.74, 0])],
    # Water dimer near its equilibrium (S22 geometry): two fragments from the start, held by a
    # hydrogen bond. It must optimize normally, not stop as "dissociated".
    "H2O-dimer": [
        ("O", [-1.551007, -0.114520, 0.0]),
        ("H", [-1.934259, 0.762503, 0.0]),
        ("H", [-0.599677, 0.040712, 0.0]),
        ("O", [1.350625, 0.111469, 0.0]),
        ("H", [1.680398, -0.373741, -0.758561]),
        ("H", [1.680398, -0.373741, 0.758561]),
    ],
    "He2": [("He", [0, 0, 0]), ("He", [0, 0, 1.5])],
}


def request(name: str, method: str, *, optimize=True, frequencies=False, ledger=False) -> dict:
    atoms = START[name]
    return {
        "kind": "molecule",
        "molecule": {
            "atoms": [{"symbol": s, "position": [float(x) for x in p]} for s, p in atoms],
            "charge": 0,
            "multiplicity": 1,
        },
        "method": method,
        "tasks": {"optimize": optimize, "frequencies": frequencies, "ledger": ledger},
        "atom_multiplicities": {s: ATOM_MULTIPLICITIES[s] for s, _ in atoms},
    }


@functools.cache
def compute(name: str, method: str, frequencies: bool = False, ledger: bool = False) -> dict:
    """One job per (molecule, method, tasks), shared by the tests of this module."""
    result, _ = run_job(request(name, method, frequencies=frequencies, ledger=ledger), None)
    return result


def positions(result: dict) -> np.ndarray:
    return np.array([a["position"] for a in result["geometry"]["atoms"]])


def check_geometry(name: str, result: dict, tol: dict) -> None:
    assert result["status"] == "ok", result["messages"]
    assert result["geometry"]["optimized"] and result["geometry"]["converged"]
    xyz = positions(result)
    for kind, idx, ref in REFERENCE_GEOMETRY[name]:
        if kind == "bond":
            value, limit, unit = distance(xyz, *idx), tol["bond_angstrom"], "Å"
        else:
            value, limit, unit = angle_deg(xyz, *idx), tol["angle_deg"], "deg"
        assert abs(value - ref) <= limit, f"{name} {kind} {idx}: {value:.4f} {unit}, CCCBDB {ref} ± {limit}"


def d0_kj(result: dict) -> float:
    """Atomization energy at 0 K from the computed ledger: -(electronic + zero-point)."""
    entries = {e["kind"]: e["value_kJ"] for e in result["ledger"]["entries"]}
    return -(entries["electronic"] + entries["zero-point"])


# --------------------------------------------------------------------------------------------
# Tolerances


def test_tolerances_match_adr() -> None:
    """ADR 0007, "Validation", table "Tolerances"."""
    tz, svp = REFERENCE_TOLERANCES[TZVP], REFERENCE_TOLERANCES[SVP]
    # ADR 0007, "Validation": the full list of reference molecules at def2-SVP.
    assert set(svp["geometry_molecules"]) == {"H2", "N2", "CO", "HF", "H2O", "NH3", "CH4", "CO2"}
    assert set(svp["d0_molecules"]) == {"H2", "N2", "CO", "HF", "H2O", "NH3", "CH4", "CO2"}
    assert (tz["bond_angstrom"], tz["angle_deg"], tz["d0_kj_per_mol"], tz["harmonic_frequency_relative"]) == (
        0.015,
        1.5,
        30.0,
        0.05,
    )
    assert (svp["bond_angstrom"], svp["angle_deg"], svp["d0_kj_per_mol"]) == (0.03, 3.0, 60.0)
    # Every molecule named in a validation summary is tested in this module.
    assert set(tz["geometry_molecules"]) == {"H2O", "CH4", "CO2"}
    assert set(tz["d0_molecules"]) <= set(REFERENCE_D0_KJ)
    assert set(tz["frequency_molecules"]) <= set(REFERENCE_HARMONIC_CM1)
    assert set(svp["geometry_molecules"]) <= set(REFERENCE_GEOMETRY)
    assert set(svp["d0_molecules"]) <= set(REFERENCE_D0_KJ)


# --------------------------------------------------------------------------------------------
# B3LYP/def2-TZVP


@pytest.mark.parametrize("name", REFERENCE_TOLERANCES[TZVP]["geometry_molecules"])
def test_tzvp_geometry(name: str) -> None:
    # H2O and CH4 run with frequencies and ledger (shared with the D0 tests), CO2 with frequencies.
    full = name in REFERENCE_TOLERANCES[TZVP]["d0_molecules"]
    result = compute(name, TZVP, frequencies=True, ledger=full)
    check_geometry(name, result, REFERENCE_TOLERANCES[TZVP])


@pytest.mark.parametrize("name", REFERENCE_TOLERANCES[TZVP]["d0_molecules"])
def test_tzvp_atomization_energy(name: str) -> None:
    result = compute(name, TZVP, frequencies=True, ledger=True)
    assert result["status"] == "ok", result["messages"]
    value = d0_kj(result)
    limit = REFERENCE_TOLERANCES[TZVP]["d0_kj_per_mol"]
    assert abs(value - REFERENCE_D0_KJ[name]) <= limit, f"{name} D0 {value:.1f} kJ/mol"


@pytest.mark.parametrize("name", REFERENCE_TOLERANCES[TZVP]["frequency_molecules"])
def test_tzvp_harmonic_frequencies(name: str) -> None:
    result = compute(name, TZVP, frequencies=True, ledger=name in REFERENCE_TOLERANCES[TZVP]["d0_molecules"])
    assert result["status"] == "ok", result["messages"]
    freq = result["frequencies"]
    assert freq["imaginary_count"] == 0
    computed = np.sort(freq["wavenumbers_cm1"])
    reference = np.sort(REFERENCE_HARMONIC_CM1[name])
    assert computed.shape == reference.shape
    rel = np.abs(computed / reference - 1.0)
    limit = REFERENCE_TOLERANCES[TZVP]["harmonic_frequency_relative"]
    assert np.all(rel <= limit), f"{name}: {computed.round(1)} vs {reference} (max rel {rel.max():.3f})"
    assert result["stability"]["minimum"] == "minimum"


def test_tzvp_ledger_closure() -> None:
    result = compute("H2O", TZVP, frequencies=True, ledger=True)
    ledger = result["ledger"]
    assert [e["kind"] for e in ledger["entries"]] == ["electronic", "zero-point", "thermal-298"]
    assert abs(ledger["closure_error_kJ"]) <= 1e-6
    assert ledger["total_kJ"] == pytest.approx(sum(e["value_kJ"] for e in ledger["entries"]), abs=1e-6)
    assert [a["symbol"] for a in ledger["atoms"]] == ["O", "H", "H"]
    assert result["stability"]["bound"] is True


# --------------------------------------------------------------------------------------------
# B3LYP/def2-SVP


@pytest.mark.parametrize("name", REFERENCE_TOLERANCES[SVP]["geometry_molecules"])
def test_svp_geometry(name: str) -> None:
    # Molecules with a D0 test run with frequencies and ledger (one shared job per molecule).
    full = name in REFERENCE_TOLERANCES[SVP]["d0_molecules"]
    result = compute(name, SVP, frequencies=full, ledger=full)
    check_geometry(name, result, REFERENCE_TOLERANCES[SVP])


@pytest.mark.parametrize("name", REFERENCE_TOLERANCES[SVP]["d0_molecules"])
def test_svp_atomization_energy(name: str) -> None:
    result = compute(name, SVP, frequencies=True, ledger=True)
    assert result["status"] == "ok", result["messages"]
    assert result["ledger"]["closure_ok"] is True
    value = d0_kj(result)
    limit = REFERENCE_TOLERANCES[SVP]["d0_kj_per_mol"]
    assert abs(value - REFERENCE_D0_KJ[name]) <= limit, f"{name} D0 {value:.1f} kJ/mol"


# --------------------------------------------------------------------------------------------
# Unstable test structures produce a report, not an error (SPEC §10 Phase 4)


def test_planar_ammonia_is_a_saddle_point() -> None:
    """A planar start stays planar (the gradient keeps D3h symmetry) and converges to the
    inversion transition state: exactly one imaginary frequency."""
    result = compute("NH3-planar", SVP, frequencies=True)
    assert result["status"] == "ok", result["messages"]
    assert np.abs(positions(result)[:, 2]).max() < 1e-3  # still planar
    assert result["frequencies"]["imaginary_count"] == 1
    assert min(result["frequencies"]["wavenumbers_cm1"]) < 0  # imaginary mode reported as negative
    stability = result["stability"]
    assert stability["minimum"] == "saddle"
    assert stability["imaginary_count"] == 1
    assert any("saddle point" in w for w in stability["warnings"])


def test_square_h4_dissociates_with_a_report() -> None:
    result = compute("H4-square", SVP)
    assert result["status"] == "dissociated"
    assert any("fell apart" in m for m in result["messages"])
    geometry = result["geometry"]
    assert geometry["fragments_initial"] == 1
    assert geometry["fragments_final"] == 2
    assert geometry["steps"] < 100  # stopped early, not at the step limit
    assert result["stability"]["survives_optimization"] is False
    assert result["scf"]["converged"] is True


def test_water_dimer_starts_as_two_fragments_and_optimizes_normally() -> None:
    """A hydrogen-bonded complex is two fragments by covalent connectivity from the start; the
    dissociation stop compares with that start count, so the optimization runs to convergence."""
    result = compute("H2O-dimer", SVP)
    assert result["status"] == "ok", result["messages"]
    geometry = result["geometry"]
    assert geometry["converged"] is True
    assert geometry["fragments_initial"] == 2
    assert geometry["fragments_final"] == 2
    assert result["stability"]["survives_optimization"] is True
    assert not any("fell apart" in m for m in result["messages"])
    assert not any("fragments" in w for w in result["stability"]["warnings"])
    xyz = positions(result)
    assert 2.7 < distance(xyz, 0, 3) < 3.1  # O...O of the hydrogen bond stays in place (Å)


def test_helium_dimer_is_not_bound() -> None:
    """He...He at 1.5 Å is two fragments from the start, so it is never "dissociated": the
    atoms drift apart on a nearly flat surface until the optimizer converges or reaches its
    step limit. Either way the report says "not bound"."""
    result = compute("He2", SVP, ledger=True)
    assert result["status"] in ("ok", "optimization-not-converged")
    assert result["geometry"]["fragments_initial"] == result["geometry"]["fragments_final"] == 2
    assert result["ledger"]["entries"][0]["value_kJ"] > 0
    assert result["stability"]["bound"] is False


def test_forced_scf_non_convergence_is_reported(monkeypatch) -> None:
    monkeypatch.setattr(scf, "MAX_CYCLE", 2)
    result, wavefunction = run_job(request("H2O", SVP, frequencies=True, ledger=True), None)
    assert result["status"] == "scf-not-converged"
    assert result["scf"]["converged"] is False
    assert any("second-order SCF" in m for m in result["messages"])
    assert any("SCF not converged" in w for w in result["stability"]["warnings"])
    assert result["frequencies"] is None and result["ledger"] is None
    assert wavefunction is None
