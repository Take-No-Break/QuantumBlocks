/**
 * Evaluator for the MathJSON subset of formulas.json (docs/decisions/0008-ai-interface.md).
 *
 * The `expr` field of every formula is a project-defined structural subset of MathJSON
 * (https://mathlive.io/math-json/). This module evaluates exactly that subset, with the same
 * semantics as the Python evaluator in services/compute/src/quantumblocks_compute/mathjson.py:
 *
 * - Numbers are finite JSON numbers.
 * - Symbols are strings matching ^[a-zA-Z_][a-zA-Z0-9_]*$. This is a restriction of MathJSON,
 *   which also allows backtick-quoted and some non-Latin names. `Pi` is the constant π and `True`
 *   is the default condition of `Which`; both are symbols, not operators (["Pi"] is rejected).
 *   The names `i` and `e` are never accepted, not even as a bound index: Compute Engine reads
 *   them as the imaginary unit and Euler's number. Every other name is an ordinary variable,
 *   including names that JavaScript objects inherit ("constructor", "toString", "__proto__").
 * - Operators: Add, Subtract, Negate, Multiply, Divide, Power, Sqrt, Exp, Sin, Cos, Abs, Floor,
 *   Factorial, Binomial, Sum and Product with ["Limits", index, lo, hi] (inclusive integer
 *   bounds), Which, Equal, Greater and GreaterEqual. Anything else is rejected.
 * - An empty Sum is 0 and an empty Product is 1 (hi < lo). Add and Multiply with no arguments
 *   are 0 and 1 likewise.
 * - Power with exponent 0 is 1, also for base 0 (Math.pow). The formulas write integer powers of
 *   variables as ["Product", x, ["Limits", "q", 1, n]] anyway, so that Compute Engine, which
 *   evaluates 0^0 as indeterminate, gives the same result.
 * - Add and Sum use compensated (Neumaier) summation, close to Python's math.fsum.
 * - Errors (unknown operator or symbol, wrong arity, a non-integer where an integer is required,
 *   a value outside a function's domain, division by zero, a non-finite result, no true Which
 *   branch) throw MathJsonError. Nothing is coerced silently.
 */

export type MathJsonExpr = number | string | readonly MathJsonExpr[];

export class MathJsonError extends Error {
  override readonly name = "MathJsonError";
}

const SYMBOL_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** Names that are never valid symbols (imaginary unit and Euler's number in Compute Engine). */
export const RESERVED_SYMBOLS: ReadonlySet<string> = new Set(["i", "e"]);

/**
 * Constant symbols. A Map, not an object literal: a lookup in a plain object also finds the
 * members inherited from Object.prototype ("constructor", "toString", "__proto__", …), all of
 * which are valid symbol names here.
 */
const CONSTANTS: ReadonlyMap<string, number> = new Map([["Pi", Math.PI]]);
const TRUE = "True";

/** The operators of the ADR 0008 subset. */
export const MATHJSON_OPERATORS: ReadonlySet<string> = new Set([
  "Add",
  "Subtract",
  "Negate",
  "Multiply",
  "Divide",
  "Power",
  "Sqrt",
  "Exp",
  "Sin",
  "Cos",
  "Abs",
  "Floor",
  "Factorial",
  "Binomial",
  "Sum",
  "Product",
  "Which",
  "Equal",
  "Greater",
  "GreaterEqual",
]);

type Value = number | boolean;
type Scope = ReadonlyMap<string, number>;

function checkSymbolName(name: string): void {
  if (!SYMBOL_PATTERN.test(name)) throw new MathJsonError(`invalid symbol ${JSON.stringify(name)}`);
  if (RESERVED_SYMBOLS.has(name)) {
    throw new MathJsonError(`the symbol ${JSON.stringify(name)} is reserved and never used (ADR 0008)`);
  }
}

function finite(value: number, op: string): number {
  if (!Number.isFinite(value)) throw new MathJsonError(`${op}: result is not finite`);
  return value;
}

function integer(value: number, where: string): number {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new MathJsonError(`${where}: expected an integer, got ${value}`);
  }
  return value;
}

function arity(op: string, args: readonly unknown[], count: number): void {
  if (args.length !== count) throw new MathJsonError(`${op} takes ${count} argument(s), got ${args.length}`);
}

/** Neumaier's compensated sum. */
function compensatedSum(values: Iterable<number>): number {
  let sum = 0;
  let compensation = 0;
  for (const v of values) {
    const t = sum + v;
    compensation += Math.abs(sum) >= Math.abs(v) ? sum - t + v : v - t + sum;
    sum = t;
  }
  return sum + compensation;
}

/** Exact for n ≤ 22 (n! < 2^53 · small factor); a correctly growing double beyond. */
/** Largest n with a finite n! in double precision; larger n is "not finite" without looping. */
export const MAX_FACTORIAL = 170;
/** Most terms a Sum or Product may have, and the bound range that is accepted (both evaluators). */
export const MAX_ITERATIONS = 1_000_000;

function factorialOf(n: number): number {
  if (n > MAX_FACTORIAL) return Infinity;
  let f = 1;
  for (let k = 2; k <= n; k++) f *= k;
  return f;
}

/**
 * C(n, k) by the multiplicative formula, dividing before multiplying so that no intermediate value
 * overflows when the result is finite (C(1024, 512) ~ 4.48e306). It stops as soon as the value is
 * no longer finite, so huge n cannot loop for long. The Python evaluator uses the same algorithm
 * (GPT review of Phase 5).
 */
function binomialOf(n: number, k: number): number {
  if (k > n) return 0;
  const kk = Math.min(k, n - k);
  let result = 1;
  for (let j = 1; j <= kk; j++) {
    result = (result / j) * (n - kk + j);
    if (!Number.isFinite(result)) return Infinity;
  }
  return result < 2 ** 53 ? Math.round(result) : result;
}

/**
 * Evaluates `expr` with the given variable values and returns a number.
 * `variables` maps symbol names to numbers. Throws MathJsonError.
 */
export function evaluateMathJson(expr: unknown, variables: Readonly<Record<string, number>> = {}): number {
  const scope = new Map<string, number>();
  for (const [name, value] of Object.entries(variables)) {
    checkSymbolName(name);
    if (CONSTANTS.has(name) || name === TRUE) throw new MathJsonError(`${JSON.stringify(name)} is a constant and cannot be a variable`);
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new MathJsonError(`variable ${name}: expected a finite number, got ${String(value)}`);
    }
    scope.set(name, value);
  }
  const result = evaluate(expr, scope);
  if (typeof result === "boolean") throw new MathJsonError("the expression is a condition, not a number");
  // Every branch of evaluate returns a finite number or throws; this guard keeps that promise
  // if a branch is ever added that does not.
  if (typeof result !== "number" || !Number.isFinite(result)) throw new MathJsonError("the result is not a finite number");
  return result;
}

function evaluate(expr: unknown, scope: Scope): Value {
  if (typeof expr === "boolean") throw new MathJsonError(`JSON booleans are not part of the subset: ${expr}`);
  if (typeof expr === "number") {
    if (!Number.isFinite(expr)) throw new MathJsonError(`non-finite number ${expr}`);
    return expr;
  }
  if (typeof expr === "string") {
    checkSymbolName(expr);
    const constant = CONSTANTS.get(expr);
    if (constant !== undefined) return constant;
    if (expr === TRUE) return true;
    const value = scope.get(expr);
    if (value === undefined) throw new MathJsonError(`unbound symbol ${JSON.stringify(expr)}`);
    return value;
  }
  if (Array.isArray(expr)) {
    const [op, ...args] = expr as unknown[];
    if (typeof op !== "string") {
      throw new MathJsonError(`a function expression starts with an operator name: ${JSON.stringify(expr)}`);
    }
    if (!MATHJSON_OPERATORS.has(op)) throw new MathJsonError(`unknown operator ${JSON.stringify(op)}`);
    return apply(op, args, scope);
  }
  throw new MathJsonError(`not a MathJSON expression in the subset: ${JSON.stringify(expr)}`);
}

function num(expr: unknown, scope: Scope, op: string): number {
  const value = evaluate(expr, scope);
  if (typeof value === "boolean") throw new MathJsonError(`${op}: a condition is not a number`);
  return value;
}

function apply(op: string, args: readonly unknown[], scope: Scope): Value {
  switch (op) {
    case "Sum":
    case "Product":
      return bigOperator(op, args, scope);
    case "Which":
      return which(args, scope);
    case "Add":
      return finite(compensatedSum(args.map((a) => num(a, scope, op))), op);
    case "Multiply": {
      let result = 1;
      for (const a of args) result *= num(a, scope, op);
      return finite(result, op);
    }
    case "Subtract":
      arity(op, args, 2);
      return finite(num(args[0], scope, op) - num(args[1], scope, op), op);
    case "Negate":
      arity(op, args, 1);
      return -num(args[0], scope, op);
    case "Divide": {
      arity(op, args, 2);
      const numerator = num(args[0], scope, op);
      const denominator = num(args[1], scope, op);
      if (denominator === 0) throw new MathJsonError("Divide: division by zero");
      return finite(numerator / denominator, op);
    }
    case "Power": {
      arity(op, args, 2);
      const base = num(args[0], scope, op);
      const exponent = num(args[1], scope, op);
      if (base < 0 && !Number.isInteger(exponent)) {
        throw new MathJsonError(`Power(${base}, ${exponent}): negative base with a non-integer exponent`);
      }
      if (base === 0 && exponent < 0) throw new MathJsonError(`Power(0, ${exponent}): division by zero`);
      return finite(Math.pow(base, exponent), op);
    }
    case "Equal":
    case "Greater":
    case "GreaterEqual": {
      arity(op, args, 2);
      const left = num(args[0], scope, op);
      const right = num(args[1], scope, op);
      return op === "Equal" ? left === right : op === "Greater" ? left > right : left >= right;
    }
    case "Binomial": {
      arity(op, args, 2);
      const n = integer(num(args[0], scope, op), "Binomial n");
      const k = integer(num(args[1], scope, op), "Binomial k");
      if (n < 0 || k < 0) throw new MathJsonError(`Binomial(${n}, ${k}): arguments must be non-negative`);
      return finite(binomialOf(n, k), op);
    }
    default:
      break;
  }

  arity(op, args, 1);
  const x = num(args[0], scope, op);
  switch (op) {
    case "Sqrt":
      if (x < 0) throw new MathJsonError(`Sqrt of a negative number ${x}`);
      return Math.sqrt(x);
    case "Exp":
      return finite(Math.exp(x), op);
    case "Sin":
      return Math.sin(x);
    case "Cos":
      return Math.cos(x);
    case "Abs":
      return Math.abs(x);
    case "Floor":
      return Math.floor(x);
    case "Factorial": {
      const n = integer(x, "Factorial");
      if (n < 0) throw new MathJsonError(`Factorial of a negative integer ${n}`);
      return finite(factorialOf(n), op);
    }
    default:
      throw new MathJsonError(`unknown operator ${JSON.stringify(op)}`);
  }
}

function bigOperator(op: "Sum" | "Product", args: readonly unknown[], scope: Scope): number {
  arity(op, args, 2);
  const [body, limits] = args;
  if (!Array.isArray(limits) || limits.length !== 4 || limits[0] !== "Limits") {
    throw new MathJsonError(`${op} needs ["Limits", index, lo, hi] as its second argument, got ${JSON.stringify(limits)}`);
  }
  const [, index, loExpr, hiExpr] = limits as unknown[];
  if (typeof index !== "string") throw new MathJsonError(`${op}: the index must be a symbol, got ${JSON.stringify(index)}`);
  checkSymbolName(index);
  if (CONSTANTS.has(index) || index === TRUE) throw new MathJsonError(`${op}: ${JSON.stringify(index)} cannot be an index`);
  const lo = integer(num(loExpr, scope, op), `${op} lower bound`);
  const hi = integer(num(hiExpr, scope, op), `${op} upper bound`);
  // Bounds beyond 2^53 cannot be stepped by 1 (v + 1 === v), and long loops would block the
  // caller: both evaluators reject them (GPT review of Phase 5).
  if (!Number.isSafeInteger(lo) || !Number.isSafeInteger(hi)) throw new MathJsonError(`${op}: bounds must be safe integers (|v| <= 2^53 - 1), got ${lo} and ${hi}`);
  if (hi - lo + 1 > MAX_ITERATIONS) throw new MathJsonError(`${op}: more than ${MAX_ITERATIONS} terms (${lo} to ${hi})`);
  const inner = new Map(scope);
  if (op === "Sum") {
    const terms: number[] = [];
    for (let v = lo; v <= hi; v++) {
      inner.set(index, v);
      terms.push(num(body, inner, op));
    }
    return finite(compensatedSum(terms), op);
  }
  let result = 1;
  for (let v = lo; v <= hi; v++) {
    inner.set(index, v);
    result *= num(body, inner, op);
  }
  return finite(result, op);
}

function which(args: readonly unknown[], scope: Scope): number {
  if (args.length === 0 || args.length % 2 !== 0) throw new MathJsonError("Which takes condition/value pairs");
  for (let i = 0; i < args.length; i += 2) {
    const test = evaluate(args[i], scope);
    if (typeof test !== "boolean") {
      throw new MathJsonError(`Which: condition ${JSON.stringify(args[i])} is not a comparison or True`);
    }
    if (test) return num(args[i + 1], scope, "Which");
  }
  throw new MathJsonError("Which: no condition is true");
}

/** Symbols that must be given as variables (constants and bound indices excluded). */
export function freeSymbols(expr: unknown): Set<string> {
  const found = new Set<string>();
  const walk = (node: unknown, bound: ReadonlySet<string>): void => {
    if (typeof node === "string") {
      if (!CONSTANTS.has(node) && node !== TRUE && !bound.has(node)) found.add(node);
      return;
    }
    if (!Array.isArray(node) || typeof node[0] !== "string") return;
    const limits = node[2] as unknown;
    if ((node[0] === "Sum" || node[0] === "Product") && node.length === 3 && Array.isArray(limits) && limits.length === 4) {
      const [, index, lo, hi] = limits as unknown[];
      walk(lo, bound);
      walk(hi, bound);
      walk(node[1], typeof index === "string" ? new Set([...bound, index]) : bound);
      return;
    }
    for (const child of node.slice(1)) walk(child, bound);
  };
  walk(expr, new Set());
  return found;
}
