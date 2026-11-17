/**
 * MathJSON expression trees of the formulas in formulas.json (ADR 0008, SPEC §6).
 *
 * The trees use only the subset evaluated by packages/core/src/mathjson.ts and
 * services/compute/src/quantumblocks_compute/mathjson.py. Two rules from the research notes:
 * - Integer powers of variables are written as ["Product", x, ["Limits", q, 1, n]], so that
 *   x^0 = 1 also where 0^0 is indeterminate (Compute Engine).
 * - The names i and e are never used, not even as a bound index.
 */

import type { MathJsonExpr } from "../mathjson.js";

/** x^n for a non-negative integer n, as an empty-safe product. */
export function integerPower(base: MathJsonExpr, exponent: MathJsonExpr, index: string): MathJsonExpr {
  return ["Product", base, ["Limits", index, 1, exponent]];
}

/** ρ = 2 Z_eff r / n (a₀ = 1). */
const RHO: MathJsonExpr = ["Divide", ["Multiply", 2, "zeff", "r"], "n"];
/** k = n − l − 1 and α = 2l + 1 of the radial Laguerre polynomial. */
const RADIAL_K: MathJsonExpr = ["Subtract", ["Subtract", "n", "l"], 1];
const RADIAL_ALPHA: MathJsonExpr = ["Add", ["Multiply", 2, "l"], 1];

/** Generalized Laguerre polynomial L_k^(α)(x) = Σ_{j=0}^{k} (−1)^j C(k+α, k−j) x^j / j!. */
function laguerreSum(k: MathJsonExpr, alpha: MathJsonExpr, x: MathJsonExpr): MathJsonExpr {
  return [
    "Sum",
    ["Divide", ["Multiply", ["Power", -1, "j"], ["Binomial", ["Add", k, alpha], ["Subtract", k, "j"]], integerPower(x, "j", "q")], ["Factorial", "j"]],
    ["Limits", "j", 0, k],
  ];
}

export const LAGUERRE_EXPR: MathJsonExpr = laguerreSum("k", "alpha", "x");

/** N_{n,l} = sqrt((2 Z_eff / n)³ · (n−l−1)! / (2n (n+l)!)). */
const RADIAL_NORMALIZATION: MathJsonExpr = [
  "Sqrt",
  [
    "Multiply",
    integerPower(["Divide", ["Multiply", 2, "zeff"], "n"], 3, "q"),
    ["Divide", ["Factorial", RADIAL_K], ["Multiply", 2, "n", ["Factorial", ["Add", "n", "l"]]]],
  ],
];

export const RADIAL_EXPR: MathJsonExpr = [
  "Multiply",
  RADIAL_NORMALIZATION,
  integerPower(RHO, "l", "p"),
  ["Exp", ["Negate", ["Divide", RHO, 2]]],
  laguerreSum(RADIAL_K, RADIAL_ALPHA, RHO),
];

const ABS_M: MathJsonExpr = ["Abs", "m"];

/**
 * Associated Legendre function without the Condon–Shortley phase, at x = cos θ:
 * P_l^m = sin^m θ · 2^−l Σ_{j=0}^{⌊(l−m)/2⌋} (−1)^j (2l−2j)! / (j! (l−j)! (l−2j−m)!) · cos^{l−2j−m} θ.
 */
const LEGENDRE: MathJsonExpr = [
  "Multiply",
  integerPower(["Sin", "theta"], ABS_M, "q"),
  [
    "Divide",
    [
      "Sum",
      [
        "Divide",
        [
          "Multiply",
          ["Power", -1, "j"],
          ["Factorial", ["Subtract", ["Multiply", 2, "l"], ["Multiply", 2, "j"]]],
          integerPower(["Cos", "theta"], ["Subtract", ["Subtract", "l", ["Multiply", 2, "j"]], ABS_M], "p"),
        ],
        [
          "Multiply",
          ["Factorial", "j"],
          ["Factorial", ["Subtract", "l", "j"]],
          ["Factorial", ["Subtract", ["Subtract", "l", ["Multiply", 2, "j"]], ABS_M]],
        ],
      ],
      ["Limits", "j", 0, ["Floor", ["Divide", ["Subtract", "l", ABS_M], 2]]],
    ],
    ["Power", 2, "l"],
  ],
];

/** N_{l,|m|} = sqrt((2l+1)/(4π) · (l−|m|)!/(l+|m|)!). */
const ANGULAR_NORMALIZATION: MathJsonExpr = [
  "Sqrt",
  [
    "Multiply",
    ["Divide", ["Add", ["Multiply", 2, "l"], 1], ["Multiply", 4, "Pi"]],
    ["Divide", ["Factorial", ["Subtract", "l", ABS_M]], ["Factorial", ["Add", "l", ABS_M]]],
  ],
];

export const ANGULAR_EXPR: MathJsonExpr = [
  "Which",
  ["Equal", "m", 0],
  ["Multiply", ANGULAR_NORMALIZATION, LEGENDRE],
  ["Greater", "m", 0],
  ["Multiply", ["Sqrt", 2], ANGULAR_NORMALIZATION, LEGENDRE, ["Cos", ["Multiply", ABS_M, "phi"]]],
  "True",
  ["Multiply", ["Sqrt", 2], ANGULAR_NORMALIZATION, LEGENDRE, ["Sin", ["Multiply", ABS_M, "phi"]]],
];

export const PSI_EXPR: MathJsonExpr = ["Multiply", RADIAL_EXPR, ANGULAR_EXPR];

/** |ψ|², the density whose level set is the isosurface. */
export const DENSITY_EXPR: MathJsonExpr = integerPower(PSI_EXPR, 2, "s");

export const MEAN_RADIUS_EXPR: MathJsonExpr = [
  "Divide",
  ["Subtract", ["Multiply", 3, integerPower("n", 2, "q")], ["Multiply", "l", ["Add", "l", 1]]],
  ["Multiply", 2, "zeff"],
];

/** θ_k = −π/2 + 2πk/N. */
const CORNER_ANGLE: MathJsonExpr = ["Add", ["Negate", ["Divide", "Pi", 2]], ["Divide", ["Multiply", 2, "Pi", "k"], "N"]];

export const CORNER_X_EXPR: MathJsonExpr = ["Add", "cx", ["Multiply", "R", ["Cos", CORNER_ANGLE]]];
export const CORNER_Y_EXPR: MathJsonExpr = ["Add", "cy", ["Multiply", "R", ["Sin", CORNER_ANGLE]]];

export const PROBABILITY_RADIUS_EXPR: MathJsonExpr = [
  "Which",
  ["GreaterEqual", "N", 3],
  ["Multiply", "R", ["Cos", ["Divide", "Pi", "N"]]],
  "True",
  "R",
];

export const SHELL_RADIUS_EXPR: MathJsonExpr = ["Divide", ["Multiply", "R", "shell"], "n"];

// ---- Lifetime (ADR 0010). Constants are the exact 2019 SI values, as in lifetime.ts.

/** −1000·ΔG / (R T): exponent of the Eyring equation with ΔG in kJ/mol. */
const EYRING_EXPONENT: MathJsonExpr = ["Negate", ["Divide", ["Multiply", 1000, "dG"], ["Multiply", 8.31446261815324, "T"]]];

/** k = κ k_B T / h · exp(−ΔG‡ / RT), s⁻¹. */
export const EYRING_RATE_EXPR: MathJsonExpr = ["Multiply", ["Divide", ["Multiply", "kappa", 1.380649e-23, "T"], 6.62607015e-34], ["Exp", EYRING_EXPONENT]];

/** t½ = ln 2 / k, s. */
export const HALF_LIFE_EXPR: MathJsonExpr = ["Divide", 0.6931471805599453, EYRING_RATE_EXPR];

/** Factor by which ±δ kJ/mol changes the rate: exp(1000·δ / RT). */
export const UNCERTAINTY_FACTOR_EXPR: MathJsonExpr = ["Exp", ["Divide", ["Multiply", 1000, "delta"], ["Multiply", 8.31446261815324, "T"]]];
