/**
 * Tier A atomic orbitals (docs/SPEC.md §5, §6.1).
 *
 * ψ_{n,l,m}(r, θ, φ) = R_{n,l}(r) · Y_{l,m}(θ, φ)
 *
 * R is the hydrogen-like radial function with an effective nuclear charge Z_eff;
 * Y is the real spherical harmonic. Lengths are in bohr (a₀ = 1), so ψ is in bohr^(-3/2).
 *
 * This is an approximation for every atom except hydrogen: the angular shape is exact in form,
 * the radial size and detail are not. The same formulas are implemented in Python in
 * services/compute/src/quantumblocks_compute/tier_a.py; both are checked against
 * packages/core/test-vectors/tier-a-orbitals.json.
 */

export interface OrbitalSpec {
  /** Principal quantum number, n ≥ 1. */
  readonly n: number;
  /** Azimuthal quantum number, 0 ≤ l < n. */
  readonly l: number;
  /** Real-harmonic index, −l ≤ m ≤ l (see REAL_ORBITAL_LABELS). */
  readonly m: number;
  /** Effective nuclear charge, > 0. */
  readonly zeff: number;
}

/** Labels of the real spherical harmonics; must match tools/data-pipeline configuration.py. */
export const REAL_ORBITAL_LABELS: Readonly<Record<number, Readonly<Record<number, string>>>> = {
  0: { 0: "s" },
  1: { [-1]: "p_y", 0: "p_z", 1: "p_x" },
  2: { [-2]: "d_xy", [-1]: "d_yz", 0: "d_z2", 1: "d_xz", 2: "d_x2-y2" },
  3: {
    [-3]: "f_y(3x2-y2)",
    [-2]: "f_xyz",
    [-1]: "f_yz2",
    0: "f_z3",
    1: "f_xz2",
    2: "f_z(x2-y2)",
    3: "f_x(x2-3y2)",
  },
};

export function assertOrbitalSpec({ n, l, m, zeff }: OrbitalSpec): void {
  if (!Number.isInteger(n) || n < 1) throw new RangeError(`n must be a positive integer, got ${n}`);
  if (!Number.isInteger(l) || l < 0 || l >= n) throw new RangeError(`l must satisfy 0 ≤ l < n, got ${l}`);
  if (!Number.isInteger(m) || Math.abs(m) > l) throw new RangeError(`m must satisfy |m| ≤ l, got ${m}`);
  if (!Number.isFinite(zeff) || zeff <= 0) throw new RangeError(`Z_eff must be positive, got ${zeff}`);
}

export function factorial(k: number): number {
  let f = 1;
  for (let i = 2; i <= k; i++) f *= i;
  return f;
}

/** Generalized Laguerre polynomial L_k^(α)(x), by the three-term recurrence. */
export function laguerre(k: number, alpha: number, x: number): number {
  if (k === 0) return 1;
  let previous = 1;
  let current = 1 + alpha - x;
  for (let j = 1; j < k; j++) {
    const next = ((2 * j + 1 + alpha - x) * current - (j + alpha) * previous) / (j + 1);
    previous = current;
    current = next;
  }
  return current;
}

/**
 * Associated Legendre function P_l^m(x) for m ≥ 0, WITHOUT the Condon–Shortley phase (−1)^m.
 * Leaving the phase out makes p_x, d_xz, … positive along +x, the usual chemistry convention.
 */
export function associatedLegendre(l: number, m: number, x: number): number {
  let pmm = 1;
  if (m > 0) {
    const s = Math.sqrt(Math.max(0, 1 - x * x));
    let odd = 1;
    for (let i = 1; i <= m; i++) {
      pmm *= odd * s;
      odd += 2;
    }
  }
  if (l === m) return pmm;
  let pm1 = x * (2 * m + 1) * pmm;
  if (l === m + 1) return pm1;
  let pll = 0;
  for (let ll = m + 2; ll <= l; ll++) {
    pll = ((2 * ll - 1) * x * pm1 - (ll + m - 1) * pmm) / (ll - m);
    pmm = pm1;
    pm1 = pll;
  }
  return pll;
}

/** Normalization constant of the radial function, N_{n,l} (SPEC §6.1). */
export function radialNormalization(n: number, l: number, zeff: number): number {
  return Math.sqrt(((2 * zeff) / n) ** 3 * (factorial(n - l - 1) / (2 * n * factorial(n + l))));
}

/** Hydrogen-like radial function R_{n,l}(r), r in bohr. */
export function radial(n: number, l: number, zeff: number, r: number): number {
  const rho = (2 * zeff * r) / n;
  return radialNormalization(n, l, zeff) * rho ** l * Math.exp(-rho / 2) * laguerre(n - l - 1, 2 * l + 1, rho);
}

/** Real spherical harmonic Y_{l,m}(θ, φ). */
export function realSphericalHarmonic(l: number, m: number, theta: number, phi: number): number {
  const am = Math.abs(m);
  const norm = Math.sqrt(((2 * l + 1) / (4 * Math.PI)) * (factorial(l - am) / factorial(l + am)));
  const p = associatedLegendre(l, am, Math.cos(theta));
  if (m === 0) return norm * p;
  const trig = m > 0 ? Math.cos(am * phi) : Math.sin(am * phi);
  return Math.SQRT2 * norm * p * trig;
}

/** ψ at a Cartesian point (bohr). */
export function psi(spec: OrbitalSpec, x: number, y: number, z: number): number {
  const r = Math.hypot(x, y, z);
  const theta = r === 0 ? 0 : Math.acos(Math.min(1, Math.max(-1, z / r)));
  const phi = Math.atan2(y, x);
  return radial(spec.n, spec.l, spec.zeff, r) * realSphericalHarmonic(spec.l, spec.m, theta, phi);
}

/** Mean radius ⟨r⟩ = (a₀ / (2 Z_eff)) · (3n² − l(l+1)), in bohr. */
export function meanRadius(n: number, l: number, zeff: number): number {
  return (3 * n * n - l * (l + 1)) / (2 * zeff);
}

/**
 * Smallest radius r such that the radial probability ∫₀^r R² r'² dr' reaches `fraction`.
 * Integrated with Simpson's rule on steps of ⟨r⟩/400.
 */
export function radiusEnclosing(n: number, l: number, zeff: number, fraction: number): number {
  if (!(fraction > 0 && fraction < 1)) throw new RangeError(`fraction must be in (0, 1), got ${fraction}`);
  const h = meanRadius(n, l, zeff) / 400;
  const density = (r: number) => (radial(n, l, zeff, r) * r) ** 2;
  let total = 0;
  let r = 0;
  for (let step = 0; step < 1_000_000; step++) {
    total += (h / 6) * (density(r) + 4 * density(r + h / 2) + density(r + h));
    r += h;
    if (total >= fraction) return r;
  }
  throw new Error("radiusEnclosing did not converge");
}
