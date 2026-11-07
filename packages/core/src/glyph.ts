/**
 * Glyph geometry (docs/SPEC.md §6.3).
 *
 * Coordinates are screen / SVG coordinates: x to the right, y pointing DOWN.
 * With θ_k = −π/2 + 2πk/N the first corner (k = 0) is therefore at the top,
 * and corners proceed clockwise on screen.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

const ORIGIN: Point = { x: 0, y: 0 };

function assertCornerCount(n: number): void {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`Corner count must be a positive integer, got ${n}`);
  }
}

function assertRadius(r: number): void {
  if (!Number.isFinite(r) || r <= 0) {
    throw new RangeError(`Radius must be a positive finite number, got ${r}`);
  }
}

/** Angle of corner k of an N-gon: θ_k = −π/2 + 2πk/N. */
export function cornerAngle(k: number, n: number): number {
  return -Math.PI / 2 + (2 * Math.PI * k) / n;
}

/** Corners v_k = c + R·(cos θ_k, sin θ_k), k = 0 … N−1. */
export function polygonVertices(n: number, radius: number, center: Point = ORIGIN): Point[] {
  assertCornerCount(n);
  assertRadius(radius);
  return Array.from({ length: n }, (_, k) => {
    const theta = cornerAngle(k, n);
    return { x: center.x + radius * Math.cos(theta), y: center.y + radius * Math.sin(theta) };
  });
}

/**
 * Radius of the circle that stands for the probability region of the outer shell.
 * For N ≥ 3 it is the inscribed circle of the N-gon, r_in = R·cos(π/N).
 * For N = 1 (a point) and N = 2 (two opposite points) there is no polygon;
 * the corners lie on the circle itself, so the radius is R.
 */
export function probabilityCircleRadius(n: number, radius: number): number {
  assertCornerCount(n);
  assertRadius(radius);
  return n >= 3 ? radius * Math.cos(Math.PI / n) : radius;
}

/**
 * Schematic radii of the inner shells: r_i = R·i/n for i = 1 … n−1,
 * where n is the number of the outer shell.
 */
export function schematicShellRadii(outerShell: number, radius: number): number[] {
  assertCornerCount(outerShell);
  assertRadius(radius);
  return Array.from({ length: outerShell - 1 }, (_, i) => (radius * (i + 1)) / outerShell);
}
