"""Physics and convention checks on the configuration, Slater, layout and glyph code."""

import pytest

from quantumblocks_data.configuration import (
    Subshell,
    assign_electrons,
    format_configuration,
    madelung,
    parse_shells,
    unpaired_electrons,
)
from quantumblocks_data.layout import category, glyph_counts, position
from quantumblocks_data.slater import zeff

CORES = {"Ar": "1s2.2s2.2p6.3s2.3p6", "Kr": "1s2.2s2.2p6.3s2.3p6.3d10.4s2.4p6"}


def test_parse_shells_with_core():
    shells = parse_shells("[Ar].3d6.4s2", CORES)
    assert format_configuration(shells, 26) == "[Ar] 3d6 4s2"
    assert sum(s.occupancy for s in shells) == 26


def test_madelung_fills_in_n_plus_l_order():
    assert format_configuration(madelung(26), 26) == "[Ar] 3d6 4s2"
    assert format_configuration(madelung(118), 118) == "[Rn] 5f14 6d10 7s2 7p6"
    assert format_configuration(madelung(109), 109) == "[Rn] 5f14 6d7 7s2"


def test_noble_gas_notation_uses_conventional_cores():
    ga = madelung(31)
    assert format_configuration(ga, 31) == "[Ar] 3d10 4s2 4p1"
    assert format_configuration(madelung(10), 10) == "[He] 2s2 2p6"
    assert format_configuration(madelung(1), 1) == "1s1"


@pytest.mark.parametrize(
    ("z", "subshell", "expected"),
    [
        (2, (1, 0), 1.70),  # He 1s
        (7, (2, 1), 3.90),  # N 2p
        (8, (2, 1), 4.55),  # O 2p
        (26, (4, 0), 3.75),  # Fe 4s
        (30, (4, 0), 4.35),  # Zn 4s
        (30, (3, 2), 8.85),  # Zn 3d
    ],
)
def test_slater_textbook_values(z, subshell, expected):
    assert zeff(z, madelung(z))[subshell] == pytest.approx(expected)


def test_hund_rule_assignment():
    nitrogen = madelung(7)
    electrons, method = assign_electrons(nitrogen, None)
    assert method == "hund"
    assert sum(e.ms for e in electrons) == 1.5
    assert unpaired_electrons(nitrogen) == 3


def test_spin_adjusted_to_singlet_term():
    # Ce I: 4f 5d 6s2 with a singlet ground level (NIST 1G4).
    cerium = [Subshell(4, 3, 1), Subshell(5, 2, 1), Subshell(6, 0, 2)]
    electrons, method = assign_electrons(cerium, 0)
    assert method == "hund-adjusted-to-term"
    assert sum(e.ms for e in electrons) == 0
    with pytest.raises(ValueError):
        assign_electrons(cerium, 4)


@pytest.mark.parametrize(
    ("z", "period", "group", "block"),
    [(1, 1, 1, "s"), (2, 1, 18, "p"), (5, 2, 13, "p"), (26, 4, 8, "d"), (57, 6, None, "f"),
     (70, 6, None, "f"), (71, 6, 3, "d"), (86, 6, 18, "p"), (103, 7, 3, "d"), (118, 7, 18, "p")],
)
def test_positions(z, period, group, block):
    pos = position(z)
    expected_block = "s" if z == 2 else block  # helium is an s-block element placed in group 18
    assert (pos.period, pos.group, pos.block) == (period, group, expected_block)


def test_f_rows_have_14_members_each():
    f = [z for z in range(1, 119) if position(z).block == "f"]
    assert f == list(range(57, 71)) + list(range(89, 103))


def test_categories():
    assert category(1, position(1)) == "hydrogen"
    assert category(71, position(71)) == "lanthanoid"
    assert category(26, position(26)) == "transition-metal"
    assert category(17, position(17)) == "halogen"


@pytest.mark.parametrize(
    ("z", "valence", "capacity"),
    [(1, 1, 2), (2, 2, 2), (8, 6, 8), (31, 3, 8), (26, 8, 18), (58, 4, 32), (82, 4, 8)],
)
def test_glyph_valence_by_block(z, valence, capacity):
    counts = glyph_counts(z, position(z), madelung(z) if z != 58 else
                          [*madelung(54), Subshell(4, 3, 1), Subshell(5, 2, 1), Subshell(6, 0, 2)])
    assert (counts.valence_electrons, counts.valence_capacity) == (valence, capacity)


def test_glyph_palladium_has_no_5s_electrons():
    pd = [*madelung(36), Subshell(4, 2, 10)]
    counts = glyph_counts(46, position(46), sorted(pd, key=lambda s: (s.n, s.l)))
    assert (counts.valence_electrons, counts.valence_capacity, counts.outer_shell_n) == (10, 18, 4)
