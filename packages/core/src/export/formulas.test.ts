// formulas.json (SPEC §6.4, ADR 0008): every test vector reproduces with the MathJSON evaluator AND
// with the existing implementations (orbital.ts, glyph.ts) to 1e-10 relative; the orbital vectors are
// the shared tier-A vectors; packages/core/test-vectors/formulas.json is exactly what buildFormulas
// generates.
//
// To regenerate the committed file after a deliberate change:
//   QB_WRITE_FORMULAS=1 npx vitest run packages/core/src/export/formulas.test.ts
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { polygonVertices, probabilityCircleRadius, schematicShellRadii } from "../glyph.js";
import { evaluateMathJson, freeSymbols, MATHJSON_OPERATORS, RESERVED_SYMBOLS } from "../mathjson.js";
import { eyringRate, halfLife, uncertaintyFactor } from "../lifetime.js";
import { laguerre, meanRadius, radial, realSphericalHarmonic } from "../orbital.js";
import { buildFormulas, DENSITY_CASES, formulasJsonText, PSI_CASES, RADIAL_CASES, type Formula, type FormulaId, type TierACase } from "./formulas.js";
import { bySymbol, EXPORT_SCHEMA_ID, exportAjv, readJson, repoRoot } from "./test-fixtures.js";

const generic = buildFormulas({ kind: "generic" });
const byId = new Map(generic.formulas.map((f) => [f.id, f]));
const formula = (id: FormulaId): Formula => byId.get(id)!;
const close = (actual: number, expected: number, relative: number) => Math.abs(actual - expected) <= relative * Math.abs(expected);

/** ψ = R·Y from spherical inputs, with the existing TypeScript functions. */
const psiSpherical = (v: Record<string, number>) => radial(v.n!, v.l!, v.zeff!, v.r!) * realSphericalHarmonic(v.l!, v.m!, v.theta!, v.phi!);

/** The existing implementation of each formula, evaluated on the test-vector inputs. */
const IMPLEMENTATIONS: Partial<Record<FormulaId, (v: Record<string, number>) => number>> = {
  "orbital.laguerre": (v) => laguerre(v.k!, v.alpha!, v.x!),
  "orbital.radial": (v) => radial(v.n!, v.l!, v.zeff!, v.r!),
  "orbital.angular": (v) => realSphericalHarmonic(v.l!, v.m!, v.theta!, v.phi!),
  "orbital.psi": psiSpherical,
  "orbital.mean_radius": (v) => meanRadius(v.n!, v.l!, v.zeff!),
  "orbital.isosurface": (v) => psiSpherical(v) ** 2,
  "glyph.corner_x": (v) => polygonVertices(v.N!, v.R!, { x: v.cx!, y: 0 })[v.k!]!.x,
  "glyph.corner_y": (v) => polygonVertices(v.N!, v.R!, { x: 0, y: v.cy! })[v.k!]!.y,
  "glyph.probability_radius": (v) => probabilityCircleRadius(v.N!, v.R!),
  "glyph.shell_radius": (v) => schematicShellRadii(v.n!, v.R!)[v.shell! - 1]!,
  "lifetime.eyring_rate": (v) => eyringRate(v.dG!, v.T!, v.kappa!),
  "lifetime.half_life": (v) => halfLife(eyringRate(v.dG!, v.T!, v.kappa!)),
  "lifetime.uncertainty_factor": (v) => uncertaintyFactor(v.delta!, v.T!),
};

describe("formulas.json content", () => {
  it("has exactly the formula ids of ADR 0008 and ADR 0010", () => {
    expect(generic.formulas.map((f) => f.id).sort()).toEqual(
      [
        "glyph.corner_x",
        "glyph.corner_y",
        "glyph.probability_radius",
        "glyph.shell_radius",
        "orbital.angular",
        "orbital.isosurface",
        "orbital.laguerre",
        "orbital.mean_radius",
        "orbital.psi",
        "orbital.radial",
        "zeff.slater",
        "lifetime.eyring_rate",
        "lifetime.half_life",
        "lifetime.uncertainty_factor",
        "lifetime.class",
      ].sort(),
    );
  });

  it("every expr uses only the subset operators and never the symbols i and e", () => {
    const walk = (node: unknown, found: Set<string>) => {
      if (typeof node === "string") found.add(node);
      if (Array.isArray(node)) {
        if (typeof node[0] === "string" && node[0] !== "Limits") expect(MATHJSON_OPERATORS.has(node[0]), node[0]).toBe(true);
        node.forEach((child, k) => (k === 0 ? undefined : walk(child, found)));
      }
    };
    for (const f of generic.formulas) {
      if (!f.expr) continue;
      const symbols = new Set<string>();
      walk(f.expr, symbols);
      for (const reserved of RESERVED_SYMBOLS) expect(symbols.has(reserved), `${f.id} uses ${reserved}`).toBe(false);
    }
  });

  it("every expr's free symbols are declared variables, and every test vector gives exactly those inputs", () => {
    for (const f of generic.formulas) {
      if (!f.expr) continue;
      const free = [...freeSymbols(f.expr)].sort();
      const declared = new Set(f.variables.map((v) => v.symbol));
      for (const s of free) expect(declared.has(s), `${f.id}: ${s} not declared`).toBe(true);
      for (const v of f.test_vectors) expect(Object.keys(v.inputs).sort(), f.id).toEqual(free);
    }
  });

  it("only zeff.slater and lifetime.class lack an expr, and the definitions are present", () => {
    expect(generic.formulas.filter((f) => !f.expr).map((f) => f.id)).toEqual(["zeff.slater", "lifetime.class"]);
    expect(formula("lifetime.class").definition).toMatch(/floor\(log10/);
    expect(formula("orbital.isosurface").definition).toMatch(/90|fraction/);
    expect(formula("zeff.slater").definition).toMatch(/0\.35/);
  });

  it("every test vector reproduces with the MathJSON evaluator and with the existing implementation (1e-10 relative)", () => {
    let count = 0;
    const failures: string[] = [];
    for (const f of generic.formulas) {
      const implementation = IMPLEMENTATIONS[f.id];
      if (f.test_vectors.length > 0) expect(implementation, f.id).toBeDefined();
      for (const v of f.test_vectors) {
        count++;
        expect(v.tolerance.relative).toBe(1e-10);
        expect(v.expected).not.toBe(0);
        const evaluated = evaluateMathJson(f.expr, v.inputs);
        const reference = implementation!(v.inputs as Record<string, number>);
        if (!close(evaluated, v.expected, v.tolerance.relative)) failures.push(`${f.id} mathjson ${JSON.stringify(v.inputs)}: ${evaluated} vs ${v.expected}`);
        if (!close(reference, v.expected, v.tolerance.relative)) failures.push(`${f.id} implementation ${JSON.stringify(v.inputs)}: ${reference} vs ${v.expected}`);
      }
    }
    expect(failures).toEqual([]);
    expect(count).toBeGreaterThan(150);
  });

  it("the orbital vectors are the shared tier-A vectors (same points, same Python values)", () => {
    const tierA = readJson("packages/core/test-vectors/tier-a-orbitals.json") as { cases: (TierACase & { psi: number; radial: number })[] };
    const find = (c: TierACase) => tierA.cases.find((t) => t.n === c.n && t.l === c.l && t.m === c.m && t.zeff === c.zeff && t.x === c.x && t.y === c.y && t.z === c.z);
    expect(PSI_CASES).toHaveLength(78);
    for (const c of PSI_CASES) {
      const t = find(c);
      expect(t, JSON.stringify(c)).toBeDefined();
      const v = formula("orbital.psi").test_vectors.find((x) => x.inputs.n === c.n && x.inputs.l === c.l && x.inputs.m === c.m)!;
      expect(close(v.expected, t!.psi, 1e-10)).toBe(true);
    }
    for (const c of [...RADIAL_CASES, ...DENSITY_CASES]) expect(find(c), JSON.stringify(c)).toBeDefined();
    for (const c of RADIAL_CASES) {
      const t = find(c)!;
      const v = formula("orbital.radial").test_vectors.find((x) => x.inputs.n === c.n && x.inputs.l === c.l && x.inputs.zeff === c.zeff)!;
      expect(close(v.expected, t.radial, 1e-10)).toBe(true);
    }
  });

  it("covers the edge cases r = 0, θ = 0 and θ = π/2 (where a plain Power form would hit 0^0)", () => {
    expect(formula("orbital.radial").test_vectors.some((v) => v.inputs.r === 0)).toBe(true);
    expect(formula("orbital.angular").test_vectors.some((v) => v.inputs.theta === 0)).toBe(true);
    expect(formula("orbital.angular").test_vectors.some((v) => v.inputs.theta === Math.PI / 2)).toBe(true);
    expect(formula("orbital.laguerre").test_vectors.some((v) => v.inputs.x === 0)).toBe(true);
    // 3d with Z_eff = 2: ⟨r⟩ = (27 − 6)/4 = 5.25 bohr.
    expect(evaluateMathJson(formula("orbital.mean_radius").expr, { n: 3, l: 2, zeff: 2 })).toBe(5.25);
  });

  it("validates against the formulasFile definition of schemas/export.schema.json", () => {
    const ajv = exportAjv();
    const validate = ajv.getSchema(`${EXPORT_SCHEMA_ID}#/$defs/formulasFile`)!;
    const o = bySymbol.get("O")!;
    for (const file of [generic, buildFormulas({ kind: "element", element: o }), buildFormulas({ kind: "molecule", id: "H2O", elements: [bySymbol.get("H")!, o] })]) {
      expect(validate(JSON.parse(JSON.stringify(file))), ajv.errorsText(validate.errors)).toBe(true);
    }
  });

  it("element parameters name the element's Z_eff and glyph values", () => {
    const o = buildFormulas({ kind: "element", element: bySymbol.get("O")! });
    const of = (id: FormulaId) => o.formulas.find((f) => f.id === id)!.parameters as Record<string, unknown>;
    const orbitals = of("orbital.psi").orbitals as { label: string; zeff: number; zeff_method: string }[];
    expect(orbitals.find((x) => x.label === "2p_x")).toMatchObject({ zeff: 4.55, zeff_method: "slater-1930" });
    expect(of("glyph.corner_x")).toMatchObject({ element: "O", R: 80, valence: { N: 6 }, slots: { N: 8 } });
    expect(of("glyph.shell_radius")).toMatchObject({ n: 2, shells: [{ shell: 1, electrons: 2, radius: 40 }] });
    expect(of("zeff.slater")).toMatchObject({ element: "O", values: [{ subshell: "1s", value: 7.7 }, { subshell: "2s", value: 4.55 }, { subshell: "2p", value: 4.55 }] });
    // The test vectors are the same in every context.
    expect(o.formulas.map((f) => f.test_vectors)).toEqual(generic.formulas.map((f) => f.test_vectors));
  });
});

describe("packages/core/test-vectors/formulas.json", () => {
  const path = join(repoRoot, "packages", "core", "test-vectors", "formulas.json");
  const text = formulasJsonText(generic);

  it("is reproducible: buildFormulas gives the same text twice", () => {
    expect(formulasJsonText(buildFormulas({ kind: "generic" }))).toBe(text);
  });

  it("equals the generated file (regenerate with QB_WRITE_FORMULAS=1)", () => {
    if (process.env.QB_WRITE_FORMULAS === "1") writeFileSync(path, text, "utf8");
    expect(readFileSync(path, "utf8").replace(/\r\n/g, "\n")).toBe(text);
  });
});
