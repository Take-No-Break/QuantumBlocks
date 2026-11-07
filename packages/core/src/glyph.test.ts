import { describe, expect, it } from "vitest";
import {
  cornerAngle,
  polygonVertices,
  probabilityCircleRadius,
  schematicShellRadii,
} from "./glyph.js";

const EPS = 1e-12;

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe("polygonVertices", () => {
  it("returns N corners, all at distance R from the center", () => {
    for (let n = 1; n <= 32; n++) {
      const center = { x: 3, y: -2 };
      const vertices = polygonVertices(n, 5, center);
      expect(vertices).toHaveLength(n);
      for (const v of vertices) expect(distance(v, center)).toBeCloseTo(5, 12);
    }
  });

  it("puts the first corner at the top in screen coordinates (y down)", () => {
    const [first] = polygonVertices(6, 1);
    expect(first?.x).toBeCloseTo(0, 12);
    expect(first?.y).toBeCloseTo(-1, 12);
  });

  it("makes all edges equal (regular polygon)", () => {
    for (let n = 3; n <= 32; n++) {
      const v = polygonVertices(n, 2);
      const edges = v.map((p, i) => distance(p, v[(i + 1) % n]!));
      const expected = 2 * 2 * Math.sin(Math.PI / n);
      for (const e of edges) expect(Math.abs(e - expected)).toBeLessThan(EPS);
    }
  });

  it("places N = 2 corners exactly opposite each other", () => {
    const [a, b] = polygonVertices(2, 1);
    expect(distance(a!, b!)).toBeCloseTo(2, 12);
  });

  it("rejects invalid input", () => {
    expect(() => polygonVertices(0, 1)).toThrow(RangeError);
    expect(() => polygonVertices(2.5, 1)).toThrow(RangeError);
    expect(() => polygonVertices(3, 0)).toThrow(RangeError);
    expect(() => polygonVertices(3, Number.NaN)).toThrow(RangeError);
  });
});

describe("cornerAngle", () => {
  it("follows θ_k = −π/2 + 2πk/N", () => {
    expect(cornerAngle(0, 6)).toBeCloseTo(-Math.PI / 2, 15);
    expect(cornerAngle(3, 6)).toBeCloseTo(Math.PI / 2, 15);
  });
});

describe("probabilityCircleRadius", () => {
  it("equals the inscribed radius R·cos(π/N) for N ≥ 3", () => {
    // Hexagon (oxygen, 6 valence electrons): R·cos(30°) = R·√3/2
    expect(probabilityCircleRadius(6, 1)).toBeCloseTo(Math.sqrt(3) / 2, 15);
    // Square: R·cos(45°)
    expect(probabilityCircleRadius(4, 2)).toBeCloseTo(Math.SQRT2, 15);
  });

  it("touches every edge midpoint of the polygon", () => {
    for (let n = 3; n <= 32; n++) {
      const v = polygonVertices(n, 1);
      const mid = { x: (v[0]!.x + v[1]!.x) / 2, y: (v[0]!.y + v[1]!.y) / 2 };
      expect(Math.hypot(mid.x, mid.y)).toBeCloseTo(probabilityCircleRadius(n, 1), 12);
    }
  });

  it("equals R for N = 1 and N = 2 (no polygon)", () => {
    expect(probabilityCircleRadius(1, 3)).toBe(3);
    expect(probabilityCircleRadius(2, 3)).toBe(3);
  });
});

describe("schematicShellRadii", () => {
  it("returns n−1 evenly spaced inner shells", () => {
    expect(schematicShellRadii(1, 1)).toEqual([]);
    expect(schematicShellRadii(4, 8)).toEqual([2, 4, 6]);
  });
});
