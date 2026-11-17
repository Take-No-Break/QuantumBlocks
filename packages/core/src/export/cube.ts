/**
 * Gaussian cube writer (Gaussian cubegen documentation; P. Bourke's cube description). The header
 * is the fixed-column layout of the compute service's cube files (orbitals.py in
 * services/compute), so a Fortran-style reader that cuts fields by column reads both alike.
 *
 * - Lines 1–2: comments.
 * - Line 3: atom count and origin, format I5,3F12.6 (41 characters). Lines 4–6: point count and
 *   step vector of each axis, the same format. Counts are positive, so every length is in bohr.
 * - One line per atom: atomic number, nuclear charge, x, y, z (bohr), format I5,4F12.6
 *   (53 characters).
 * - Fields are written with no separator. A value that does not fit its width (an integer above
 *   99999 or below -9999, |x| ≥ 1e5 for a negative or 1e6 for a positive F12.6 field) is refused.
 * - Values: x outermost, z innermost; every z row starts on a new line; 6 values per line, %13.5E.
 */

import { sampleOrbital } from "../isosurface.js";
import { type OrbitalSpec } from "../orbital.js";

export interface CubeAtom {
  readonly Z: number;
  /** Nuclear charge column; defaults to Z. */
  readonly charge?: number;
  /** bohr */
  readonly position: readonly [number, number, number];
}

export interface CubeInput {
  readonly comment1: string;
  readonly comment2: string;
  readonly atoms: readonly CubeAtom[];
  /** bohr */
  readonly origin: readonly [number, number, number];
  /** Point counts along axes 1, 2, 3 (x, y, z). */
  readonly counts: readonly [number, number, number];
  /** Step vectors of axes 1, 2, 3, bohr. */
  readonly steps: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
  /** Value at (i1, i2, i3), with i1 the slowest (x) and i3 the fastest (z) index. */
  readonly value: (i1: number, i2: number, i3: number) => number;
}

const pad = (s: string, width: number) => s.padStart(width, " ");

/** Fortran I5: an integer right-aligned in exactly 5 columns. */
function int5(value: number, what: string): string {
  if (!Number.isInteger(value)) throw new RangeError(`cube ${what} ${value} is not an integer`);
  const text = String(value);
  if (text.length > 5) throw new RangeError(`cube ${what} ${value} does not fit the I5 field`);
  return pad(text, 5);
}

/** Fortran F12.6 (C printf "%12.6f"): exactly 12 columns. */
function fixed6(value: number, what: string): string {
  if (!Number.isFinite(value)) throw new RangeError(`cube ${what} ${value} is not finite`);
  const v = Object.is(value, -0) || Math.abs(value) < 5e-7 ? 0 : value;
  const text = v.toFixed(6);
  if (text.length > 12) throw new RangeError(`cube ${what} ${value} does not fit the F12.6 field`);
  return pad(text, 12);
}

/** C printf "%13.5E": mantissa with 5 decimals, exponent sign and at least two digits. */
export function formatE13(value: number): string {
  if (!Number.isFinite(value)) throw new RangeError(`cube value ${value} is not finite`);
  // Values below 1e-99 would need a three-digit exponent and lose the separating space.
  const v = Math.abs(value) < 1e-99 ? 0 : value;
  const [mantissa, exponent] = v.toExponential(5).split("e") as [string, string];
  const sign = exponent.startsWith("-") ? "-" : "+";
  const digits = exponent.replace(/^[+-]/, "").padStart(2, "0");
  return pad(`${mantissa}E${sign}${digits}`, 13);
}

export function writeCube(input: CubeInput): string {
  const [n1, n2, n3] = input.counts;
  for (const n of input.counts) if (!Number.isInteger(n) || n < 1) throw new RangeError(`cube point count ${n} must be a positive integer`);
  const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");
  const lines: string[] = [oneLine(input.comment1), oneLine(input.comment2)];
  // I5,3F12.6 and I5,4F12.6 with no separators: every field sits in its own fixed columns.
  lines.push(`${int5(input.atoms.length, "atom count")}${input.origin.map((v) => fixed6(v, "origin")).join("")}`);
  input.counts.forEach((n, axis) => lines.push(`${int5(n, "point count")}${input.steps[axis]!.map((v) => fixed6(v, "step")).join("")}`));
  for (const atom of input.atoms) {
    lines.push(`${int5(atom.Z, "atomic number")}${fixed6(atom.charge ?? atom.Z, "nuclear charge")}${atom.position.map((v) => fixed6(v, "atom position")).join("")}`);
  }
  for (let i1 = 0; i1 < n1; i1++) {
    for (let i2 = 0; i2 < n2; i2++) {
      let row = "";
      for (let i3 = 0; i3 < n3; i3++) {
        row += formatE13(input.value(i1, i2, i3));
        if (i3 % 6 === 5 || i3 === n3 - 1) {
          lines.push(row);
          row = "";
        }
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Tier A orbital cube: ψ of a hydrogen-like orbital on the same grid as the isosurface
 * (isosurface.ts sampleOrbital: a cube of `size`³ points with half edge length r_enc).
 */
export function tierAOrbitalCube(options: {
  readonly spec: OrbitalSpec;
  readonly Z: number;
  readonly size: number;
  readonly title: string;
}): string {
  const grid = sampleOrbital(options.spec, options.size);
  const { size, spacing, extent, values } = grid;
  return writeCube({
    comment1: options.title,
    comment2: `QuantumBlocks Tier A psi (hydrogen-like, Z_eff = ${options.spec.zeff}), bohr, bohr^-3/2; x outer, z inner loop`,
    atoms: [{ Z: options.Z, position: [0, 0, 0] }],
    origin: [-extent, -extent, -extent],
    counts: [size, size, size],
    steps: [
      [spacing, 0, 0],
      [0, spacing, 0],
      [0, 0, spacing],
    ],
    // sampleOrbital stores (i, j, k) at i + size·(j + size·k), x fastest.
    value: (ix, iy, iz) => values[ix + size * (iy + size * iz)]!,
  });
}

export interface ParsedCube {
  readonly comments: readonly [string, string];
  readonly atomCount: number;
  readonly origin: readonly number[];
  readonly counts: readonly number[];
  readonly steps: readonly (readonly number[])[];
  readonly atoms: readonly (readonly number[])[];
  /** Values in file order (x outer, z inner). */
  readonly values: readonly number[];
}

/**
 * Reads a cube file written by writeCube (single value per point, positive counts). The header
 * and atom lines are cut at their fixed columns (I5, then F12.6 fields), as a Fortran reader does;
 * the values are split on white space.
 */
export function parseCube(text: string): ParsedCube {
  const lines = text.split("\n");
  const numbers = (line: string | undefined) => (line ?? "").trim().split(/\s+/).map(Number);
  const fixed = (line: string | undefined, floats: number) => {
    const l = line ?? "";
    return [Number(l.slice(0, 5)), ...Array.from({ length: floats }, (_, k) => Number(l.slice(5 + 12 * k, 17 + 12 * k)))];
  };
  const head = fixed(lines[2], 3);
  const atomCount = head[0]!;
  const axes = [3, 4, 5].map((i) => fixed(lines[i], 3));
  const atoms = Array.from({ length: Math.abs(atomCount) }, (_, k) => fixed(lines[6 + k], 4));
  const values = lines
    .slice(6 + Math.abs(atomCount))
    .filter((l) => l.trim() !== "")
    .flatMap((l) => numbers(l));
  return {
    comments: [lines[0] ?? "", lines[1] ?? ""],
    atomCount,
    origin: head.slice(1, 4),
    counts: axes.map((a) => a[0]!),
    steps: axes.map((a) => a.slice(1, 4)),
    atoms,
    values,
  };
}
