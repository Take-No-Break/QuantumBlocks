"""Evaluator for the MathJSON subset of ``formulas.json`` (ADR 0008, "formulas.json").

The ``expr`` field of every formula is a project-defined structural subset of MathJSON
(https://mathlive.io/math-json/). This module evaluates exactly that subset, with the same
semantics as the TypeScript evaluator in ``packages/core/src/mathjson.ts``:

- Numbers are JSON numbers (``int`` or ``float``; ``bool`` is rejected).
- Symbols are strings that match ``[a-zA-Z_][a-zA-Z0-9_]*`` in full (``re.fullmatch``, so a
  trailing newline is rejected as in JavaScript). This is a restriction of MathJSON, which also
  allows backtick-quoted and some non-Latin names. ``Pi`` is the constant pi and ``True`` is the
  default condition of ``Which``. The names ``i`` and ``e`` are never accepted, not even as a
  bound index: Compute Engine reads them as the imaginary unit and Euler's number. Every other
  name is an ordinary variable, including the names a JavaScript object inherits
  (``constructor``, ``toString``, ``__proto__``), as in the TypeScript evaluator.
- Operators: ``Add``, ``Subtract``, ``Negate``, ``Multiply``, ``Divide``, ``Power``,
  ``Sqrt``, ``Exp``, ``Sin``, ``Cos``, ``Abs``, ``Floor``, ``Factorial``, ``Binomial``,
  ``Sum`` and ``Product`` with ``["Limits", var, lo, hi]`` (inclusive integer bounds),
  ``Which``, ``Equal``, ``Greater`` and ``GreaterEqual``. Anything else is rejected.
- An empty ``Sum`` is 0 and an empty ``Product`` is 1 (``hi < lo``). ``Add`` and
  ``Multiply`` with no arguments are 0 and 1 likewise.
- ``Power`` with exponent 0 is 1, also for base 0 (``math.pow``). Formulas write integer
  powers of variables as ``["Product", x, ["Limits", "q", 1, n]]`` anyway, so that Compute
  Engine, which evaluates 0^0 as indeterminate, gives the same result.
- Numbers and variable values must be finite floats: an integer too large for a float (more
  than about 309 digits) is rejected, as JavaScript reads it as Infinity.
- Errors (unknown operator or symbol, wrong arity, a non-integer where an integer is required,
  a value outside a function's domain, division by zero, a non-finite result or float overflow,
  no true ``Which`` branch) raise :class:`MathJSONError`; ``OverflowError`` never escapes.
  Nothing is coerced silently.

Standard library only.
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from typing import Any

__all__ = ["MathJSONError", "OPERATORS", "RESERVED_SYMBOLS", "evaluate", "free_symbols"]

#: Matched with ``fullmatch``: ``$`` in ``match`` would also accept a trailing newline.
SYMBOL_PATTERN = re.compile(r"[a-zA-Z_][a-zA-Z0-9_]*")
#: Names that are never valid symbols (imaginary unit and Euler's number in Compute Engine).
RESERVED_SYMBOLS = frozenset({"i", "e"})
#: Symbols with a fixed meaning; they cannot be used as variable names.
CONSTANTS = {"Pi": math.pi}
TRUE = "True"

OPERATORS = frozenset({
    "Add", "Subtract", "Negate", "Multiply", "Divide", "Power", "Sqrt", "Exp", "Sin", "Cos",
    "Abs", "Floor", "Factorial", "Binomial", "Sum", "Product", "Which", "Equal", "Greater",
    "GreaterEqual",
})


class MathJSONError(ValueError):
    """An expression outside the ADR 0008 subset, or a value outside a function's domain."""


def _check_symbol_name(name: str) -> None:
    if not SYMBOL_PATTERN.fullmatch(name):
        raise MathJSONError(f"invalid symbol {name!r}")
    if name in RESERVED_SYMBOLS:
        raise MathJSONError(f"the symbol {name!r} is reserved and never used (ADR 0008)")


def _number(value: Any, where: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise MathJSONError(f"{where}: expected a finite number, got {value!r}")
    return _to_float(value, where)


def _to_float(value: int | float, where: str) -> float:
    """``float(value)``, finite, or MathJSONError (an int beyond the float range overflows)."""
    try:
        result = float(value)
    except OverflowError:
        # No repr: very long ints also exceed the int-to-str digit limit.
        raise MathJSONError(f"{where}: an integer too large for a float") from None
    if not math.isfinite(result):
        raise MathJSONError(f"{where}: expected a finite number, got {value!r}")
    return result


MAX_FACTORIAL = 170  # largest n with a finite n! in double precision
MAX_ITERATIONS = 1_000_000  # most terms of a Sum or Product (same as mathjson.ts)
MAX_SAFE_INTEGER = 2**53 - 1


def _binomial(n: int, k: int) -> float:
    """C(n, k) with the same multiplicative algorithm as mathjson.ts: divide before multiplying,
    stop as soon as the value is no longer finite."""
    if k > n:
        return 0.0
    kk = min(k, n - k)
    result = 1.0
    for j in range(1, kk + 1):
        result = (result / j) * (n - kk + j)
        if not math.isfinite(result):
            return math.inf
    return float(round(result)) if result < 2.0**53 else result


def _integer(value: float, where: str) -> int:
    if not math.isfinite(value) or not float(value).is_integer():
        raise MathJSONError(f"{where}: expected an integer, got {value!r}")
    return int(value)


def _arity(op: str, args: list, count: int) -> None:
    if len(args) != count:
        raise MathJSONError(f"{op} takes {count} argument(s), got {len(args)}")


def _finite(value: float, op: str) -> float:
    if not math.isfinite(value):
        raise MathJSONError(f"{op}: result is not finite")
    return value


def evaluate(expr: Any, variables: Mapping[str, float] | None = None) -> float:
    """Evaluate ``expr`` with the given variable values and return a float.

    ``variables`` maps symbol names to numbers. Raises :class:`MathJSONError`, also for float
    overflow anywhere in the evaluation (``OverflowError`` is converted, never raised).
    """
    try:
        return _evaluate(expr, variables)
    except OverflowError as error:
        raise MathJSONError(f"float overflow: {error}") from None


def _evaluate(expr: Any, variables: Mapping[str, float] | None) -> float:
    scope: dict[str, float] = {}
    for name, value in (variables or {}).items():
        _check_symbol_name(name)
        if name in CONSTANTS or name == TRUE:
            raise MathJSONError(f"{name!r} is a constant and cannot be a variable")
        scope[name] = _number(value, f"variable {name}")
    result = _eval(expr, scope)
    if isinstance(result, bool):
        raise MathJSONError("the expression is a condition, not a number")
    return result


def _eval(expr: Any, scope: dict[str, float]) -> float | bool:
    if isinstance(expr, bool):
        raise MathJSONError(f"JSON booleans are not part of the subset: {expr!r}")
    if isinstance(expr, (int, float)):
        return _to_float(expr, "number")
    if isinstance(expr, str):
        _check_symbol_name(expr)
        if expr in CONSTANTS:
            return CONSTANTS[expr]
        if expr == TRUE:
            return True
        if expr not in scope:
            raise MathJSONError(f"unbound symbol {expr!r}")
        return scope[expr]
    if isinstance(expr, list):
        if not expr or not isinstance(expr[0], str):
            raise MathJSONError(f"a function expression starts with an operator name: {expr!r}")
        op, args = expr[0], expr[1:]
        if op not in OPERATORS:
            raise MathJSONError(f"unknown operator {op!r}")
        return _apply(op, args, scope)
    raise MathJSONError(f"not a MathJSON expression in the subset: {expr!r}")


def _num(expr: Any, scope: dict[str, float], op: str) -> float:
    value = _eval(expr, scope)
    if isinstance(value, bool):
        raise MathJSONError(f"{op}: a condition is not a number")
    return value


def _apply(op: str, args: list, scope: dict[str, float]) -> float | bool:
    if op in ("Sum", "Product"):
        return _big_operator(op, args, scope)
    if op == "Which":
        return _which(args, scope)

    if op == "Add":
        return _finite(math.fsum(_num(a, scope, op) for a in args), op)
    if op == "Multiply":
        result = 1.0
        for a in args:
            result *= _num(a, scope, op)
        return _finite(result, op)
    if op == "Subtract":
        _arity(op, args, 2)
        return _finite(_num(args[0], scope, op) - _num(args[1], scope, op), op)
    if op == "Negate":
        _arity(op, args, 1)
        return -_num(args[0], scope, op)
    if op == "Divide":
        _arity(op, args, 2)
        numerator, denominator = _num(args[0], scope, op), _num(args[1], scope, op)
        if denominator == 0:
            raise MathJSONError("Divide: division by zero")
        return _finite(numerator / denominator, op)
    if op == "Power":
        _arity(op, args, 2)
        base, exponent = _num(args[0], scope, op), _num(args[1], scope, op)
        try:
            return _finite(math.pow(base, exponent), op)
        except (ValueError, OverflowError) as error:
            raise MathJSONError(f"Power({base!r}, {exponent!r}): {error}") from None
    if op in ("Equal", "Greater", "GreaterEqual"):
        _arity(op, args, 2)
        left, right = _num(args[0], scope, op), _num(args[1], scope, op)
        return {"Equal": left == right, "Greater": left > right, "GreaterEqual": left >= right}[op]
    if op == "Binomial":
        _arity(op, args, 2)
        n = _integer(_num(args[0], scope, op), "Binomial n")
        k = _integer(_num(args[1], scope, op), "Binomial k")
        if n < 0 or k < 0:
            raise MathJSONError(f"Binomial({n}, {k}): arguments must be non-negative")
        return _finite(_binomial(n, k), f"Binomial({n}, {k})")

    _arity(op, args, 1)
    x = _num(args[0], scope, op)
    if op == "Sqrt":
        if x < 0:
            raise MathJSONError(f"Sqrt of a negative number {x!r}")
        return math.sqrt(x)
    if op == "Exp":
        try:
            return _finite(math.exp(x), op)
        except OverflowError:
            raise MathJSONError(f"Exp({x!r}) overflows") from None
    if op == "Sin":
        return math.sin(x)
    if op == "Cos":
        return math.cos(x)
    if op == "Abs":
        return abs(x)
    if op == "Floor":
        return float(math.floor(x))
    if op == "Factorial":
        n = _integer(x, "Factorial")
        if n < 0:
            raise MathJSONError(f"Factorial of a negative integer {n}")
        if n > MAX_FACTORIAL:
            raise MathJSONError(f"Factorial({n}) overflows a float")
        return float(math.factorial(n))
    raise MathJSONError(f"unknown operator {op!r}")  # pragma: no cover (OPERATORS is checked first)


def _big_operator(op: str, args: list, scope: dict[str, float]) -> float:
    _arity(op, args, 2)
    body, limits = args
    if not (isinstance(limits, list) and len(limits) == 4 and limits[0] == "Limits"):
        raise MathJSONError(f'{op} needs ["Limits", index, lo, hi] as its second argument, got {limits!r}')
    _, index, lo_expr, hi_expr = limits
    if not isinstance(index, str):
        raise MathJSONError(f"{op}: the index must be a symbol, got {index!r}")
    _check_symbol_name(index)
    if index in CONSTANTS or index == TRUE:
        raise MathJSONError(f"{op}: {index!r} cannot be an index")
    lo = _integer(_num(lo_expr, scope, op), f"{op} lower bound")
    hi = _integer(_num(hi_expr, scope, op), f"{op} upper bound")
    # Same limits as mathjson.ts (GPT review of Phase 5): safe integers and at most MAX_ITERATIONS terms.
    if abs(lo) > MAX_SAFE_INTEGER or abs(hi) > MAX_SAFE_INTEGER:
        raise MathJSONError(f"{op}: bounds must be safe integers (|v| <= 2^53 - 1), got {lo} and {hi}")
    if hi - lo + 1 > MAX_ITERATIONS:
        raise MathJSONError(f"{op}: more than {MAX_ITERATIONS} terms ({lo} to {hi})")
    inner = dict(scope)
    if op == "Sum":
        terms = []
        for value in range(lo, hi + 1):
            inner[index] = float(value)
            terms.append(_num(body, inner, op))
        return _finite(math.fsum(terms), op)  # empty sum: 0
    result = 1.0
    for value in range(lo, hi + 1):
        inner[index] = float(value)
        result *= _num(body, inner, op)
    return _finite(result, op)  # empty product: 1


def _which(args: list, scope: dict[str, float]) -> float:
    if not args or len(args) % 2 != 0:
        raise MathJSONError("Which takes condition/value pairs")
    for condition, value in zip(args[0::2], args[1::2]):
        test = _eval(condition, scope)
        if not isinstance(test, bool):
            raise MathJSONError(f"Which: condition {condition!r} is not a comparison or True")
        if test:
            return _num(value, scope, "Which")
    raise MathJSONError("Which: no condition is true")


def free_symbols(expr: Any) -> set[str]:
    """Symbols that must be given as variables (constants and bound indices excluded)."""
    found: set[str] = set()

    def walk(node: Any, bound: frozenset[str]) -> None:
        if isinstance(node, str):
            if node not in CONSTANTS and node != TRUE and node not in bound:
                found.add(node)
        elif isinstance(node, list) and node and isinstance(node[0], str):
            if node[0] in ("Sum", "Product") and len(node) == 3 and isinstance(node[2], list) and len(node[2]) == 4:
                _, body, (_, index, lo, hi) = node
                walk(lo, bound)
                walk(hi, bound)
                walk(body, bound | {index} if isinstance(index, str) else bound)
            else:
                for child in node[1:]:
                    walk(child, bound)

    walk(expr, frozenset())
    return found
