import { describe, expect, it } from "vitest";
import { gridProbability, isoLevel, orbitalMesh, sampleOrbital } from "./isosurface.js";
import {
  associatedLegendre,
  laguerre,
  meanRadius,
  psi,
  radial,
  radiusEnclosing,
  realSphericalHarmonic,
} from "./orbital.js";

// Every (n, l, m) that occurs in a ground state of the 118 elements (n ≤ 7, l ≤ 3).
const ORBITALS: { n: number; l: number; m: number }[] = [];
for (let n = 1; n <= 7; n++) {
  for (let l = 0; l < Math.min(n, 4); l++) {
    for (let m = -l; m <= l; m++) ORBITALS.push({ n, l, m: m + 0 }); // + 0 turns −0 into 0
  }
}

/** Gauss–Legendre nodes and weights on [−1, 1] (Newton iteration on P_N). */
function gaussLegendre(order: number): { x: number[]; w: number[] } {
  const x: number[] = [];
  const w: number[] = [];
  for (let i = 1; i <= order; i++) {
    let t = Math.cos((Math.PI * (i - 0.25)) / (order + 0.5));
    let derivative = 0;
    for (let iteration = 0; iteration < 100; iteration++) {
      const p = associatedLegendre(order, 0, t);
      const pPrevious = associatedLegendre(order - 1, 0, t);
      derivative = (order * (t * p - pPrevious)) / (t * t - 1);
      const step = p / derivative;
      t -= step;
      if (Math.abs(step) < 1e-15) break;
    }
    x.push(t);
    w.push(2 / ((1 - t * t) * derivative * derivative));
  }
  return { x, w };
}

const GL = gaussLegendre(24);
const PHI_STEPS = 48;

/** ∫ f(θ, φ) dΩ, exact for products of real harmonics up to l = 3 at this order. */
function sphereIntegral(f: (theta: number, phi: number) => number): number {
  let sum = 0;
  GL.x.forEach((cosTheta, i) => {
    const theta = Math.acos(cosTheta);
    for (let s = 0; s < PHI_STEPS; s++) sum += GL.w[i]! * f(theta, (2 * Math.PI * s) / PHI_STEPS);
  });
  return (sum * 2 * Math.PI) / PHI_STEPS;
}

/** ∫₀^∞ g(r) dr by Simpson's rule up to 60 ⟨r⟩. */
function radialIntegral(n: number, l: number, zeff: number, g: (r: number) => number): number {
  const end = 60 * meanRadius(n, l, zeff);
  const steps = 20000;
  const h = end / steps;
  let sum = g(0) + g(end);
  for (let i = 1; i < steps; i++) sum += (i % 2 ? 4 : 2) * g(i * h);
  return (sum * h) / 3;
}

function signChanges(values: number[]): number {
  let changes = 0;
  let previous = 0;
  for (const v of values) {
    if (Math.abs(v) < 1e-12) continue;
    if (previous !== 0 && Math.sign(v) !== Math.sign(previous)) changes++;
    previous = v;
  }
  return changes;
}

describe("special functions", () => {
  it("evaluates Laguerre polynomials", () => {
    // L_2^(1)(x) = (x² − 6x + 6)/2
    for (const x of [0, 0.7, 3.2]) expect(laguerre(2, 1, x)).toBeCloseTo((x * x - 6 * x + 6) / 2, 12);
    // L_1^(α)(x) = 1 + α − x
    expect(laguerre(1, 5, 2)).toBeCloseTo(4, 12);
  });

  it("evaluates associated Legendre functions without the Condon–Shortley phase", () => {
    const x = 0.3;
    const s = Math.sqrt(1 - x * x);
    expect(associatedLegendre(1, 1, x)).toBeCloseTo(s, 12);
    expect(associatedLegendre(2, 0, x)).toBeCloseTo((3 * x * x - 1) / 2, 12);
    expect(associatedLegendre(3, 2, x)).toBeCloseTo(15 * x * (1 - x * x), 12);
  });
});

describe("hydrogen reference values", () => {
  it("matches closed forms for Z = 1", () => {
    // ψ_1s(0) = 1/√π, R_10(r) = 2 e^(−r), R_21(r) = r e^(−r/2) / (2√6)
    expect(psi({ n: 1, l: 0, m: 0, zeff: 1 }, 0, 0, 0)).toBeCloseTo(1 / Math.sqrt(Math.PI), 12);
    expect(radial(1, 0, 1, 1.3)).toBeCloseTo(2 * Math.exp(-1.3), 12);
    expect(radial(2, 1, 1, 1.3)).toBeCloseTo((1.3 * Math.exp(-0.65)) / (2 * Math.sqrt(6)), 12);
  });

  it("scales with Z_eff: R_nl(r; Z) = Z^(3/2) R_nl(Z r; 1)", () => {
    expect(radial(3, 1, 4, 0.5)).toBeCloseTo(4 ** 1.5 * radial(3, 1, 1, 2), 10);
  });

  it("gives positive p_x on +x and the textbook p_z form", () => {
    expect(psi({ n: 2, l: 1, m: 1, zeff: 1 }, 1, 0, 0)).toBeGreaterThan(0);
    expect(psi({ n: 2, l: 1, m: -1, zeff: 1 }, 0, 1, 0)).toBeGreaterThan(0);
    // ψ_2pz = z e^(−r/2) / (4√(2π))
    expect(psi({ n: 2, l: 1, m: 0, zeff: 1 }, 0.4, 0.2, 1.1)).toBeCloseTo(
      (1.1 * Math.exp(-Math.hypot(0.4, 0.2, 1.1) / 2)) / (4 * Math.sqrt(2 * Math.PI)),
      12,
    );
  });
});

describe("SPEC §10 Phase 2: every orbital up to n = 7, l = 3", () => {
  it.each(ORBITALS)("is normalized to 1 ± 1 % (n=$n l=$l m=$m)", ({ n, l, m }) => {
    const zeff = 1 + n; // any positive value; normalization must not depend on it
    const radialPart = radialIntegral(n, l, zeff, (r) => (radial(n, l, zeff, r) * r) ** 2);
    const angularPart = sphereIntegral((t, p) => realSphericalHarmonic(l, m, t, p) ** 2);
    // SPEC requires 1 ± 1 %; the quadrature reaches about 1e-6.
    expect(radialPart * angularPart).toBeCloseTo(1, 4);
  });

  it.each(ORBITALS)("has n − l − 1 radial and l angular nodes (n=$n l=$l m=$m)", ({ n, l, m }) => {
    const zeff = 2;
    const end = 60 * meanRadius(n, l, zeff);
    const radialSamples = Array.from({ length: 20000 }, (_, i) => radial(n, l, zeff, ((i + 0.5) * end) / 20000));
    expect(signChanges(radialSamples)).toBe(n - l - 1);

    // Nodal cones: zeros in θ ∈ (0, π) along a meridian where the φ factor is not zero.
    // Nodal planes: zeros in φ ∈ [0, 2π) on a circle where the θ factor is not zero; each plane cuts it twice.
    const am = Math.abs(m);
    const phi0 = 0.123;
    const theta0 = 1.0471;
    const cones = signChanges(Array.from({ length: 4000 }, (_, i) => realSphericalHarmonic(l, m, ((i + 0.5) * Math.PI) / 4000, phi0)));
    const crossings = signChanges(
      Array.from({ length: 4001 }, (_, i) => realSphericalHarmonic(l, m, theta0, (i * 2 * Math.PI) / 4000 + 1e-3)),
    );
    expect(cones).toBe(l - am);
    expect(crossings).toBe(2 * am);
    expect(cones + crossings / 2).toBe(l);
  });

  it("keeps real harmonics of one l orthonormal", () => {
    for (let l = 0; l <= 3; l++) {
      for (let m1 = -l; m1 <= l; m1++) {
        for (let m2 = -l; m2 <= l; m2++) {
          const overlap = sphereIntegral((t, p) => realSphericalHarmonic(l, m1, t, p) * realSphericalHarmonic(l, m2, t, p));
          expect(overlap).toBeCloseTo(m1 === m2 ? 1 : 0, 8);
        }
      }
    }
  });

  it("reproduces the mean radius formula ⟨r⟩ = (3n² − l(l+1)) / (2 Z_eff)", () => {
    for (const [n, l] of [[1, 0], [3, 2], [5, 3], [7, 0]] as const) {
      const numeric = radialIntegral(n, l, 3, (r) => radial(n, l, 3, r) ** 2 * r ** 3);
      expect(numeric).toBeCloseTo(meanRadius(n, l, 3), 6);
    }
  });
});

describe("isosurfaces", () => {
  it("encloses the requested radial probability", () => {
    const r = radiusEnclosing(1, 0, 1, 0.9);
    // Closed form for 1s: P(r) = 1 − e^(−2r)(1 + 2r + 2r²)
    expect(1 - Math.exp(-2 * r) * (1 + 2 * r + 2 * r * r)).toBeCloseTo(0.9, 3);
  });

  it("holds ≈ 1 probability on the sampling grid (3D normalization check)", () => {
    for (const spec of [
      { n: 1, l: 0, m: 0, zeff: 1 },
      { n: 3, l: 2, m: 2, zeff: 6.25 },
      { n: 4, l: 3, m: -3, zeff: 9.1 },
    ]) {
      expect(gridProbability(sampleOrbital(spec, 64))).toBeCloseTo(1, 2);
    }
  });

  it("matches the analytic 90 % surface of hydrogen 1s", () => {
    // For 1s the 90 % region is the sphere r ≤ r90, so the level is ψ(r90).
    const grid = sampleOrbital({ n: 1, l: 0, m: 0, zeff: 1 }, 80);
    const level = isoLevel(grid, 0.9);
    const r90 = radiusEnclosing(1, 0, 1, 0.9);
    expect(level).toBeCloseTo(Math.exp(-r90) / Math.sqrt(Math.PI), 2);

    const mesh = orbitalMesh({ n: 1, l: 0, m: 0, zeff: 1 }, { size: 48 });
    expect(mesh.negative.positions.length).toBe(0);
    const p = mesh.positive.positions;
    for (let i = 0; i < p.length; i += 3) {
      expect(Math.hypot(p[i]!, p[i + 1]!, p[i + 2]!)).toBeCloseTo(r90, 0);
    }
  });

  it("gives a p orbital two lobes of opposite phase along its axis", () => {
    const mesh = orbitalMesh({ n: 2, l: 1, m: 1, zeff: 1 }, { size: 40 });
    const meanX = (positions: Float32Array) => {
      let sum = 0;
      for (let i = 0; i < positions.length; i += 3) sum += positions[i]!;
      return sum / (positions.length / 3);
    };
    expect(meanX(mesh.positive.positions)).toBeGreaterThan(1);
    expect(meanX(mesh.negative.positions)).toBeLessThan(-1);
  });

  it("orients normals out of the lobe and triangles with them", () => {
    const { positions, normals } = orbitalMesh({ n: 1, l: 0, m: 0, zeff: 1 }, { size: 32 }).positive;
    for (let i = 0; i < positions.length; i += 9) {
      const a = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
      const b = [positions[i + 3]!, positions[i + 4]!, positions[i + 5]!];
      const c = [positions[i + 6]!, positions[i + 7]!, positions[i + 8]!];
      const u = b.map((x, k) => x - a[k]!);
      const v = c.map((x, k) => x - a[k]!);
      const face = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      expect(face[0]! * a[0]! + face[1]! * a[1]! + face[2]! * a[2]!).toBeGreaterThanOrEqual(0);
      expect(normals[i]! * a[0]! + normals[i + 1]! * a[1]! + normals[i + 2]! * a[2]!).toBeGreaterThan(0);
    }
  });
});
