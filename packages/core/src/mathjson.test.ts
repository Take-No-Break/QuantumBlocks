import { describe, expect, it } from "vitest";
import { evaluateMathJson, freeSymbols, MathJsonError } from "./mathjson.js";

const ev = evaluateMathJson;

describe("MathJSON subset evaluator", () => {
  it("evaluates numbers, symbols and Pi", () => {
    expect(ev(2.5)).toBe(2.5);
    expect(ev("x", { x: -3 })).toBe(-3);
    expect(ev("Pi")).toBe(Math.PI);
  });

  it("evaluates the arithmetic operators", () => {
    expect(ev(["Add", 1, 2, 3])).toBe(6);
    expect(ev(["Add"])).toBe(0);
    expect(ev(["Multiply"])).toBe(1);
    expect(ev(["Subtract", 5, 7])).toBe(-2);
    expect(ev(["Negate", "x"], { x: 4 })).toBe(-4);
    expect(ev(["Multiply", 2, "x", 3], { x: 0.5 })).toBe(3);
    expect(ev(["Divide", 1, 4])).toBe(0.25);
    expect(ev(["Power", 2, 10])).toBe(1024);
    expect(ev(["Power", -1, 3])).toBe(-1);
    expect(ev(["Power", 0, 0])).toBe(1);
    expect(ev(["Sqrt", 2])).toBe(Math.SQRT2);
    expect(ev(["Exp", 1])).toBe(Math.E);
    expect(ev(["Sin", ["Divide", "Pi", 2]])).toBe(1);
    expect(ev(["Cos", 0])).toBe(1);
    expect(ev(["Abs", -2])).toBe(2);
    expect(ev(["Floor", -1.5])).toBe(-2);
    expect(ev(["Factorial", 0])).toBe(1);
    expect(ev(["Factorial", 10])).toBe(3628800);
    expect(ev(["Binomial", 7, 3])).toBe(35);
    expect(ev(["Binomial", 3, 5])).toBe(0);
  });

  it("uses compensated summation", () => {
    expect(ev(["Add", 1e16, 1, -1e16])).toBe(1);
  });

  it("evaluates Sum and Product with inclusive bounds; empty sum 0, empty product 1", () => {
    expect(ev(["Sum", "j", ["Limits", "j", 1, 4]])).toBe(10);
    expect(ev(["Product", "j", ["Limits", "j", 1, 5]])).toBe(120);
    expect(ev(["Sum", "j", ["Limits", "j", 1, 0]])).toBe(0);
    expect(ev(["Product", "x", ["Limits", "q", 1, 0]], { x: 0 })).toBe(1);
    expect(ev(["Product", "x", ["Limits", "q", 1, "n"]], { x: 2, n: 3 })).toBe(8);
  });

  it("evaluates Which with comparisons and a True default", () => {
    const expr = ["Which", ["Equal", "m", 0], 10, ["Greater", "m", 0], 20, "True", 30];
    expect(ev(expr, { m: 0 })).toBe(10);
    expect(ev(expr, { m: 2 })).toBe(20);
    expect(ev(expr, { m: -1 })).toBe(30);
    expect(ev(["Which", ["GreaterEqual", "N", 3], 1, "True", 2], { N: 3 })).toBe(1);
    expect(() => ev(["Which", ["Greater", "x", 1], 1], { x: 0 })).toThrow(/no condition is true/);
    expect(() => ev(["Which", 1, 2])).toThrow(/not a comparison/);
  });

  it("rejects the reserved symbols i and e, also as a bound index", () => {
    expect(() => ev("i", { x: 1 })).toThrow(MathJsonError);
    expect(() => ev("e")).toThrow(/reserved/);
    expect(() => ev("x", { e: 1, x: 1 })).toThrow(/reserved/);
    expect(() => ev(["Sum", "i", ["Limits", "i", 0, 2]])).toThrow(/reserved/);
  });

  it("rejects symbol names with a trailing line break, as the Python evaluator does", () => {
    expect(() => ev("x\n", { "x\n": 1 })).toThrow(MathJsonError);
    expect(() => ev("e\n")).toThrow(MathJsonError);
    expect(() => ev("i\n")).toThrow(MathJsonError);
    expect(() => ev(["Sum", "j\n", ["Limits", "j\n", 0, 2]])).toThrow(MathJsonError);
  });

  it("rejects anything outside the subset", () => {
    expect(() => ev(["Ln", 2])).toThrow(/unknown operator "Ln"/);
    expect(() => ev(["Rational", 1, 2])).toThrow(/unknown operator/);
    expect(() => ev("y", { x: 1 })).toThrow(/unbound symbol/);
    expect(() => ev("1x")).toThrow(/invalid symbol/);
    expect(() => ev(true)).toThrow(/booleans/);
    expect(() => ev({ num: "1" })).toThrow(/not a MathJSON expression/);
    expect(() => ev([1, 2])).toThrow(/operator name/);
    expect(() => ev(["Sum", "j", ["Tuple", "j", 0, 2]])).toThrow(/Limits/);
    expect(() => ev(["Sum", "j", ["Limits", "j", 0, 1.5]])).toThrow(/integer/);
    expect(() => ev(["Subtract", 1])).toThrow(/2 argument/);
    expect(() => ev(["Divide", 1, 0])).toThrow(/division by zero/);
    expect(() => ev(["Sqrt", -1])).toThrow(/negative/);
    expect(() => ev(["Factorial", 1.5])).toThrow(/integer/);
    expect(() => ev(["Factorial", -1])).toThrow(/negative/);
    expect(() => ev(["Binomial", -1, 0])).toThrow(/non-negative/);
    expect(() => ev(["Power", -2, 0.5])).toThrow(/non-integer/);
    expect(() => ev(["Exp", 1000])).toThrow(/not finite/);
    expect(() => ev(["Equal", 1, 1])).toThrow(/condition/);
    expect(() => ev("x", { Pi: 3 } as Record<string, number>)).toThrow(/constant/);
    expect(() => ev(Infinity)).toThrow(/non-finite/);
  });

  // Names that every JavaScript object inherits from Object.prototype. They match the symbol
  // pattern, so they are ordinary variables, exactly as in the Python evaluator.
  const INHERITED = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__", "isPrototypeOf", "toLocaleString", "propertyIsEnumerable"];

  it("treats Object.prototype member names as ordinary symbols, never as constants", () => {
    for (const name of INHERITED) {
      // Unbound: an error, not the inherited function or object.
      expect(() => ev(name), name).toThrow(/unbound symbol/);
      expect(() => ev(["Sqrt", name]), name).toThrow(MathJsonError);
      expect(() => ev(["Which", "True", name]), name).toThrow(MathJsonError);
      // Bound: a variable like any other. JSON.parse makes "__proto__" an own property.
      const variables = JSON.parse(`{"${name}": 36}`) as Record<string, number>;
      expect(ev(name, variables), name).toBe(36);
      expect(ev(["Sqrt", name], variables), name).toBe(6);
      expect(ev(["Add", name, 1], variables), name).toBe(37);
      // Allowed as a Sum or Product index.
      expect(ev(["Sum", name, ["Limits", name, 1, 4]]), name).toBe(10);
      expect(ev(["Product", name, ["Limits", name, 1, 4]]), name).toBe(24);
      // A free symbol unless bound.
      expect([...freeSymbols(["Add", name, "x"])].sort(), name).toEqual([name, "x"].sort());
      expect([...freeSymbols(["Sum", name, ["Limits", name, 0, "k"]])], name).toEqual(["k"]);
    }
  });

  it("does not accept Object.prototype member names as operators, and Pi is not an operator", () => {
    for (const name of INHERITED) expect(() => ev([name, 1]), name).toThrow(/unknown operator/);
    expect(() => ev(["Pi"])).toThrow(/unknown operator "Pi"/);
    expect(() => ev(["True"])).toThrow(/unknown operator/);
  });

  it("returns only finite numbers", () => {
    const cases: [unknown, Record<string, number>?][] = [[1.5], ["x", { x: -2 }], [["Negate", 0]], [["Which", "True", "Pi"]], [["Floor", -0.5]], [["Sum", "j", ["Limits", "j", 1, 0]]]];
    for (const [expr, variables] of cases) {
      const value = ev(expr, variables);
      expect(typeof value).toBe("number");
      expect(Number.isFinite(value)).toBe(true);
    }
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(() => ev(bad)).toThrow(MathJsonError);
      expect(() => ev("x", { x: bad })).toThrow(MathJsonError);
    }
    expect(() => ev(["Multiply", 1e200, 1e200])).toThrow(/not finite/);
    expect(() => ev(["Power", 10, 400])).toThrow(/not finite/);
  });

  it("lists free symbols, excluding constants and bound indices", () => {
    const expr = ["Sum", ["Multiply", "x", "j", "Pi"], ["Limits", "j", 0, "k"]];
    expect([...freeSymbols(expr)].sort()).toEqual(["k", "x"]);
    expect([...freeSymbols(["Which", ["Equal", "m", 0], "a", "True", "b"])].sort()).toEqual(["a", "b", "m"]);
  });

  it("never loops on huge bounds or arguments (GPT review of Phase 5)", () => {
    expect(() => ev(["Sum", 1, ["Limits", "q", 9007199254740992, 9007199254740992]])).toThrow(/safe integers/);
    expect(() => ev(["Product", 1, ["Limits", "q", 9007199254740992, 9007199254740992]])).toThrow(/safe integers/);
    expect(() => ev(["Sum", 1, ["Limits", "q", 0, 1_000_000]])).toThrow(/more than 1000000 terms/);
    expect(ev(["Sum", 1, ["Limits", "q", 1, 1_000_000]])).toBe(1_000_000);
    expect(() => ev(["Factorial", 1e15])).toThrow(/not finite/);
    expect(() => ev(["Binomial", 1e15, 5e14])).toThrow(/not finite/);
  });

  it("computes binomials whose value fits a double without overflowing on the way", () => {
    const value = ev(["Binomial", 1024, 512]);
    expect(value / 4.481254552098971e306).toBeCloseTo(1, 12);
    expect(ev(["Binomial", 52, 5])).toBe(2598960);
    expect(() => ev(["Binomial", 1100, 550])).toThrow(/not finite/); // ~1e330: too large, reported
  });
});
