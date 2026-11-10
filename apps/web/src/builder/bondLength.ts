// Bond lengths from Pyykkö covalent radii (data/elements/*.json, field covalent_radius_pm).
// Plain data and functions only, so the same code runs in the geometry worker.

export interface Radii {
  readonly single?: number;
  readonly double?: number;
  readonly triple?: number;
}

/** Covalent radii in pm by atomic number. */
export type RadiusTable = Readonly<Record<number, Radii>>;

/** Fallback radius when an element has no tabulated covalent radius (Å). */
export const FALLBACK_RADIUS = 1.2;

/**
 * Radius in Å for a bond of the given order. Where a double or triple radius is missing,
 * the single radius is used; where no radius exists, FALLBACK_RADIUS.
 */
export function radiusFor(table: RadiusTable, Z: number, order: number): number {
  const r = table[Z];
  const value = order === 3 ? (r?.triple ?? r?.single) : order === 2 ? (r?.double ?? r?.single) : r?.single;
  return value !== undefined ? value / 100 : FALLBACK_RADIUS;
}
