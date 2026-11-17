/**
 * formulas.json (SPEC §6.4, ADR 0008): every formula used to make the shapes, with LaTeX, a
 * MathJSON expression tree, variables and units, the parameters of this bundle, the reference
 * implementations and test vectors.
 *
 * buildFormulas is pure and deterministic (no timestamps), so the generic file in
 * packages/core/test-vectors/formulas.json can be regenerated and compared byte for byte.
 */

import type { ElementRecord } from "../element.js";
import { polygonVertices, probabilityCircleRadius, schematicShellRadii } from "../glyph.js";
import { glyphLayout } from "../glyph-layout.js";
import { ENCLOSING_FRACTION } from "../isosurface.js";
import { MATHJSON_OPERATORS, type MathJsonExpr } from "../mathjson.js";
import { laguerre, meanRadius, psi, radial, realSphericalHarmonic, REAL_ORBITAL_LABELS } from "../orbital.js";
import {
  ANGULAR_EXPR,
  CORNER_X_EXPR,
  CORNER_Y_EXPR,
  DENSITY_EXPR,
  EYRING_RATE_EXPR,
  HALF_LIFE_EXPR,
  LAGUERRE_EXPR,
  MEAN_RADIUS_EXPR,
  PROBABILITY_RADIUS_EXPR,
  PSI_EXPR,
  RADIAL_EXPR,
  SHELL_RADIUS_EXPR,
  UNCERTAINTY_FACTOR_EXPR,
} from "./formula-expressions.js";
import { eyringRate, halfLife, LIFETIME_BANDS, uncertaintyFactor } from "../lifetime.js";

export const FORMULAS_SCHEMA = "quantumblocks/formulas/1";
/** Relative tolerance of every test vector: |actual − expected| ≤ 1e-10 · |expected|. */
export const FORMULA_RELATIVE_TOLERANCE = 1e-10;
/** Default isosurface parameters (isosurface.ts orbitalMesh). */
export const DEFAULT_ISOSURFACE_FRACTION = 0.9;
export const DEFAULT_ISOSURFACE_GRID = 56;
/** Glyph radius used by the element view and the SVG export (SVG user units). */
export const DEFAULT_GLYPH_RADIUS = 80;

export type FormulaId =
  | "orbital.radial"
  | "orbital.laguerre"
  | "orbital.angular"
  | "orbital.psi"
  | "orbital.mean_radius"
  | "orbital.isosurface"
  | "glyph.corner_x"
  | "glyph.corner_y"
  | "glyph.probability_radius"
  | "glyph.shell_radius"
  | "zeff.slater"
  | "lifetime.eyring_rate"
  | "lifetime.half_life"
  | "lifetime.uncertainty_factor"
  | "lifetime.class";

export interface FormulaVariable {
  readonly symbol: string;
  readonly meaning: string;
  readonly unit: string;
}

export interface FormulaTestVector {
  readonly inputs: Readonly<Record<string, number>>;
  readonly expected: number;
  readonly tolerance: { readonly relative: number };
  /** Where the expected value comes from. */
  readonly source: string;
}

export interface Formula {
  readonly id: FormulaId;
  readonly name: string;
  readonly description: string;
  readonly latex: string;
  /** Absent only for definitions that are not closed forms (zeff.slater). */
  readonly expr?: MathJsonExpr;
  /** Text definition for quantities that are not closed forms (ADR 0008 extension of SPEC §6.4). */
  readonly definition?: string;
  readonly variables: readonly FormulaVariable[];
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly reference_implementation: { readonly typescript: string | null; readonly python: string | null };
  readonly test_vectors: readonly FormulaTestVector[];
}

export interface FormulasFile {
  readonly schema: typeof FORMULAS_SCHEMA;
  readonly description: string;
  readonly context: Readonly<Record<string, unknown>>;
  readonly conventions: Readonly<Record<string, string>>;
  readonly expr_format: {
    readonly name: string;
    readonly operators: readonly string[];
    readonly symbol_pattern: string;
    readonly reserved_symbols: readonly string[];
    readonly constants: Readonly<Record<string, string>>;
    readonly rules: readonly string[];
  };
  readonly evaluators: { readonly typescript: string; readonly python: string };
  readonly test_vector_rule: string;
  readonly formulas: readonly Formula[];
}

export interface IsosurfaceLevel {
  /** Orbital label, e.g. "2p_x". */
  readonly orbital: string;
  /** ψ level a = √c of the surfaces ψ = ±a, bohr^-3/2. */
  readonly psi_level: number;
  /** Density level c, bohr^-3. */
  readonly density_level: number;
}

export type FormulaContext =
  | { readonly kind: "generic" }
  | {
      readonly kind: "element";
      readonly element: ElementRecord;
      readonly glyphRadius?: number;
      readonly isosurface?: { readonly fraction: number; readonly gridSize: number; readonly levels: readonly IsosurfaceLevel[] };
    }
  | {
      readonly kind: "molecule";
      readonly id: string;
      /** Records of the elements in the molecule. */
      readonly elements: readonly ElementRecord[];
      /** Slot glyphs drawn for the atoms (corner count N and radius R). */
      readonly atomGlyphs?: readonly { readonly atom: string; readonly symbol: string; readonly corners: number; readonly radius: number }[];
    };

// ---------------------------------------------------------------- paths

const TS_ORBITAL = "packages/core/src/orbital.ts";
const PY_TIER_A = "services/compute/src/quantumblocks_compute/tier_a.py";
const TS_GLYPH = "packages/core/src/glyph.ts";
const TIER_A_VECTORS = "packages/core/test-vectors/tier-a-orbitals.json (Python tier_a.py, matched by orbital.ts to 1e-10)";

// ---------------------------------------------------------------- test vectors

const tolerance = { relative: FORMULA_RELATIVE_TOLERANCE } as const;

function vector(inputs: Record<string, number>, expected: number, source: string): FormulaTestVector {
  if (!Number.isFinite(expected) || expected === 0) throw new Error(`Test vector with expected value ${expected} (${JSON.stringify(inputs)})`);
  return { inputs, expected, tolerance, source };
}

/** A point of packages/core/test-vectors/tier-a-orbitals.json, rebuilt exactly as tier_a.py builds it. */
export interface TierACase {
  readonly n: number;
  readonly l: number;
  readonly m: number;
  readonly zeff: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const TIER_A_POINTS: readonly (readonly [number, number, number])[] = [
  [0.31, -0.47, 0.83],
  [-1.9, 0.6, -0.35],
];

/** Same arithmetic as tier_a.shared_test_vectors(): scale = n·n / Z_eff / 2, x = x₀ · scale. */
export function tierACase(n: number, l: number, m: number, zeff: 1 | 3.25, point: 0 | 1): TierACase {
  const scale = (n * n) / zeff / 2;
  const [x, y, z] = TIER_A_POINTS[point]!;
  return { n, l, m, zeff, x: x * scale, y: y * scale, z: z * scale };
}

function sphericalOf(c: TierACase): { r: number; theta: number; phi: number } {
  const r = Math.hypot(c.x, c.y, c.z);
  return { r, theta: Math.acos(Math.min(1, Math.max(-1, c.z / r))), phi: Math.atan2(c.y, c.x) };
}

function allOrbitals(maxN: number): { n: number; l: number; m: number }[] {
  const result = [];
  for (let n = 1; n <= maxN; n++) for (let l = 0; l < Math.min(n, 4); l++) for (let m = -l; m <= l; m++) result.push({ n, l, m });
  return result;
}

/** ψ cases: every (n, l, m) up to n = 7, l = 3 at the first tier-A point with Z_eff = 3.25. */
export const PSI_CASES: readonly TierACase[] = allOrbitals(7).map(({ n, l, m }) => tierACase(n, l, m, 3.25, 0));
/** Radial cases: every (n, l) up to n = 7 at the first point (Z_eff = 3.25) and the second (Z_eff = 1). */
export const RADIAL_CASES: readonly TierACase[] = allOrbitals(7)
  .filter((o) => o.m === 0)
  .flatMap(({ n, l }) => [tierACase(n, l, 0, 3.25, 0), tierACase(n, l, 0, 1, 1)]);
/** Density cases: every (n, l, m) up to n = 3 at the second tier-A point with Z_eff = 1. */
export const DENSITY_CASES: readonly TierACase[] = allOrbitals(3).map(({ n, l, m }) => tierACase(n, l, m, 1, 1));

const LAGUERRE_CASES: readonly (readonly [number, number, number])[] = [
  [0, 1, 0.5],
  [1, 1, 0],
  [1, 3, 2.5],
  [2, 1, 0],
  [2, 1, 0.5],
  [2, 1, 1.7],
  [2, 1, 3],
  [3, 3, 2.2],
  [4, 5, 6.1],
  [6, 1, 4.25],
  [3, 7, 0.3],
];

function laguerreVectors(): FormulaTestVector[] {
  return LAGUERRE_CASES.map(([k, alpha, x]) => vector({ k, alpha, x }, laguerre(k, alpha, x), `${TS_ORBITAL}#laguerre`));
}

function radialVectors(): FormulaTestVector[] {
  const atOrigin = [
    { n: 1, l: 0, zeff: 1 },
    { n: 2, l: 0, zeff: 1 },
    { n: 3, l: 0, zeff: 2.6 },
  ].map(({ n, l, zeff }) => vector({ n, l, zeff, r: 0 }, radial(n, l, zeff, 0), `${TS_ORBITAL}#radial (r = 0)`));
  return [
    ...RADIAL_CASES.map((c) => vector({ n: c.n, l: c.l, zeff: c.zeff, r: sphericalOf(c).r }, radial(c.n, c.l, c.zeff, sphericalOf(c).r), TIER_A_VECTORS)),
    ...atOrigin,
  ];
}

function angularVectors(): FormulaTestVector[] {
  // Every (l, m) at the angles of a tier-A point (orbital n = l + 1).
  const fromTierA = allOrbitals(4)
    .filter((o) => o.n === o.l + 1)
    .map(({ n, l, m }) => {
      const { theta, phi } = sphericalOf(tierACase(n, l, m, 1, 0));
      return vector({ l, m, theta, phi }, realSphericalHarmonic(l, m, theta, phi), `${TS_ORBITAL}#realSphericalHarmonic`);
    });
  const onAxis = [0, 1, 2, 3].map((l) => vector({ l, m: 0, theta: 0, phi: 0 }, realSphericalHarmonic(l, 0, 0, 0), `${TS_ORBITAL}#realSphericalHarmonic (θ = 0)`));
  const equator = (
    [
      [1, 1],
      [1, -1],
      [2, 2],
      [2, 0],
      [3, 1],
      [3, 3],
      [3, -3],
    ] as const
  ).map(([l, m]) => vector({ l, m, theta: Math.PI / 2, phi: 0.3 }, realSphericalHarmonic(l, m, Math.PI / 2, 0.3), `${TS_ORBITAL}#realSphericalHarmonic (θ = π/2)`));
  return [...fromTierA, ...onAxis, ...equator];
}

function psiVectors(): FormulaTestVector[] {
  return PSI_CASES.map((c) => {
    const { r, theta, phi } = sphericalOf(c);
    return vector({ n: c.n, l: c.l, m: c.m, zeff: c.zeff, r, theta, phi }, psi(c, c.x, c.y, c.z), TIER_A_VECTORS);
  });
}

function densityVectors(): FormulaTestVector[] {
  return DENSITY_CASES.map((c) => {
    const { r, theta, phi } = sphericalOf(c);
    return vector({ n: c.n, l: c.l, m: c.m, zeff: c.zeff, r, theta, phi }, psi(c, c.x, c.y, c.z) ** 2, `${TIER_A_VECTORS}, squared`);
  });
}

function meanRadiusVectors(): FormulaTestVector[] {
  return (
    [
      [1, 0, 1],
      [2, 1, 4.55],
      [3, 2, 2],
      [4, 3, 12.3],
      [7, 0, 1.5],
    ] as const
  ).map(([n, l, zeff]) => vector({ n, l, zeff }, meanRadius(n, l, zeff), `${TS_ORBITAL}#meanRadius`));
}

const GLYPH_CENTRE = 112;
const CORNER_CASES: readonly (readonly [number, number])[] = [
  [1, 0],
  [2, 1],
  [5, 2],
  [6, 0],
  [6, 3],
  [8, 5],
  [18, 7],
  [32, 31],
];

function cornerVectors(axis: "x" | "y"): FormulaTestVector[] {
  const R = DEFAULT_GLYPH_RADIUS;
  return CORNER_CASES.map(([N, k]) => {
    const v = polygonVertices(N, R, { x: GLYPH_CENTRE, y: GLYPH_CENTRE })[k]!;
    const centre = axis === "x" ? { cx: GLYPH_CENTRE } : { cy: GLYPH_CENTRE };
    return vector({ ...centre, R, N, k }, v[axis], `${TS_GLYPH}#polygonVertices`);
  });
}

function probabilityRadiusVectors(): FormulaTestVector[] {
  return [1, 2, 3, 4, 5, 6, 8, 18, 32].map((N) =>
    vector({ R: DEFAULT_GLYPH_RADIUS, N }, probabilityCircleRadius(N, DEFAULT_GLYPH_RADIUS), `${TS_GLYPH}#probabilityCircleRadius`),
  );
}

function shellRadiusVectors(): FormulaTestVector[] {
  return (
    [
      [2, 1],
      [3, 2],
      [4, 3],
      [7, 1],
      [7, 6],
    ] as const
  ).map(([n, shell]) =>
    vector({ R: DEFAULT_GLYPH_RADIUS, shell, n }, schematicShellRadii(n, DEFAULT_GLYPH_RADIUS)[shell - 1]!, `${TS_GLYPH}#schematicShellRadii`),
  );
}

// ---------------------------------------------------------------- parameters

function orbitalLabel(n: number, l: number, m: number): string {
  return `${n}${REAL_ORBITAL_LABELS[l]?.[m] ?? `l${l}m${m}`}`;
}

function elementOrbitals(element: ElementRecord, valenceOnly: boolean) {
  const valence = new Set(element.glyph.valence_subshells);
  return element.orbitals
    .filter((o) => !valenceOnly || valence.has(o.subshell))
    .map((o) => ({
      label: orbitalLabel(o.n, o.l, o.ml),
      n: o.n,
      l: o.l,
      m: o.ml,
      zeff: o.zeff.value,
      zeff_method: o.zeff.method,
      occupancy: o.occupancy,
      valence: valence.has(o.subshell),
    }));
}

function orbitalParameters(context: FormulaContext): Record<string, unknown> {
  switch (context.kind) {
    case "generic":
      return {};
    case "element":
      return { element: context.element.symbol, Z: context.element.Z, orbitals: elementOrbitals(context.element, false) };
    case "molecule":
      return {
        elements: context.elements.map((e) => ({ element: e.symbol, Z: e.Z, valence_orbitals: elementOrbitals(e, true) })),
      };
  }
}

function meanRadiusParameters(context: FormulaContext): Record<string, unknown> {
  if (context.kind !== "element") return orbitalParameters(context);
  const seen = new Set<string>();
  const subshells = [];
  for (const o of context.element.orbitals) {
    if (seen.has(o.subshell)) continue;
    seen.add(o.subshell);
    subshells.push({ subshell: o.subshell, n: o.n, l: o.l, zeff: o.zeff.value, zeff_method: o.zeff.method, mean_radius_bohr: meanRadius(o.n, o.l, o.zeff.value) });
  }
  return { element: context.element.symbol, Z: context.element.Z, subshells };
}

function isosurfaceParameters(context: FormulaContext): Record<string, unknown> {
  const base = { fraction: DEFAULT_ISOSURFACE_FRACTION, grid_size: DEFAULT_ISOSURFACE_GRID, enclosing_fraction: ENCLOSING_FRACTION };
  if (context.kind !== "element" || !context.isosurface) return base;
  return {
    element: context.element.symbol,
    fraction: context.isosurface.fraction,
    grid_size: context.isosurface.gridSize,
    enclosing_fraction: ENCLOSING_FRACTION,
    levels: context.isosurface.levels,
  };
}

function glyphParameters(context: FormulaContext, which: "corner" | "probability" | "shell"): Record<string, unknown> {
  if (context.kind === "generic") return { R: DEFAULT_GLYPH_RADIUS, cx: 0, cy: 0 };
  if (context.kind === "molecule") {
    return { cx: 0, cy: 0, atoms: (context.atomGlyphs ?? []).map((g) => ({ atom: g.atom, symbol: g.symbol, N: g.corners, R: g.radius })) };
  }
  const R = context.glyphRadius ?? DEFAULT_GLYPH_RADIUS;
  const valence = glyphLayout(context.element, "valence", R);
  const slots = glyphLayout(context.element, "slots", R);
  if (which === "shell") {
    return {
      element: context.element.symbol,
      R,
      n: context.element.position.period,
      shells: valence.innerShells.map((s) => ({ shell: s.n, electrons: s.electrons, radius: s.radius })),
    };
  }
  const mode = (layout: typeof valence) =>
    which === "probability" ? { N: layout.corners.length, probability_radius: layout.probabilityRadius } : { N: layout.corners.length };
  return { element: context.element.symbol, R, cx: 0, cy: 0, valence: mode(valence), slots: mode(slots) };
}

function zeffParameters(context: FormulaContext): Record<string, unknown> {
  const of = (e: ElementRecord) => ({ element: e.symbol, Z: e.Z, values: e.effective_nuclear_charge.map((z) => ({ subshell: z.subshell, value: z.value, method: z.method })) });
  if (context.kind === "element") return of(context.element);
  if (context.kind === "molecule") return { elements: context.elements.map(of) };
  return {};
}

function contextSummary(context: FormulaContext): Record<string, unknown> {
  switch (context.kind) {
    case "generic":
      return { kind: "generic", note: "No element or molecule: parameters are empty or defaults. The test vectors are the same in every bundle." };
    case "element":
      return { kind: "element", element: context.element.symbol, Z: context.element.Z };
    case "molecule":
      return { kind: "molecule", id: context.id, elements: context.elements.map((e) => e.symbol) };
  }
}

const TS_LIFETIME = "packages/core/src/lifetime.ts";
const PY_LIFETIME = "services/compute/src/quantumblocks_compute/lifetime.py";

/** (ΔG‡ kJ/mol, T K, κ) cases for the Eyring vectors. */
export const EYRING_CASES: readonly (readonly [number, number, number])[] = [
  [20, 298.15, 1],
  [24.2, 298.15, 1],
  [50, 298.15, 1],
  [80, 298.15, 1],
  [100, 298.15, 1],
  [150, 298.15, 1],
  [80, 373.15, 1],
  [80, 298.15, 0.5],
];

function eyringVectors(): FormulaTestVector[] {
  return EYRING_CASES.map(([dG, T, kappa]) => vector({ dG, T, kappa }, eyringRate(dG, T, kappa), `${TS_LIFETIME}#eyringRate`));
}

function halfLifeVectors(): FormulaTestVector[] {
  return EYRING_CASES.map(([dG, T, kappa]) => vector({ dG, T, kappa }, halfLife(eyringRate(dG, T, kappa)), `${TS_LIFETIME}#halfLife`));
}

function uncertaintyVectors(): FormulaTestVector[] {
  return [
    [10, 298.15],
    [5, 298.15],
    [10, 373.15],
  ].map(([delta, T]) => vector({ delta: delta!, T: T! }, uncertaintyFactor(delta!, T!), `${TS_LIFETIME}#uncertaintyFactor`));
}

// ---------------------------------------------------------------- variables

const V = (symbol: string, meaning: string, unit: string): FormulaVariable => ({ symbol, meaning, unit });
const ORBITAL_VARS = {
  n: V("n", "principal quantum number, n ≥ 1", "1"),
  l: V("l", "azimuthal quantum number, 0 ≤ l < n", "1"),
  m: V("m", "real-harmonic index, −l ≤ m ≤ l (m > 0: cos(|m|φ) type, m < 0: sin(|m|φ) type; e.g. l = 1: m = 1 p_x, m = −1 p_y, m = 0 p_z)", "1"),
  zeff: V("zeff", "effective nuclear charge Z_eff", "1 (elementary charges)"),
  r: V("r", "distance from the nucleus", "bohr"),
  theta: V("theta", "polar angle from +z", "rad"),
  phi: V("phi", "azimuthal angle from +x towards +y", "rad"),
};

// ---------------------------------------------------------------- formulas

export function buildFormulas(context: FormulaContext): FormulasFile {
  const orbitalParams = orbitalParameters(context);
  const formulas: Formula[] = [
    {
      id: "orbital.radial",
      name: "Hydrogen-like radial function R_{n,l}(r)",
      description:
        "Tier A radial part of an atomic orbital: the hydrogen-like function with an effective nuclear charge Z_eff. Exact for hydrogen (Z_eff = 1); an approximation for every other atom. Lengths in bohr (a0 = 1).",
      latex:
        "R_{n,l}(r) = \\sqrt{\\left(\\frac{2 Z_\\mathrm{eff}}{n a_0}\\right)^{3} \\frac{(n-l-1)!}{2n\\,(n+l)!}}\\;\\rho^{l}\\,e^{-\\rho/2}\\,L_{n-l-1}^{(2l+1)}(\\rho),\\qquad \\rho = \\frac{2 Z_\\mathrm{eff}\\, r}{n a_0}",
      expr: RADIAL_EXPR,
      variables: [ORBITAL_VARS.n, ORBITAL_VARS.l, ORBITAL_VARS.zeff, ORBITAL_VARS.r, V("R", "value of the radial function", "bohr^-3/2")],
      parameters: orbitalParams,
      reference_implementation: { typescript: `${TS_ORBITAL}#radial`, python: `${PY_TIER_A}#radial` },
      test_vectors: radialVectors(),
    },
    {
      id: "orbital.laguerre",
      name: "Generalized Laguerre polynomial L_k^(α)(x)",
      description: "Generalized (associated) Laguerre polynomial in the explicit-sum form; the radial function uses k = n − l − 1 and α = 2l + 1.",
      latex: "L_{k}^{(\\alpha)}(x) = \\sum_{j=0}^{k} \\frac{(-1)^{j}}{j!} \\binom{k+\\alpha}{k-j} x^{j}",
      expr: LAGUERRE_EXPR,
      variables: [V("k", "degree, k ≥ 0", "1"), V("alpha", "order α (a non-negative integer here)", "1"), V("x", "argument", "1")],
      parameters: {},
      reference_implementation: { typescript: `${TS_ORBITAL}#laguerre`, python: `${PY_TIER_A}#laguerre` },
      test_vectors: laguerreVectors(),
    },
    {
      id: "orbital.angular",
      name: "Real spherical harmonic Y_{l,m}(θ, φ)",
      description:
        "Real spherical harmonics, written with an explicit associated-Legendre sum WITHOUT the Condon–Shortley phase (−1)^m, so p_x, d_xz, … are positive along +x. The angular shape is exact in form for every tier.",
      latex:
        "Y_{l,m}(\\theta,\\phi) = \\begin{cases} N_{l,0}\\,P_{l}^{0}(\\cos\\theta) & m = 0 \\\\ \\sqrt{2}\\,N_{l,|m|}\\,P_{l}^{|m|}(\\cos\\theta)\\cos(|m|\\phi) & m > 0 \\\\ \\sqrt{2}\\,N_{l,|m|}\\,P_{l}^{|m|}(\\cos\\theta)\\sin(|m|\\phi) & m < 0 \\end{cases},\\quad N_{l,m} = \\sqrt{\\frac{2l+1}{4\\pi}\\frac{(l-m)!}{(l+m)!}},\\quad P_{l}^{m}(\\cos\\theta) = \\frac{\\sin^{m}\\theta}{2^{l}} \\sum_{j=0}^{\\lfloor (l-m)/2 \\rfloor} \\frac{(-1)^{j}\\,(2l-2j)!}{j!\\,(l-j)!\\,(l-2j-m)!} \\cos^{l-2j-m}\\theta",
      expr: ANGULAR_EXPR,
      variables: [ORBITAL_VARS.l, ORBITAL_VARS.m, ORBITAL_VARS.theta, ORBITAL_VARS.phi, V("Y", "value of the real spherical harmonic", "1")],
      parameters: orbitalParams,
      reference_implementation: { typescript: `${TS_ORBITAL}#realSphericalHarmonic`, python: `${PY_TIER_A}#real_spherical_harmonic` },
      test_vectors: angularVectors(),
    },
    {
      id: "orbital.psi",
      name: "Tier A atomic orbital ψ_{n,l,m}",
      description:
        "ψ = R_{n,l}(r) · Y_{l,m}(θ, φ). Spherical coordinates: x = r sinθ cosφ, y = r sinθ sinφ, z = r cosθ. The reference implementations take Cartesian (x, y, z) in bohr; the test vectors give the equivalent (r, θ, φ).",
      latex: "\\psi_{n,l,m}(r,\\theta,\\phi) = R_{n,l}(r)\\,Y_{l,m}(\\theta,\\phi)",
      expr: PSI_EXPR,
      variables: [...Object.values(ORBITAL_VARS), V("psi", "orbital value", "bohr^-3/2")],
      parameters: orbitalParams,
      reference_implementation: { typescript: `${TS_ORBITAL}#psi`, python: `${PY_TIER_A}#psi` },
      test_vectors: psiVectors(),
    },
    {
      id: "orbital.mean_radius",
      name: "Mean radius ⟨r⟩_{n,l}",
      description: "Expectation value of r for the hydrogen-like orbital with Z_eff, in bohr (a0 = 1). Used for the physical scale of Tier A orbitals.",
      latex: "\\langle r \\rangle_{n,l} = \\frac{a_0}{2 Z_\\mathrm{eff}}\\left(3n^{2} - l(l+1)\\right)",
      expr: MEAN_RADIUS_EXPR,
      variables: [ORBITAL_VARS.n, ORBITAL_VARS.l, ORBITAL_VARS.zeff, V("mean_r", "mean radius ⟨r⟩", "bohr")],
      parameters: meanRadiusParameters(context),
      reference_implementation: { typescript: `${TS_ORBITAL}#meanRadius`, python: `${PY_TIER_A}#mean_radius` },
      test_vectors: meanRadiusVectors(),
    },
    {
      id: "orbital.isosurface",
      name: "Orbital isosurface (probability-enclosing level)",
      description:
        "The drawn surfaces are ψ = +√c (positive phase) and ψ = −√c (negative phase). expr is the density |ψ|² whose level c is chosen; c itself is not a closed form, see definition.",
      latex: "|\\psi_{n,l,m}|^{2} = c,\\qquad \\int_{|\\psi|^{2} \\ge c} |\\psi|^{2}\\,dV = f",
      expr: DENSITY_EXPR,
      definition:
        "c is the density such that the region |ψ|² ≥ c holds the fraction f (parameters.fraction, default 0.9) of the probability. It is found on a sampled grid: ψ is sampled on a cube of grid_size³ points with half edge length r_enc, the radius that encloses enclosing_fraction (0.9995) of the radial probability; the grid values are sorted by |ψ|² and accumulated from the largest down until the sum reaches f times the grid total; c is the |ψ|² of the point where that happens. The surfaces are meshed by marching tetrahedra. c therefore depends slightly on grid_size. parameters.levels gives √c (psi_level) and c (density_level) for the orbitals of this bundle.",
      variables: [...Object.values(ORBITAL_VARS), V("density", "probability density |ψ|²", "bohr^-3"), V("f", "enclosed probability fraction", "1")],
      parameters: isosurfaceParameters(context),
      reference_implementation: { typescript: "packages/core/src/isosurface.ts#isoLevel", python: `${PY_TIER_A}#psi` },
      test_vectors: densityVectors(),
    },
    {
      id: "glyph.corner_x",
      name: "Glyph corner x coordinate",
      description:
        "x coordinate of corner k of the regular N-gon of the glyph (SPEC §6.3). SVG coordinates: x to the right, y DOWN; corner 0 is at the top and corners go clockwise on screen.",
      latex: "x_{k} = c_{x} + R\\cos\\theta_{k},\\qquad \\theta_{k} = -\\frac{\\pi}{2} + \\frac{2\\pi k}{N}",
      expr: CORNER_X_EXPR,
      variables: [V("cx", "x of the glyph centre", "SVG user unit"), V("R", "outer radius", "SVG user unit"), V("N", "corner count (valence electrons in mode 1, capacity in mode 2)", "1"), V("k", "corner index, 0 … N−1", "1")],
      parameters: glyphParameters(context, "corner"),
      reference_implementation: { typescript: `${TS_GLYPH}#polygonVertices`, python: null },
      test_vectors: cornerVectors("x"),
    },
    {
      id: "glyph.corner_y",
      name: "Glyph corner y coordinate",
      description: "y coordinate of corner k of the glyph N-gon (SPEC §6.3). SVG coordinates: y points DOWN.",
      latex: "y_{k} = c_{y} + R\\sin\\theta_{k},\\qquad \\theta_{k} = -\\frac{\\pi}{2} + \\frac{2\\pi k}{N}",
      expr: CORNER_Y_EXPR,
      variables: [V("cy", "y of the glyph centre", "SVG user unit"), V("R", "outer radius", "SVG user unit"), V("N", "corner count", "1"), V("k", "corner index, 0 … N−1", "1")],
      parameters: glyphParameters(context, "corner"),
      reference_implementation: { typescript: `${TS_GLYPH}#polygonVertices`, python: null },
      test_vectors: cornerVectors("y"),
    },
    {
      id: "glyph.probability_radius",
      name: "Glyph probability-circle radius",
      description: "Radius of the circle that stands for the probability region of the outer shell: the inscribed circle of the N-gon for N ≥ 3, otherwise R (the corners lie on the circle).",
      latex: "r_\\mathrm{in} = \\begin{cases} R\\cos(\\pi/N) & N \\ge 3 \\\\ R & N < 3 \\end{cases}",
      expr: PROBABILITY_RADIUS_EXPR,
      variables: [V("R", "outer radius", "SVG user unit"), V("N", "corner count", "1")],
      parameters: glyphParameters(context, "probability"),
      reference_implementation: { typescript: `${TS_GLYPH}#probabilityCircleRadius`, python: null },
      test_vectors: probabilityRadiusVectors(),
    },
    {
      id: "glyph.shell_radius",
      name: "Glyph inner-shell radius (schematic mode)",
      description: "Radius of the circle for inner shell `shell` (1 … n−1), where n is the period of the element (the outer shell number). Schematic, not physical.",
      latex: "r_{s} = R\\,\\frac{s}{n}",
      expr: SHELL_RADIUS_EXPR,
      variables: [V("R", "outer radius", "SVG user unit"), V("shell", "inner shell number s", "1"), V("n", "period (outer shell number)", "1")],
      parameters: glyphParameters(context, "shell"),
      reference_implementation: { typescript: `${TS_GLYPH}#schematicShellRadii`, python: null },
      test_vectors: shellRadiusVectors(),
    },
    {
      id: "zeff.slater",
      name: "Effective nuclear charge by Slater's rules",
      description: "Z_eff = Z − S used by Tier A. The values are precomputed by the data pipeline and stored in data/elements (effective_nuclear_charge, method slater-1930). J. C. Slater, Phys. Rev. 36, 57 (1930), doi:10.1103/PhysRev.36.57.",
      latex: "Z_\\mathrm{eff} = Z - S",
      definition:
        "Electrons are grouped (1s)(2s,2p)(3s,3p)(3d)(4s,4p)(4d)(4f)(5s,5p)(5d)(5f)… For an electron in an (ns,np) group, S adds 0.35 for every other electron of the same group (0.30 within 1s), 0.85 for every electron in shell n−1 and 1.00 for every electron in shells n−2 and lower. For an electron in an (nd) or (nf) group, S adds 0.35 for every other electron of the same group and 1.00 for every electron in the groups listed before it. Electrons in later groups add nothing. The result is rounded to 4 decimals.",
      variables: [V("Z", "atomic number", "1"), V("S", "screening constant", "1"), ORBITAL_VARS.zeff],
      parameters: zeffParameters(context),
      reference_implementation: { typescript: null, python: "tools/data-pipeline/src/quantumblocks_data/slater.py#zeff" },
      test_vectors: [],
    },
    {
      id: "lifetime.eyring_rate",
      name: "Eyring rate constant k",
      description:
        "Unimolecular rate constant from a Gibbs free-energy barrier (transition-state theory), used for the lifetime class of the stability report (SPEC §4.6, ADR 0010). Transmission coefficient κ = 1 in QuantumBlocks results, no tunnelling correction. Constants are the exact 2019 SI values (k_B, h) and R = k_B·N_A. H. Eyring, J. Chem. Phys. 3, 107 (1935).",
      latex: "k = \\kappa\\,\\frac{k_\\mathrm{B} T}{h}\\,\\exp\\!\\left(-\\frac{\\Delta G^{\\ddagger}}{R T}\\right)",
      expr: EYRING_RATE_EXPR,
      variables: [V("dG", "Gibbs free-energy barrier ΔG‡", "kJ/mol"), V("T", "temperature", "K"), V("kappa", "transmission coefficient κ", "1"), V("k", "rate constant", "s^-1")],
      parameters: { k_B: 1.380649e-23, h: 6.62607015e-34, R: 8.31446261815324, kappa: 1, temperature_K: 298.15 },
      reference_implementation: { typescript: `${TS_LIFETIME}#eyringRate`, python: `${PY_LIFETIME}#eyring_rate` },
      test_vectors: eyringVectors(),
    },
    {
      id: "lifetime.half_life",
      name: "Half-life t½ of a first-order decay",
      description: "t½ = ln 2 / k with k from lifetime.eyring_rate. The expression includes the Eyring rate, so it takes the same inputs.",
      latex: "t_{1/2} = \\frac{\\ln 2}{k}",
      expr: HALF_LIFE_EXPR,
      variables: [V("dG", "Gibbs free-energy barrier ΔG‡", "kJ/mol"), V("T", "temperature", "K"), V("kappa", "transmission coefficient κ", "1"), V("t_half", "half-life", "s")],
      parameters: { ln2: 0.6931471805599453 },
      reference_implementation: { typescript: `${TS_LIFETIME}#halfLife`, python: `${PY_LIFETIME}#half_life` },
      test_vectors: halfLifeVectors(),
    },
    {
      id: "lifetime.uncertainty_factor",
      name: "Lifetime uncertainty factor for a barrier error δ",
      description: "A barrier error of ±δ changes k and t½ by this factor. For δ = 10 kJ/mol at 298.15 K it is about 56 (SPEC §4.6: \"about 50\"); the reported half-life range is [t½ / f, t½ · f].",
      latex: "f = \\exp\\!\\left(\\frac{\\delta}{R T}\\right)",
      expr: UNCERTAINTY_FACTOR_EXPR,
      variables: [V("delta", "barrier uncertainty δ", "kJ/mol"), V("T", "temperature", "K"), V("f", "factor", "1")],
      parameters: { delta_kj_per_mol: 10, temperature_K: 298.15 },
      reference_implementation: { typescript: `${TS_LIFETIME}#uncertaintyFactor`, python: `${PY_LIFETIME}#uncertainty_factor` },
      test_vectors: uncertaintyVectors(),
    },
    {
      id: "lifetime.class",
      name: "Lifetime class (order of magnitude)",
      description: "The only form in which QuantumBlocks shows a computed lifetime. It is valid for the searched pathway only: a faster channel that was not searched makes the real lifetime shorter.",
      latex: "d = \\lfloor \\log_{10} t_{1/2} \\rfloor",
      definition: `decade d = floor(log10(t½ / s)), so 10^d ≤ t½ < 10^(d+1) s. band: the first of ${LIFETIME_BANDS.map((b) => `${b.band} (t½ < ${Number.isFinite(b.below) ? `${b.below} s` : "∞"})`).join(", ")}. One year is the Julian year, 31557600 s.`,
      variables: [V("t_half", "half-life", "s"), V("d", "decade", "1")],
      parameters: { bands: LIFETIME_BANDS.map((b) => ({ band: b.band, below_s: Number.isFinite(b.below) ? b.below : null })) },
      reference_implementation: { typescript: `${TS_LIFETIME}#lifetimeClass`, python: `${PY_LIFETIME}#lifetime_class` },
      test_vectors: [],
    },
  ];

  return {
    schema: FORMULAS_SCHEMA,
    description:
      "Formulas that generate the QuantumBlocks shapes (SPEC §6). Each formula has LaTeX, a MathJSON expression tree (expr), variables with units, the parameters of this bundle, reference implementations and test vectors.",
    context: contextSummary(context),
    conventions: {
      orbital_length_unit: "bohr (atomic units, a0 = 1); ψ in bohr^-3/2",
      angles: "radians",
      glyph_coordinates: "SVG user units; x to the right, y DOWN; centre (cx, cy)",
      orbital_phase: "real spherical harmonics without the Condon–Shortley phase",
      tier: "Tier A: hydrogen-like orbitals with Slater Z_eff — an approximation for every atom except hydrogen",
    },
    expr_format: {
      name: "MathJSON, project-defined structural subset (ADR 0008); not the Compute Engine canonical form",
      operators: [...MATHJSON_OPERATORS],
      symbol_pattern: "^[a-zA-Z_][a-zA-Z0-9_]*$",
      reserved_symbols: ["i", "e"],
      constants: { Pi: "π", True: "the default condition of Which" },
      rules: [
        "Numbers are JSON numbers; a function expression is [\"Operator\", arg, …].",
        "Sum and Product take [\"Limits\", index, lo, hi] with inclusive integer bounds; an empty Sum is 0 and an empty Product is 1.",
        "Integer powers of variables are written [\"Product\", x, [\"Limits\", q, 1, n]] so that x^0 = 1 also at x = 0.",
        "Which takes condition/value pairs; conditions are Equal, Greater, GreaterEqual or True.",
        "The symbols i and e are never used.",
      ],
    },
    evaluators: {
      typescript: "packages/core/src/mathjson.ts#evaluateMathJson",
      python: "services/compute/src/quantumblocks_compute/mathjson.py#evaluate",
    },
    test_vector_rule: "A test vector passes when |evaluate(expr, inputs) − expected| ≤ tolerance.relative · |expected|.",
    formulas,
  };
}

/** Pretty-printed JSON text of a formulas file, with a final newline. */
export function formulasJsonText(file: FormulasFile): string {
  return `${JSON.stringify(file, null, 1)}\n`;
}
