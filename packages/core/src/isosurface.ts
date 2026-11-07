/**
 * Orbital isosurfaces (docs/SPEC.md §6.1, ADR 0005).
 *
 * 1. ψ is sampled on a cubic grid that encloses `ENCLOSING_FRACTION` of the radial probability.
 * 2. The density threshold c is chosen so that the grid points with |ψ|² ≥ c carry `fraction`
 *    (default 90 %) of the probability on the grid.
 * 3. The surfaces ψ = +√c (positive phase) and ψ = −√c (negative phase) are meshed with
 *    marching tetrahedra: every grid cube is split into six tetrahedra around its main diagonal.
 *    Unlike marching cubes this needs no published lookup table, and the result has no holes.
 *
 * Vertex normals come from the gradient of ψ (central differences), pointing out of the lobe.
 */

import { assertOrbitalSpec, psi, radiusEnclosing, type OrbitalSpec } from "./orbital.js";

export const ENCLOSING_FRACTION = 0.9995;

export interface OrbitalGrid {
  readonly spec: OrbitalSpec;
  /** Points per axis. */
  readonly size: number;
  /** Half edge length of the cube, bohr. */
  readonly extent: number;
  /** Grid spacing, bohr. */
  readonly spacing: number;
  /** ψ at grid point (i, j, k), stored at i + size·(j + size·k). */
  readonly values: Float64Array;
}

export function sampleOrbital(spec: OrbitalSpec, size: number): OrbitalGrid {
  assertOrbitalSpec(spec);
  if (!Number.isInteger(size) || size < 8) throw new RangeError(`Grid size must be an integer ≥ 8, got ${size}`);
  const extent = radiusEnclosing(spec.n, spec.l, spec.zeff, ENCLOSING_FRACTION);
  const spacing = (2 * extent) / (size - 1);
  const values = new Float64Array(size * size * size);
  let index = 0;
  for (let k = 0; k < size; k++) {
    const z = -extent + k * spacing;
    for (let j = 0; j < size; j++) {
      const y = -extent + j * spacing;
      for (let i = 0; i < size; i++) {
        values[index++] = psi(spec, -extent + i * spacing, y, z);
      }
    }
  }
  return { spec, size, extent, spacing, values };
}

/** Σ |ψ|² ΔV over the grid: the probability the grid holds (≈ 1 for a normalized orbital). */
export function gridProbability(grid: OrbitalGrid): number {
  let sum = 0;
  for (const v of grid.values) sum += v * v;
  return sum * grid.spacing ** 3;
}

/**
 * The density c such that the grid points with |ψ|² ≥ c hold `fraction` of the grid probability.
 * Returns the matching ψ level a = √c.
 */
export function isoLevel(grid: OrbitalGrid, fraction: number): number {
  if (!(fraction > 0 && fraction < 1)) throw new RangeError(`fraction must be in (0, 1), got ${fraction}`);
  const densities = Float64Array.from(grid.values, (v) => v * v).sort();
  let total = 0;
  for (const d of densities) total += d;
  let accumulated = 0;
  for (let i = densities.length - 1; i >= 0; i--) {
    const d = densities[i] ?? 0;
    accumulated += d;
    if (accumulated >= fraction * total) return Math.sqrt(d);
  }
  return 0;
}

export interface SurfaceMesh {
  /** x, y, z per vertex, three vertices per triangle (not indexed), bohr. */
  readonly positions: Float32Array;
  /** Unit outward normal per vertex. */
  readonly normals: Float32Array;
}

export interface OrbitalMesh {
  readonly positive: SurfaceMesh;
  readonly negative: SurfaceMesh;
  /** ψ level of the surfaces (the positive surface is ψ = +level, the negative ψ = −level). */
  readonly level: number;
  readonly extent: number;
  /** Probability held by the grid; a check on normalization and grid extent. */
  readonly gridProbability: number;
}

// Cube corners as (dx, dy, dz) and the six tetrahedra around the diagonal 0–6.
const CORNERS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
];
const TETRAHEDRA: readonly (readonly [number, number, number, number])[] = [
  [0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6],
];

class MeshBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];

  /** Adds a triangle, flipping it if its winding disagrees with the vertex normals. */
  add(p: readonly number[][], nrm: readonly number[][]): void {
    const [a, b, c] = p as [number[], number[], number[]];
    const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
    const v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
    const face = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    let dot = 0;
    for (const nv of nrm) dot += face[0]! * nv[0]! + face[1]! * nv[1]! + face[2]! * nv[2]!;
    const order = dot >= 0 ? [0, 1, 2] : [0, 2, 1];
    for (const o of order) {
      this.positions.push(...p[o]!);
      this.normals.push(...nrm[o]!);
    }
  }

  build(): SurfaceMesh {
    return { positions: Float32Array.from(this.positions), normals: Float32Array.from(this.normals) };
  }
}

/**
 * Meshes the surface f = level, where f = sign·ψ, with the inside being f > level.
 */
function meshLevel(grid: OrbitalGrid, sign: 1 | -1, level: number): SurfaceMesh {
  const { size, extent, spacing, values } = grid;
  const at = (i: number, j: number, k: number) => sign * (values[i + size * (j + size * k)] ?? 0);
  const gradient = (i: number, j: number, k: number): number[] => {
    const d = (lo: number, hi: number, span: number) => (hi - lo) / (span * spacing);
    const gx = d(at(Math.max(i - 1, 0), j, k), at(Math.min(i + 1, size - 1), j, k), Math.min(i + 1, size - 1) - Math.max(i - 1, 0));
    const gy = d(at(i, Math.max(j - 1, 0), k), at(i, Math.min(j + 1, size - 1), k), Math.min(j + 1, size - 1) - Math.max(j - 1, 0));
    const gz = d(at(i, j, Math.max(k - 1, 0)), at(i, j, Math.min(k + 1, size - 1)), Math.min(k + 1, size - 1) - Math.max(k - 1, 0));
    return [gx, gy, gz];
  };

  const builder = new MeshBuilder();
  const cornerIndex: [number, number, number][] = CORNERS.map(() => [0, 0, 0]);
  const cornerValue = new Float64Array(8);

  for (let k = 0; k < size - 1; k++) {
    for (let j = 0; j < size - 1; j++) {
      for (let i = 0; i < size - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = CORNERS[c]!;
          cornerIndex[c] = [i + dx, j + dy, k + dz];
          const value = at(i + dx, j + dy, k + dz) - level;
          cornerValue[c] = value;
          if (value > 0) inside++;
        }
        if (inside === 0 || inside === 8) continue;

        for (const tet of TETRAHEDRA) {
          const ins = tet.filter((c) => cornerValue[c]! > 0);
          const outs = tet.filter((c) => cornerValue[c]! <= 0);
          if (ins.length === 0 || outs.length === 0) continue;

          const crossing = (a: number, b: number): [number[], number[]] => {
            const va = cornerValue[a]!;
            const vb = cornerValue[b]!;
            const t = va / (va - vb);
            const ia = cornerIndex[a]!;
            const ib = cornerIndex[b]!;
            const point = [0, 1, 2].map((axis) => -extent + spacing * (ia[axis]! + t * (ib[axis]! - ia[axis]!)));
            const ga = gradient(...ia);
            const gb = gradient(...ib);
            const g = [0, 1, 2].map((axis) => ga[axis]! + t * (gb[axis]! - ga[axis]!));
            const length = Math.hypot(g[0]!, g[1]!, g[2]!) || 1;
            // The inside has larger f, so the outward normal is −∇f.
            return [point, g.map((x) => -x / length)];
          };

          if (ins.length === 1 || outs.length === 1) {
            const [apex, others] = ins.length === 1 ? [ins[0]!, outs] : [outs[0]!, ins];
            const hits = others.map((o) => crossing(apex, o));
            builder.add(hits.map((h) => h[0]), hits.map((h) => h[1]));
          } else {
            const [a, b] = ins as [number, number];
            const [c, d] = outs as [number, number];
            const q = [crossing(a, c), crossing(a, d), crossing(b, d), crossing(b, c)];
            builder.add([q[0]![0], q[1]![0], q[2]![0]], [q[0]![1], q[1]![1], q[2]![1]]);
            builder.add([q[0]![0], q[2]![0], q[3]![0]], [q[0]![1], q[2]![1], q[3]![1]]);
          }
        }
      }
    }
  }
  return builder.build();
}

export function orbitalMesh(spec: OrbitalSpec, options: { size?: number; fraction?: number } = {}): OrbitalMesh {
  const grid = sampleOrbital(spec, options.size ?? 56);
  const level = isoLevel(grid, options.fraction ?? 0.9);
  return {
    positive: meshLevel(grid, 1, level),
    negative: meshLevel(grid, -1, level),
    level,
    extent: grid.extent,
    gridProbability: gridProbability(grid),
  };
}
