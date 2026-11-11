// Data preparation for the MO energy-level diagram: HOMO / LUMO selection, an energy window around
// the frontier orbitals, and grouping of degenerate levels.
import { HARTREE_EV, type ComputeResult, type OrbitalChannel, type OrbitalRef, type Spin } from "./types.js";

/** Levels closer than this (hartree, ≈ 2.7 meV) are drawn as one degenerate set. */
export const DEGENERACY_HARTREE = 1e-4;
/** An orbital counts as occupied above this occupation (allows fractional occupations). */
export const OCCUPIED = 0.01;

export interface MoLevel {
  readonly spin: Spin;
  /** Index in the channel, as used by POST /jobs/{id}/orbital-grid. */
  readonly index: number;
  readonly energy_eV: number;
  readonly occupation: number;
  readonly label: string | undefined;
  readonly homo: boolean;
  readonly lumo: boolean;
}

export interface MoGroup {
  readonly energy_eV: number;
  readonly levels: readonly MoLevel[];
}

export interface MoChannelDiagram {
  readonly spin: Spin;
  readonly groups: readonly MoGroup[];
  /** Orbitals left out below and above the window. */
  readonly hiddenBelow: number;
  readonly hiddenAbove: number;
}

export interface MoDiagram {
  readonly channels: readonly MoChannelDiagram[];
  readonly homo: OrbitalRef | undefined;
  readonly lumo: OrbitalRef | undefined;
  readonly gap_eV: number | undefined;
  /** Lowest and highest energy shown, eV. */
  readonly range: readonly [number, number];
  readonly openShell: boolean;
}

/** HOMO: highest occupied orbital over all channels; LUMO: lowest unoccupied one. */
export function frontierOrbitals(channels: readonly OrbitalChannel[]): { homo: OrbitalRef | undefined; lumo: OrbitalRef | undefined } {
  let homo: OrbitalRef | undefined;
  let lumo: OrbitalRef | undefined;
  for (const c of channels) {
    c.energies_hartree.forEach((energy, index) => {
      const occupied = (c.occupations[index] ?? 0) > OCCUPIED;
      if (occupied && (!homo || energy > homo.energy_hartree)) homo = { spin: c.spin, index, energy_hartree: energy };
      if (!occupied && (!lumo || energy < lumo.energy_hartree)) lumo = { spin: c.spin, index, energy_hartree: energy };
    });
  }
  return { homo, lumo };
}

/** Groups levels (sorted by energy) whose neighbours lie within `tolerance` hartree. */
export function groupDegenerate(levels: readonly MoLevel[], tolerance = DEGENERACY_HARTREE): MoGroup[] {
  const sorted = [...levels].sort((a, b) => a.energy_eV - b.energy_eV);
  const groups: MoLevel[][] = [];
  const toleranceEv = tolerance * HARTREE_EV;
  for (const level of sorted) {
    const last = groups[groups.length - 1];
    const previous = last?.[last.length - 1];
    if (last && previous && level.energy_eV - previous.energy_eV <= toleranceEv) last.push(level);
    else groups.push([level]);
  }
  return groups.map((g) => ({ energy_eV: g.reduce((s, l) => s + l.energy_eV, 0) / g.length, levels: g }));
}

export interface MoDiagramOptions {
  /** Orbitals shown below each channel's highest occupied orbital (all when undefined). */
  readonly below?: number;
  /** Orbitals shown above each channel's lowest unoccupied orbital (all when undefined). */
  readonly above?: number;
  readonly tolerance?: number;
}

export function prepareMoDiagram(orbitals: NonNullable<ComputeResult["orbitals"]>, options: MoDiagramOptions = {}): MoDiagram {
  const computed = frontierOrbitals(orbitals.channels);
  const homo = orbitals.homo ?? computed.homo;
  const lumo = orbitals.lumo ?? computed.lumo;
  const is = (ref: OrbitalRef | undefined, spin: Spin, index: number) => !!ref && ref.spin === spin && ref.index === index;

  let lo = Infinity;
  let hi = -Infinity;
  const channels = orbitals.channels.map((c): MoChannelDiagram => {
    const n = c.energies_hartree.length;
    let lastOccupied = -1;
    c.occupations.forEach((occ, i) => {
      if (occ > OCCUPIED) lastOccupied = i;
    });
    const firstVirtual = lastOccupied + 1;
    const start = options.below === undefined ? 0 : Math.max(0, lastOccupied - options.below);
    const end = options.above === undefined ? n - 1 : Math.min(n - 1, firstVirtual + options.above);
    const levels: MoLevel[] = [];
    for (let index = start; index <= end; index++) {
      const energy_eV = (c.energies_hartree[index] ?? 0) * HARTREE_EV;
      lo = Math.min(lo, energy_eV);
      hi = Math.max(hi, energy_eV);
      levels.push({
        spin: c.spin,
        index,
        energy_eV,
        occupation: c.occupations[index] ?? 0,
        label: c.labels[index],
        homo: is(homo, c.spin, index),
        lumo: is(lumo, c.spin, index),
      });
    }
    return { spin: c.spin, groups: groupDegenerate(levels, options.tolerance), hiddenBelow: start, hiddenAbove: Math.max(0, n - 1 - end) };
  });

  const gap_eV =
    orbitals.gap_eV ?? (homo && lumo ? (lumo.energy_hartree - homo.energy_hartree) * HARTREE_EV : undefined);
  return {
    channels,
    homo,
    lumo,
    gap_eV: gap_eV ?? undefined,
    range: Number.isFinite(lo) ? [lo, hi] : [0, 0],
    openShell: orbitals.channels.length > 1,
  };
}
