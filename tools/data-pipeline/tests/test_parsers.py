"""Unit tests for the source parsers and number handling."""

from pathlib import Path

import pytest

from quantumblocks_data import ame, ciaaw, nist, nubase
from quantumblocks_data.numbers import concise_uncertainty
from quantumblocks_data.terms import parse_level

SOURCES = Path(__file__).resolve().parents[1] / "sources"


def read(name: str) -> str:
    return (SOURCES / name).read_text(encoding="utf-8")


@pytest.fixture(scope="module")
def nist_rows():
    return nist.parse(read("nist_asd_ionization_energies.csv"))


@pytest.fixture(scope="module")
def nubase_states():
    return nubase.parse(read("nubase_4.mas20.txt"))


def test_concise_uncertainty():
    assert concise_uncertainty("99.9855", "78") == pytest.approx(0.0078)
    assert concise_uncertainty("4.002602", "2") == pytest.approx(0.000002)
    assert concise_uncertainty("2.1e-5", "3") == pytest.approx(0.3e-5)
    assert concise_uncertainty("40", "1") == 1


@pytest.mark.parametrize(
    ("raw", "symbol", "coupling", "multiplicity", "parity"),
    [
        ("5D<4>", "5D4", "LS", 5, "even"),
        ("1S0", "1S0", "LS", 1, "even"),
        ("4S*<3/2>", "4S°3/2", "LS", 4, "odd"),
        ("2P*<1/2>", "2P°1/2", "LS", 2, "odd"),
        ("(1/2,1/2)0", None, "jj", None, "even"),
        ("<5/2>", None, "J-only", None, None),
    ],
)
def test_level_designations(raw, symbol, coupling, multiplicity, parity):
    term = parse_level(raw)
    assert (term.symbol(), term.coupling, term.multiplicity, term.parity) == (symbol, coupling, multiplicity, parity)


def test_nist_covers_z_1_to_108_for_neutral_atoms(nist_rows):
    rows, cores = nist_rows
    neutral = sorted(r.z for r in rows if r.charge == 0)
    assert neutral == list(range(1, 109))
    assert set(cores) == {"Ne", "Ar", "Kr", "Cd", "Xe", "Hg", "Rn"}


def test_nist_bracket_meaning(nist_rows):
    rows, _ = nist_rows
    by_key = {(r.z, r.charge): r for r in rows}
    # Fe I: experimental value without brackets.
    fe = by_key[(26, 0)]
    assert (fe.energy_eV, fe.status) == (7.9024681, "measured")
    # H I is listed in parentheses (theoretical QED value) by NIST.
    assert by_key[(1, 0)].status == "theoretical"
    assert by_key[(1, 0)].energy_eV == pytest.approx(13.598434599702)
    # Pr I is semi-empirical (square brackets).
    assert by_key[(59, 0)].status == "semi-empirical"


def test_nubase_every_line_parses(nubase_states):
    assert len(nubase_states) > 5000
    grounds = [s for s in nubase_states if s.kind == "ground"]
    assert len({(s.a, s.z) for s in grounds}) == len(grounds)


def test_nubase_reference_nuclides(nubase_states):
    ground = {(s.a, s.z): s for s in nubase_states if s.kind == "ground"}
    h1 = ground[(1, 1)]
    assert h1.half_life.kind == "stable"
    assert h1.abundance_percent == pytest.approx(99.9855)
    assert h1.abundance_uncertainty_percent == pytest.approx(0.0078)
    # Textbook values, checked loosely: tritium 12.3 y, C-14 about 5700 y, U-238 about 4.47e9 y.
    year = nubase.SECONDS_PER_YEAR
    assert ground[(3, 1)].half_life.seconds / year == pytest.approx(12.32, rel=0.01)
    assert ground[(14, 6)].half_life.seconds / year == pytest.approx(5700, rel=0.01)
    assert ground[(238, 92)].half_life.seconds / year == pytest.approx(4.468e9, rel=0.002)
    assert ground[(14, 6)].decay_modes[0].mode == "B-"


def test_nubase_decay_mode_parsing():
    mode = nubase._decay_mode("B-n=0.2 1")
    assert (mode.mode, mode.relation, mode.intensity_percent, mode.uncertainty_percent) == ("B-n", "=", 0.2, 0.1)
    unknown = nubase._decay_mode("SF ?")
    assert (unknown.mode, unknown.questionable, unknown.intensity_percent) == ("SF", True, None)
    split = nubase._decay_mode("IT=100[gs=0,m=100]")
    assert (split.mode, split.intensity_percent, split.note) == ("IT", 100, "[gs=0,m=100]")


def test_ame_masses():
    masses = ame.parse(read("mass_1.mas20.txt"))
    assert masses[(12, 6)].value_u == 12.0  # carbon-12 defines the atomic mass unit
    assert masses[(1, 1)].value_u == pytest.approx(1.007825031898)
    assert masses[(16, 8)].status == "measured"
    # Every record is parsed, including the shorter lines of estimated ("#") entries.
    assert len(masses) == 3558
    assert sum(m.status == "systematics" for m in masses.values()) == 1008
    estimated = masses[(294, 118)]
    assert (estimated.value_u, estimated.status) == (294.213979, "systematics")


def test_ame_binding_energy_per_nucleon():
    masses = ame.parse(read("mass_1.mas20.txt"))
    fe56, ni62, c12, h1 = masses[(56, 26)], masses[(62, 28)], masses[(12, 6)], masses[(1, 1)]
    assert (fe56.binding_per_nucleon_keV, fe56.binding_per_nucleon_uncertainty_keV) == (8790.3563, 0.0048)
    assert ni62.binding_per_nucleon_keV == 8794.5555  # the largest B/A of all nuclides
    assert c12.binding_per_nucleon_keV == 7680.1446 and c12.binding_status == "measured"
    assert h1.binding_per_nucleon_keV == 0.0
    assert masses[(294, 118)].binding_status == "systematics"
    measured = [m for m in masses.values() if m.binding_status == "measured"]
    assert max(measured, key=lambda m: m.binding_per_nucleon_keV) is ni62
    # AME tabulates B/A from atomic masses: B = Z M(1H) + N M(n) - M(A, Z), here via mass excesses.
    # Mass excesses (keV) of 1H, n and 56Fe from the same file.
    delta_h, delta_n, delta_fe = 7288.971064, 8071.31806, -60607.163
    assert (26 * delta_h + 30 * delta_n - delta_fe) / 56 == pytest.approx(fe56.binding_per_nucleon_keV, abs=1e-4)


def test_ciaaw_weights():
    weights = ciaaw.parse(read("ciaaw_standard_atomic_weights.html"))
    assert len(weights) == 118
    assert (weights[26].kind, weights[26].value, weights[26].uncertainty) == ("value", 55.845, pytest.approx(0.002))
    assert (weights[1].kind, weights[1].lower, weights[1].upper) == ("interval", 1.00784, 1.00811)
    assert weights[43].kind == "none"
    abridged = ciaaw.parse(read("ciaaw_abridged_atomic_weights.html"))
    assert (abridged[1].value, abridged[1].uncertainty) == (1.008, pytest.approx(0.0002))
