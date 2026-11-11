// Layout of the MO energy-level diagram. Every level line sits exactly at its energy on a linear
// axis; only the text labels move to avoid each other, joined to their level by a leader line.
// The default window runs from HOMO − 15 eV to LUMO + 10 eV (clamped to the computed levels); the
// levels outside it are returned for a summary instead of being squeezed onto the axis.
import type { MoDiagram, MoLevel } from "./mo.js";
import type { Spin } from "./types.js";

/** Default window below the HOMO and above the LUMO, eV. */
export const WINDOW_BELOW_HOMO_EV = 15;
export const WINDOW_ABOVE_LUMO_EV = 10;

export const LEVEL_W = 26;
export const LEVEL_GAP = 6;
export const AXIS_W = 52;
export const TOP = 20;
export const BOTTOM = 22;
/** Plot height for the default window and for "show all levels", px. */
export const PLOT_H = 340;
export const PLOT_H_ALL = 560;
/** Minimum vertical distance between two labels of one column, px. */
export const LABEL_SEPARATION = 12;
const LABEL_LANE_W = 74;
const COLUMN_PAD = 16;

/** A "nice" tick step (1, 2 or 5 × 10^k) for about `count` ticks over `span`. */
export function tickStep(span: number, count = 6): number {
  if (!(span > 0)) return 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const m = raw / power;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * power;
}

export interface PlacedLevel {
  readonly level: MoLevel;
  /** Left end of the level line. */
  readonly x: number;
  /** Always scale(level.energy_eV). */
  readonly y: number;
}

export interface PlacedLabel {
  readonly frontier: "HOMO" | "LUMO" | undefined;
  /** Number of degenerate levels in the group (shown as "×n" when above 1). */
  readonly count: number;
  readonly x: number;
  /** Centre line of the text, after collision resolution. */
  readonly y: number;
  /** Where the leader line starts: the right end and height of the group's level lines. */
  readonly anchorX: number;
  readonly anchorY: number;
  /** The label was moved away from its level, so a leader line is drawn. */
  readonly leader: boolean;
}

export interface MoLayoutColumn {
  readonly spin: Spin;
  /** Centre of the level lines. */
  readonly cx: number;
  readonly levels: readonly PlacedLevel[];
  readonly labels: readonly PlacedLabel[];
}

export interface MoLayout {
  /** Energy window of the levels drawn, eV. */
  readonly window: readonly [number, number];
  /** Energy range of the axis (the window, extended to include 0 eV, plus a margin), eV. */
  readonly axis: readonly [number, number];
  readonly scale: (energy_eV: number) => number;
  readonly ticks: readonly number[];
  readonly tickStep: number;
  readonly width: number;
  readonly height: number;
  readonly plotTop: number;
  readonly plotBottom: number;
  readonly columns: readonly MoLayoutColumn[];
  /** Levels below and above the window (both spin channels), sorted by energy. */
  readonly outsideBelow: readonly MoLevel[];
  readonly outsideAbove: readonly MoLevel[];
}

export interface MoLayoutOptions {
  /** Draw every level instead of the window around the frontier orbitals. */
  readonly showAll?: boolean;
}

/** Energy (eV) of the diagram's HOMO or LUMO level, when that level is in the diagram. */
function frontierEnergy(diagram: MoDiagram, which: "homo" | "lumo"): number | undefined {
  const ref = diagram[which];
  if (!ref) return undefined;
  for (const c of diagram.channels)
    for (const g of c.groups) for (const l of g.levels) if (l.spin === ref.spin && l.index === ref.index) return l.energy_eV;
  return undefined;
}

/**
 * Places labels near their anchors with at least `separation` between neighbours, inside
 * [min, max] when there is room. Labels keep their order; each moves as little as the pass allows.
 */
export function spreadLabels(anchors: readonly number[], separation: number, min: number, max: number): number[] {
  const order = anchors.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y || a.i - b.i);
  const ys = order.map((o) => Math.min(Math.max(o.y, min), max));
  for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i]!, ys[i - 1]! + separation);
  // Pull back from the bottom edge, then make sure nothing went above the top edge.
  if (ys.length > 0 && ys[ys.length - 1]! > max) {
    ys[ys.length - 1] = Math.max(max, min + (ys.length - 1) * separation);
    for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i]!, ys[i + 1]! - separation);
    for (let i = 0; i < ys.length; i++) ys[i] = Math.max(ys[i]!, i === 0 ? min : ys[i - 1]! + separation);
  }
  const out = new Array<number>(anchors.length);
  order.forEach((o, k) => (out[o.i] = ys[k]!));
  return out;
}

export function layoutMoDiagram(diagram: MoDiagram, options: MoLayoutOptions = {}): MoLayout {
  const all = diagram.channels.flatMap((c) => c.groups.flatMap((g) => g.levels));
  const energies = all.map((l) => l.energy_eV);
  const dataMin = energies.length ? Math.min(...energies) : 0;
  const dataMax = energies.length ? Math.max(...energies) : 0;
  const homo = frontierEnergy(diagram, "homo");
  const lumo = frontierEnergy(diagram, "lumo");

  let lo = dataMin;
  let hi = dataMax;
  if (!options.showAll) {
    if (homo !== undefined) lo = Math.min(Math.max(dataMin, homo - WINDOW_BELOW_HOMO_EV), homo);
    if (lumo !== undefined) hi = Math.max(Math.min(dataMax, lumo + WINDOW_ABOVE_LUMO_EV), lumo);
  }
  const inWindow = (l: MoLevel) => l.energy_eV >= lo && l.energy_eV <= hi;

  // The axis always shows 0 eV (the reference of orbital energies), so bound levels read as negative.
  const axisLoRaw = Math.min(lo, 0);
  const axisHiRaw = Math.max(hi, 0);
  const span = Math.max(axisHiRaw - axisLoRaw, 1);
  const pad = span * 0.04;
  const axisLo = axisLoRaw - pad;
  const axisHi = axisHiRaw + pad;
  const plotH = options.showAll ? PLOT_H_ALL : PLOT_H;
  const plotTop = TOP;
  const plotBottom = TOP + plotH;
  const scale = (e: number) => plotTop + ((axisHi - e) / (axisHi - axisLo)) * plotH;

  const step = tickStep(axisHi - axisLo);
  const ticks: number[] = [];
  for (let k = Math.ceil(axisLo / step); k * step <= axisHi; k++) ticks.push(k * step === 0 ? 0 : k * step);

  let x = AXIS_W;
  let bottom = plotBottom;
  const columns = diagram.channels.map((channel): MoLayoutColumn => {
    const groups = channel.groups.map((g) => g.levels.filter(inWindow)).filter((levels) => levels.length > 0);
    const widest = Math.max(LEVEL_W, ...groups.map((levels) => levels.length * LEVEL_W + (levels.length - 1) * LEVEL_GAP));
    const cx = x + COLUMN_PAD + widest / 2;
    const laneX = cx + widest / 2 + 10;
    x += COLUMN_PAD + widest + 10 + LABEL_LANE_W;

    const levels: PlacedLevel[] = [];
    const wanted: { frontier: PlacedLabel["frontier"]; count: number; anchorX: number; anchorY: number }[] = [];
    for (const group of groups) {
      const total = group.length * LEVEL_W + (group.length - 1) * LEVEL_GAP;
      group.forEach((level, k) => levels.push({ level, x: cx - total / 2 + k * (LEVEL_W + LEVEL_GAP), y: scale(level.energy_eV) }));
      const frontier = group.some((l) => l.homo) ? "HOMO" : group.some((l) => l.lumo) ? "LUMO" : undefined;
      if (frontier || group.length > 1) {
        const mean = group.reduce((s, l) => s + l.energy_eV, 0) / group.length;
        wanted.push({ frontier, count: group.length, anchorX: cx + total / 2 + 2, anchorY: scale(mean) });
      }
    }
    const ys = spreadLabels(wanted.map((w) => w.anchorY), LABEL_SEPARATION, plotTop, plotBottom);
    const labels = wanted.map((w, i): PlacedLabel => ({ ...w, x: laneX, y: ys[i]!, leader: Math.abs(ys[i]! - w.anchorY) > 0.5 }));
    bottom = Math.max(bottom, ...labels.map((l) => l.y + 6));
    return { spin: channel.spin, cx, levels, labels };
  });

  const byEnergy = (a: MoLevel, b: MoLevel) => a.energy_eV - b.energy_eV || a.index - b.index;
  return {
    window: [lo, hi],
    axis: [axisLo, axisHi],
    scale,
    ticks,
    tickStep: step,
    width: x,
    height: bottom + BOTTOM,
    plotTop,
    plotBottom,
    columns,
    outsideBelow: all.filter((l) => l.energy_eV < lo).sort(byEnergy),
    outsideAbove: all.filter((l) => l.energy_eV > hi).sort(byEnergy),
  };
}
