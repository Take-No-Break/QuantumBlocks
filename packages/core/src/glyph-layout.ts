/**
 * Glyph layout for an element (docs/SPEC.md §4.3, §6.3; ADR 0005).
 *
 * Mode 1 ("valence"): one corner per valence electron.
 * Mode 2 ("slots"): one corner per place in the valence capacity (2, 8, 18 or 32); empty places are slots.
 *
 * Corner order (both modes), starting at the top and going clockwise:
 * valence subshells in ascending (n, l); within a subshell, m_l from +l down to −l;
 * within an orbital, spin up then spin down. The two places of one orbital are therefore
 * neighbouring corners, and a doubly occupied orbital is drawn as a linked pair.
 */

import type { ElementRecord } from "./element.js";
import { polygonVertices, probabilityCircleRadius, schematicShellRadii, type Point } from "./glyph.js";

export type GlyphMode = "valence" | "slots";

const L_LETTERS = "spdf";

export interface GlyphCorner extends Point {
  readonly index: number;
  /** Subshell label (e.g. "3d") and m_l of the orbital this corner belongs to. */
  readonly subshell: string;
  readonly ml: number;
  /** Spin of the electron on this corner; absent for an empty slot (mode 2 only). */
  readonly spin?: 0.5 | -0.5;
  /** True when the orbital holds two electrons. */
  readonly paired: boolean;
}

export interface GlyphLayout {
  readonly mode: GlyphMode;
  readonly radius: number;
  readonly corners: readonly GlyphCorner[];
  /** Index pairs of corners that hold the two electrons of one orbital. */
  readonly pairs: readonly (readonly [number, number])[];
  /** Radius of the probability circle (inscribed circle for N ≥ 3). */
  readonly probabilityRadius: number;
  readonly innerShells: readonly { readonly n: number; readonly electrons: number; readonly radius: number }[];
  readonly valenceElectrons: number;
  readonly capacity: number;
  readonly unpairedElectrons: number;
}

interface Place {
  readonly subshell: string;
  readonly ml: number;
  readonly spin: 0.5 | -0.5;
}

function subshellLabel(n: number, l: number): string {
  return `${n}${L_LETTERS[l]}`;
}

/** Subshells that make up the valence capacity, by block (data/manifest.json, "valence-by-block"). */
export function capacitySubshells(element: Pick<ElementRecord, "Z" | "position">): { n: number; l: number }[] {
  const n = element.position.period;
  if (n === 1) return [{ n: 1, l: 0 }];
  const shells = [
    { n, l: 0 },
    { n, l: 1 },
  ];
  if (element.position.block === "d" || element.position.block === "f") shells.push({ n: n - 1, l: 2 });
  if (element.position.block === "f") shells.push({ n: n - 2, l: 3 });
  return shells.sort((a, b) => a.n - b.n || a.l - b.l);
}

function places(shells: readonly { n: number; l: number }[]): Place[] {
  const result: Place[] = [];
  for (const { n, l } of shells) {
    for (let ml = l; ml >= -l; ml--) {
      result.push({ subshell: subshellLabel(n, l), ml: ml + 0, spin: 0.5 }, { subshell: subshellLabel(n, l), ml: ml + 0, spin: -0.5 });
    }
  }
  return result;
}

export function glyphLayout(element: ElementRecord, mode: GlyphMode, radius = 80): GlyphLayout {
  const { glyph, orbitals } = element;
  const valence = new Set(glyph.valence_subshells);
  const occupied = new Map<string, readonly (0.5 | -0.5)[]>();
  for (const o of orbitals) {
    if (valence.has(o.subshell)) occupied.set(`${o.subshell}/${o.ml}`, o.spins);
  }

  const capacityShells = capacitySubshells(element);
  const allPlaces = places(capacityShells);
  const filled = (p: Place) => occupied.get(`${p.subshell}/${p.ml}`)?.includes(p.spin) ?? false;
  const isPaired = (p: Place) => (occupied.get(`${p.subshell}/${p.ml}`)?.length ?? 0) === 2;

  // Valence subshells outside the capacity set would be lost; the data convention excludes this.
  const placed = allPlaces.filter(filled).length;
  if (placed !== glyph.valence_electrons) {
    throw new Error(`${element.symbol}: ${placed} valence electrons placed, data says ${glyph.valence_electrons}`);
  }

  const shown = mode === "valence" ? allPlaces.filter(filled) : allPlaces;
  const vertices = polygonVertices(shown.length, radius);
  const corners: GlyphCorner[] = shown.map((p, index) => {
    const v = vertices[index]!;
    const base = { index, x: v.x, y: v.y, subshell: p.subshell, ml: p.ml, paired: isPaired(p) };
    return filled(p) ? { ...base, spin: p.spin } : base;
  });

  const pairs: [number, number][] = [];
  for (let i = 0; i + 1 < corners.length; i++) {
    const a = corners[i]!;
    const b = corners[i + 1]!;
    if (a.paired && a.spin === 0.5 && b.spin === -0.5 && a.subshell === b.subshell && a.ml === b.ml) pairs.push([i, i + 1]);
  }

  // Schematic radii r_i = R·i/n with n = the period (SPEC §6.3). The period is used rather than the
  // highest occupied shell so that Pd ([Kr] 4d¹⁰, period 5) still draws shell 4 inside the polygon.
  const schematic = schematicShellRadii(element.position.period, radius);
  const innerShells = glyph.inner_shells.map((s) => {
    const r = schematic[s.n - 1];
    if (r === undefined) throw new Error(`${element.symbol}: inner shell ${s.n} is not below period ${element.position.period}`);
    return { n: s.n, electrons: s.electrons, radius: r };
  });

  return {
    mode,
    radius,
    corners,
    pairs,
    probabilityRadius: probabilityCircleRadius(shown.length, radius),
    innerShells,
    valenceElectrons: glyph.valence_electrons,
    capacity: glyph.valence_capacity,
    unpairedElectrons: corners.filter((c) => c.spin !== undefined && !c.paired).length,
  };
}
