// Generic mesher for grids with an origin (ADR 0007: orbital grids from the compute service).
import { describe, expect, it } from "vitest";
import { gridMesh, type ScalarGrid } from "./isosurface.js";

const CENTRE = [1.5, -0.7, 2.2] as const;
const SIGMA = 0.8;

/** Samples f on a cube of `size` points per axis, edge `edge`, centred on CENTRE (x fastest). */
function sample(f: (x: number, y: number, z: number) => number, size: number, edge: number): ScalarGrid {
  const spacing = edge / (size - 1);
  const origin = [CENTRE[0] - edge / 2, CENTRE[1] - edge / 2, CENTRE[2] - edge / 2] as const;
  const values = new Float32Array(size ** 3);
  let index = 0;
  for (let k = 0; k < size; k++) {
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        values[index++] = f(origin[0] + i * spacing - CENTRE[0], origin[1] + j * spacing - CENTRE[1], origin[2] + k * spacing - CENTRE[2]);
      }
    }
  }
  return { size, spacing, origin, values };
}

const gaussian = (x: number, y: number, z: number) => Math.exp(-(x * x + y * y + z * z) / (2 * SIGMA * SIGMA));

function distances(positions: Float32Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    out.push(Math.hypot(positions[i]! - CENTRE[0], positions[i + 1]! - CENTRE[1], positions[i + 2]! - CENTRE[2]));
  }
  return out;
}

describe("gridMesh on a synthetic Gaussian grid with an origin", () => {
  const grid = sample(gaussian, 48, 8 * SIGMA);

  it("places a fixed |ψ| level on the analytic sphere around the grid's centre", () => {
    // ψ = exp(−r²/2σ²) = 0.5 at r = σ √(2 ln 2).
    const mesh = gridMesh(grid, { level: 0.5 });
    const r = SIGMA * Math.sqrt(2 * Math.log(2));
    expect(mesh.level).toBe(0.5);
    expect(mesh.negative.positions.length).toBe(0);
    const d = distances(mesh.positive.positions);
    expect(d.length).toBeGreaterThan(300);
    for (const x of d) expect(Math.abs(x - r)).toBeLessThan(0.02);
    // The bounds follow the origin, not the grid index space.
    for (let axis = 0; axis < 3; axis++) {
      expect(mesh.bounds!.min[axis]).toBeCloseTo(CENTRE[axis]! - r, 1);
      expect(mesh.bounds!.max[axis]).toBeCloseTo(CENTRE[axis]! + r, 1);
    }
  });

  it("chooses the 90 % probability level like Tier A", () => {
    // ψ² is a Gaussian with s = σ/√2 per axis; 90 % of it lies within s·√χ²₃(0.9), χ²₃(0.9) = 6.2514.
    const mesh = gridMesh(grid);
    const r90 = (SIGMA / Math.SQRT2) * Math.sqrt(6.2514);
    expect(mesh.level).toBeCloseTo(Math.exp(-(r90 * r90) / (2 * SIGMA * SIGMA)), 2);
    for (const x of distances(mesh.positive.positions)) expect(Math.abs(x - r90)).toBeLessThan(0.05);
    // Σ ψ² ΔV = (π σ²)^(3/2) for this unnormalized Gaussian.
    expect(mesh.gridProbability).toBeCloseTo((Math.PI * SIGMA * SIGMA) ** 1.5, 3);
  });

  it("meshes both phases of an antisymmetric function on opposite sides", () => {
    const p = sample((x, y, z) => x * gaussian(x, y, z), 40, 8 * SIGMA);
    const mesh = gridMesh(p, { fraction: 0.9 });
    const meanX = (positions: Float32Array) => {
      let sum = 0;
      for (let i = 0; i < positions.length; i += 3) sum += positions[i]!;
      return sum / (positions.length / 3);
    };
    expect(mesh.positive.positions.length).toBeGreaterThan(0);
    expect(mesh.negative.positions.length).toBe(mesh.positive.positions.length);
    expect(meanX(mesh.positive.positions)).toBeGreaterThan(CENTRE[0] + 0.5);
    expect(meanX(mesh.negative.positions)).toBeLessThan(CENTRE[0] - 0.5);
  });

  it("rejects malformed grids", () => {
    expect(() => gridMesh({ ...grid, values: new Float32Array(10) })).toThrow(RangeError);
    expect(() => gridMesh({ ...grid, spacing: 0 })).toThrow(RangeError);
    expect(() => gridMesh({ ...grid, values: new Float32Array(grid.size ** 3) })).toThrow(RangeError);
  });
});
