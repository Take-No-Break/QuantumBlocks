"""MathJSON subset evaluator (ADR 0008): hand-made trees against closed forms and Tier A code."""

from __future__ import annotations

import math

import pytest

from quantumblocks_compute import tier_a
from quantumblocks_compute.mathjson import MathJSONError, evaluate, free_symbols

REL = 1e-12


# ---------------------------------------------------------------------------------------------
# Trees, written as in formulas.json (integer powers of variables as Product, never i or e)


def power_product(base, exponent):
    """base^exponent for a non-negative integer exponent, 0^0 = 1 also in Compute Engine."""
    return ["Product", base, ["Limits", "q", 1, exponent]]


def laguerre_tree(k, alpha, x):
    """Generalized Laguerre L_k^(alpha)(x) as an explicit sum."""
    return [
        "Sum",
        [
            "Divide",
            [
                "Multiply",
                ["Power", -1, "j"],
                ["Binomial", ["Add", k, alpha], ["Subtract", k, "j"]],
                power_product(x, "j"),
            ],
            ["Factorial", "j"],
        ],
        ["Limits", "j", 0, k],
    ]


def radial_tree():
    """Hydrogen-like R_nl(r) with Z_eff (bohr units)."""
    rho = ["Divide", ["Multiply", 2, "zeff", "r"], "n"]
    k = ["Subtract", ["Subtract", "n", "l"], 1]
    alpha = ["Add", ["Multiply", 2, "l"], 1]
    norm = [
        "Sqrt",
        [
            "Multiply",
            ["Power", ["Divide", ["Multiply", 2, "zeff"], "n"], 3],
            ["Divide", ["Factorial", k], ["Multiply", 2, "n", ["Factorial", ["Add", "n", "l"]]]],
        ],
    ]
    return [
        "Multiply",
        norm,
        ["Product", rho, ["Limits", "p", 1, "l"]],
        ["Exp", ["Negate", ["Divide", rho, 2]]],
        laguerre_tree(k, alpha, rho),
    ]


def real_ylm_tree():
    """Real spherical harmonic without the Condon-Shortley phase (as orbital.ts / tier_a)."""
    am = ["Abs", "m"]
    x = ["Cos", "theta"]
    legendre_sum = [
        "Sum",
        [
            "Divide",
            [
                "Multiply",
                ["Power", -1, "j"],
                ["Factorial", ["Subtract", ["Multiply", 2, "l"], ["Multiply", 2, "j"]]],
                power_product(x, ["Subtract", ["Subtract", "l", ["Multiply", 2, "j"]], am]),
            ],
            [
                "Multiply",
                ["Factorial", "j"],
                ["Factorial", ["Subtract", "l", "j"]],
                ["Factorial", ["Subtract", ["Subtract", "l", ["Multiply", 2, "j"]], am]],
            ],
        ],
        ["Limits", "j", 0, ["Floor", ["Divide", ["Subtract", "l", am], 2]]],
    ]
    legendre = ["Multiply", power_product(["Sin", "theta"], am), ["Power", 2, ["Negate", "l"]], legendre_sum]
    norm = [
        "Sqrt",
        [
            "Multiply",
            ["Divide", ["Add", ["Multiply", 2, "l"], 1], ["Multiply", 4, "Pi"]],
            ["Divide", ["Factorial", ["Subtract", "l", am]], ["Factorial", ["Add", "l", am]]],
        ],
    ]
    np_ = ["Multiply", norm, legendre]
    return [
        "Which",
        ["Equal", "m", 0], np_,
        ["Greater", "m", 0], ["Multiply", ["Sqrt", 2], np_, ["Cos", ["Multiply", am, "phi"]]],
        "True", ["Multiply", ["Sqrt", 2], np_, ["Sin", ["Multiply", am, "phi"]]],
    ]


CORNER_X = ["Add", "cx", ["Multiply", "R", ["Cos", ["Add", ["Negate", ["Divide", "Pi", 2]], ["Divide", ["Multiply", 2, "Pi", "k"], "N"]]]]]
CORNER_Y = ["Add", "cy", ["Multiply", "R", ["Sin", ["Add", ["Negate", ["Divide", "Pi", 2]], ["Divide", ["Multiply", 2, "Pi", "k"], "N"]]]]]
PROBABILITY_RADIUS = ["Which", ["GreaterEqual", "N", 3], ["Multiply", "R", ["Cos", ["Divide", "Pi", "N"]]], "True", "R"]
MEAN_RADIUS = ["Divide", ["Subtract", ["Multiply", 3, ["Power", "n", 2]], ["Multiply", "l", ["Add", "l", 1]]], ["Multiply", 2, "zeff"]]


# ---------------------------------------------------------------------------------------------
# Formulas against closed forms


@pytest.mark.parametrize("x", [0.0, 0.5, 1.7, 3.0, 10.0])
def test_laguerre_2_1_matches_closed_form(x: float) -> None:
    expected = (x * x - 6 * x + 6) / 2
    assert evaluate(laguerre_tree("k", "alpha", "x"), {"k": 2, "alpha": 1, "x": x}) == pytest.approx(expected, rel=REL, abs=1e-14)


@pytest.mark.parametrize(("r", "z"), [(0.0, 1.0), (0.5, 1.0), (2.0, 1.0), (5.0, 1.0), (1.3, 2.6), (0.7, 4.453)])
def test_radial_21_matches_closed_form(r: float, z: float) -> None:
    expected = z**1.5 / (2 * math.sqrt(6)) * (z * r) * math.exp(-z * r / 2)
    got = evaluate(radial_tree(), {"n": 2, "l": 1, "zeff": z, "r": r})
    assert got == pytest.approx(expected, rel=REL, abs=1e-15)


def test_radial_at_the_nucleus_uses_0_to_the_0_equal_1() -> None:
    assert evaluate(radial_tree(), {"n": 1, "l": 0, "zeff": 1, "r": 0}) == pytest.approx(2.0, rel=REL)
    assert evaluate(radial_tree(), {"n": 2, "l": 0, "zeff": 1, "r": 0}) == pytest.approx(1 / math.sqrt(2), rel=REL)


@pytest.mark.parametrize(("n", "l"), [(1, 0), (3, 2), (4, 1), (4, 3), (5, 0), (6, 2), (7, 3)])
@pytest.mark.parametrize("r", [0.0, 0.3, 2.2, 9.0])
def test_radial_matches_tier_a(n: int, l: int, r: float) -> None:
    zeff = 3.7
    expected = tier_a.radial(n, l, zeff, r)
    assert evaluate(radial_tree(), {"n": n, "l": l, "zeff": zeff, "r": r}) == pytest.approx(expected, rel=1e-10, abs=1e-14)


@pytest.mark.parametrize(("l", "m"), [(0, 0), (1, -1), (1, 0), (1, 1), (2, -2), (2, 0), (2, 1), (3, -3), (3, 2), (4, -1)])
@pytest.mark.parametrize(("theta", "phi"), [(0.7, 1.1), (0.0, 0.3), (math.pi / 2, 2.0), (2.9, -0.4)])
def test_real_spherical_harmonic_matches_tier_a(l: int, m: int, theta: float, phi: float) -> None:
    expected = tier_a.real_spherical_harmonic(l, m, theta, phi)
    got = evaluate(real_ylm_tree(), {"l": l, "m": m, "theta": theta, "phi": phi})
    assert got == pytest.approx(expected, rel=1e-10, abs=1e-14)


def test_p_x_is_positive_on_plus_x() -> None:
    assert evaluate(real_ylm_tree(), {"l": 1, "m": 1, "theta": math.pi / 2, "phi": 0}) == pytest.approx(
        math.sqrt(3 / (4 * math.pi)), rel=REL
    )


@pytest.mark.parametrize(("n_corners", "k"), [(5, 2), (6, 0), (2, 1), (8, 7)])
def test_glyph_corner_matches_closed_form(n_corners: int, k: int) -> None:
    variables = {"cx": 50, "cy": 40, "R": 30, "N": n_corners, "k": k}
    angle = -math.pi / 2 + 2 * math.pi * k / n_corners
    assert evaluate(CORNER_X, variables) == pytest.approx(50 + 30 * math.cos(angle), rel=REL)
    assert evaluate(CORNER_Y, variables) == pytest.approx(40 + 30 * math.sin(angle), rel=REL)


def test_glyph_corner_0_is_at_the_top() -> None:
    variables = {"cx": 0, "cy": 0, "R": 1, "N": 4, "k": 0}
    assert evaluate(CORNER_X, variables) == pytest.approx(0, abs=1e-15)
    assert evaluate(CORNER_Y, variables) == pytest.approx(-1, rel=REL)


@pytest.mark.parametrize(("n_corners", "expected"), [(6, 30 * math.cos(math.pi / 6)), (3, 15.0), (2, 30.0), (1, 30.0)])
def test_probability_radius_branches(n_corners: int, expected: float) -> None:
    assert evaluate(PROBABILITY_RADIUS, {"R": 30, "N": n_corners}) == pytest.approx(expected, rel=REL)


def test_mean_radius_3d_z2() -> None:
    assert evaluate(MEAN_RADIUS, {"n": 3, "l": 2, "zeff": 2}) == pytest.approx(5.25, rel=REL)
    assert evaluate(MEAN_RADIUS, {"n": 2, "l": 1, "zeff": 4.453}) == pytest.approx(tier_a.mean_radius(2, 1, 4.453), rel=REL)


# ---------------------------------------------------------------------------------------------
# Semantics


def test_empty_sum_is_0_and_empty_product_is_1() -> None:
    assert evaluate(["Sum", "j", ["Limits", "j", 1, 0]]) == 0.0
    assert evaluate(["Product", "j", ["Limits", "j", 3, 2]]) == 1.0
    assert evaluate(["Add"]) == 0.0
    assert evaluate(["Multiply"]) == 1.0


def test_sum_and_product_bounds_are_inclusive() -> None:
    assert evaluate(["Sum", "j", ["Limits", "j", 1, 4]]) == 10.0
    assert evaluate(["Product", "j", ["Limits", "j", 1, 5]]) == 120.0
    assert evaluate(power_product("x", 0), {"x": 0}) == 1.0
    assert evaluate(power_product("x", 3), {"x": -2}) == -8.0


def test_bound_index_shadows_and_does_not_leak() -> None:
    expr = ["Add", "j", ["Sum", "j", ["Limits", "j", 1, 2]]]
    assert evaluate(expr, {"j": 10}) == 13.0
    assert free_symbols(expr) == {"j"}
    assert free_symbols(radial_tree()) == {"n", "l", "zeff", "r"}
    assert free_symbols(real_ylm_tree()) == {"l", "m", "theta", "phi"}


def test_power_and_basic_operators() -> None:
    assert evaluate(["Power", 0, 0]) == 1.0
    assert evaluate(["Power", 2, -2]) == 0.25
    assert evaluate(["Subtract", 5, 7]) == -2.0
    assert evaluate(["Negate", 3]) == -3.0
    assert evaluate(["Divide", 1, 4]) == 0.25
    assert evaluate(["Sqrt", 16]) == 4.0
    assert evaluate(["Exp", 0]) == 1.0
    assert evaluate(["Abs", -2.5]) == 2.5
    assert evaluate(["Floor", -1.5]) == -2.0
    assert evaluate(["Factorial", 5]) == 120.0
    assert evaluate(["Binomial", 5, 2]) == 10.0
    assert evaluate(["Binomial", 2, 5]) == 0.0
    assert evaluate("Pi") == math.pi
    assert evaluate(["Sin", ["Divide", "Pi", 2]]) == 1.0


def test_which_takes_the_first_true_branch_and_is_lazy() -> None:
    expr = ["Which", ["Greater", "x", 0], 1, "True", ["Divide", 1, 0]]
    assert evaluate(expr, {"x": 1}) == 1.0
    with pytest.raises(MathJSONError, match="division by zero"):
        evaluate(expr, {"x": -1})
    with pytest.raises(MathJSONError, match="no condition is true"):
        evaluate(["Which", ["Equal", "x", 0], 1], {"x": 2})


@pytest.mark.parametrize("name", ["i", "e"])
def test_reserved_symbols_are_rejected(name: str) -> None:
    with pytest.raises(MathJSONError, match="reserved"):
        evaluate(name, {})
    with pytest.raises(MathJSONError, match="reserved"):
        evaluate(["Sum", name, ["Limits", name, 0, 2]])
    with pytest.raises(MathJSONError, match="reserved"):
        evaluate(1, {name: 1.0})


@pytest.mark.parametrize(
    "expr",
    [
        ["Ln", 2],
        ["Rational", 1, 2],
        ["Choose", 4, 2],
        ["Sum", "j", ["Tuple", "j", 0, 2]],
        ["Power", "ExponentialE", 1],
        ["List", 1, 2],
    ],
)
def test_operators_outside_the_subset_are_rejected(expr) -> None:
    with pytest.raises(MathJSONError):
        evaluate(expr)


@pytest.mark.parametrize(
    ("expr", "variables", "message"),
    [
        ("x", {}, "unbound symbol"),
        ("2x", {}, "invalid symbol"),
        ([], {}, "operator name"),
        ([1, 2], {}, "operator name"),
        (True, {}, "booleans"),
        ({"num": "1"}, {}, "not a MathJSON expression"),
        (["Subtract", 1], {}, "takes 2"),
        (["Negate", 1, 2], {}, "takes 1"),
        (["Divide", 1, 0], {}, "division by zero"),
        (["Sqrt", -1], {}, "negative"),
        (["Power", -8, ["Divide", 1, 3]], {}, "Power"),
        (["Factorial", 2.5], {}, "integer"),
        (["Factorial", -1], {}, "negative"),
        (["Binomial", -1, 2], {}, "non-negative"),
        (["Sum", "j", ["Limits", "j", 0, 1.5]], {}, "integer"),
        (["Sum", "j"], {}, "takes 2"),
        (["Sum", "j", ["Limits", "j", 0]], {}, "Limits"),
        (["Sum", "j", ["Limits", "Pi", 0, 2]], {}, "cannot be an index"),
        (["Equal", 1, 1], {}, "condition"),
        (["Add", ["Equal", 1, 1], 1], {}, "condition"),
        (["Which", 1, 2], {}, "not a comparison"),
        (["Which", "True"], {}, "pairs"),
        (["Exp", 1000], {}, "overflows"),
        (["Factorial", 400], {}, "overflows"),
    ],
)
def test_invalid_expressions_raise(expr, variables, message: str) -> None:
    with pytest.raises(MathJSONError, match=message):
        evaluate(expr, variables)


def test_invalid_variables_raise() -> None:
    with pytest.raises(MathJSONError, match="constant"):
        evaluate(1, {"Pi": 3})
    with pytest.raises(MathJSONError, match="expected a finite number"):
        evaluate("x", {"x": "1"})
    with pytest.raises(MathJSONError, match="expected a finite number"):
        evaluate("x", {"x": True})
    for value in (math.inf, -math.inf, math.nan):
        with pytest.raises(MathJSONError, match="finite"):
            evaluate("x", {"x": value})


@pytest.mark.parametrize(
    ("expr", "variables"),
    [
        ("x\n", {}),
        ("x\n", {"x\n": 1}),
        ("e\n", {"e\n": 2}),
        ("i\n", {"i\n": 2}),
        (1, {"y\n": 1}),
        (["Sum", "j\n", ["Limits", "j\n", 1, 3]], {}),
        ("\nx", {"\nx": 1}),
    ],
)
def test_symbols_with_a_line_break_are_rejected(expr, variables) -> None:
    # re.match with "$" would accept a trailing newline; the TypeScript evaluator rejects it.
    with pytest.raises(MathJSONError, match="invalid symbol"):
        evaluate(expr, variables)


BIG_INT = 10**400


@pytest.mark.parametrize(
    ("expr", "variables"),
    [
        (BIG_INT, {}),
        (-BIG_INT, {}),
        # Beyond the int-to-str digit limit: the error message must not repr it (nor the test id).
        pytest.param(10**5000, {}, id="int-5001-digits"),
        (["Add", BIG_INT, 1], {}),
        ("x", {"x": BIG_INT}),
        (["Binomial", 2000, 1000], {}),
        (["Factorial", 171], {}),
        (["Add", 1e308, 1e308], {}),
        (["Sum", 1e308, ["Limits", "j", 1, 2]], {}),
        (["Multiply", 1e200, 1e200], {}),
        (["Divide", 1e308, 1e-10], {}),
        (["Subtract", 1e308, -1e308], {}),
        (["Power", 10, 400], {}),
        (["Exp", 710], {}),
        (["Product", 1e200, ["Limits", "j", 1, 2]], {}),
        (["Negate", BIG_INT], {}),
    ],
)
def test_overflow_raises_mathjson_error(expr, variables) -> None:
    # OverflowError is an ArithmeticError, not a ValueError: it must never escape.
    with pytest.raises(MathJSONError):
        evaluate(expr, variables)


def test_large_but_finite_integers_are_accepted() -> None:
    assert evaluate(10**300) == 1e300
    assert evaluate(["Binomial", 1000, 500]) == pytest.approx(math.comb(1000, 500), rel=1e-12)
    assert evaluate(["Factorial", 170]) == pytest.approx(math.factorial(170), rel=1e-12)


@pytest.mark.parametrize("name", ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"])
def test_javascript_object_member_names_are_ordinary_symbols(name: str) -> None:
    # Same rule as the TypeScript evaluator: no special meaning, unbound unless given.
    with pytest.raises(MathJSONError, match="unbound symbol"):
        evaluate(name)
    with pytest.raises(MathJSONError, match="unbound symbol"):
        evaluate(["Sqrt", name])
    with pytest.raises(MathJSONError, match="unbound symbol"):
        evaluate(["Which", "True", name])
    assert evaluate(["Add", name, 1], {name: 2}) == 3.0
    assert evaluate(["Sqrt", name], {name: 36}) == 6.0
    assert evaluate(["Sum", name, ["Limits", name, 1, 3]]) == 6.0
    assert free_symbols(["Add", name, "x"]) == {name, "x"}


def test_huge_bounds_and_arguments_never_loop():
    # GPT review of Phase 5: the same limits as mathjson.ts.
    big = 9007199254740992
    for op in ("Sum", "Product"):
        with pytest.raises(MathJSONError, match="safe integers"):
            evaluate([op, 1, ["Limits", "q", big, big]])
    with pytest.raises(MathJSONError, match="more than 1000000 terms"):
        evaluate(["Sum", 1, ["Limits", "q", 0, 1_000_000]])
    with pytest.raises(MathJSONError):
        evaluate(["Factorial", 1e15])
    with pytest.raises(MathJSONError):
        evaluate(["Binomial", 1e15, 5e14])


def test_binomial_matches_the_typescript_algorithm():
    assert evaluate(["Binomial", 1024, 512]) == pytest.approx(4.481254552098971e306, rel=1e-12)
    assert evaluate(["Binomial", 52, 5]) == 2598960
    with pytest.raises(MathJSONError):
        evaluate(["Binomial", 1100, 550])  # ~1e330: too large, reported as in mathjson.ts
