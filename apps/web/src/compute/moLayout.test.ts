// MO diagram layout: levels sit exactly at their energies, labels move instead of levels, and the
// default window around the frontier orbitals summarizes the deep levels outside it.
import { describe, expect, it } from "vitest";
import { prepareMoDiagram } from "./mo.js";
import { LABEL_SEPARATION, layoutMoDiagram, spreadLabels, WINDOW_ABOVE_LUMO_EV, WINDOW_BELOW_HOMO_EV } from "./moLayout.js";
import { HARTREE_EV, type OrbitalChannel } from "./types.js";

/** Water at B3LYP/def2-SVP (hartree, rounded): 1a1 core, 2a1, 1b2, 3a1, 1b1 HOMO, virtuals. */
const water: OrbitalChannel = {
  spin: "alpha",
  energies_hartree: [-19.13, -1.0, -0.52, -0.37, -0.29, 0.02, 0.1, 0.65, 0.7, 1.2, 1.4, 25.0],
  occupations: [2, 2, 2, 2, 2, 0, 0, 0, 0, 0, 0, 0],
  labels: [],
};

describe("layoutMoDiagram", () => {
  const diagram = prepareMoDiagram({ channels: [water] });
  const layout = layoutMoDiagram(diagram);
  const levels = layout.columns.flatMap((c) => c.levels);
  const homoEv = -0.29 * HARTREE_EV;
  const lumoEv = 0.02 * HARTREE_EV;

  it("draws every level at exactly scale(energy)", () => {
    expect(levels.length).toBeGreaterThan(0);
    for (const { level, y } of levels) expect(y).toBe(layout.scale(level.energy_eV));
    // The scale is linear and decreasing (higher energy is higher on the page).
    expect(layout.scale(-10) - layout.scale(-5)).toBeCloseTo(layout.scale(-5) - layout.scale(0), 9);
    expect(layout.scale(-10)).toBeGreaterThan(layout.scale(-5));
  });

  it("draws a negative HOMO below the 0 eV tick", () => {
    expect(layout.ticks).toContain(0);
    const homo = levels.find((l) => l.level.homo)!;
    expect(homo.level.energy_eV).toBeLessThan(0);
    expect(homo.y).toBeGreaterThan(layout.scale(0));
  });

  it("shows HOMO − 15 eV to LUMO + 10 eV and lists the levels outside", () => {
    expect(layout.window[0]).toBeCloseTo(homoEv - WINDOW_BELOW_HOMO_EV, 9);
    expect(layout.window[1]).toBeCloseTo(lumoEv + WINDOW_ABOVE_LUMO_EV, 9);
    // 1a1 (−520 eV) and 2a1 (−27 eV) are below the window; 0.65 Eh and above lie above it.
    expect(layout.outsideBelow.map((l) => l.index)).toEqual([0, 1]);
    expect(layout.outsideAbove.map((l) => l.index)).toEqual([7, 8, 9, 10, 11]);
    expect(levels.map((l) => l.level.index).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6]);
  });

  it("clamps the window to the computed levels and shows everything on request", () => {
    const shallow = prepareMoDiagram({ channels: [{ ...water, energies_hartree: [-0.5, -0.4, -0.35, -0.3, -0.29, 0.02, 0.05, 0.08, 0.1, 0.12, 0.14, 0.15], labels: [] }] });
    const l = layoutMoDiagram(shallow);
    expect(l.window[0]).toBeCloseTo(-0.5 * HARTREE_EV, 9);
    expect(l.window[1]).toBeCloseTo(0.15 * HARTREE_EV, 9);
    expect(l.outsideBelow).toEqual([]);
    const all = layoutMoDiagram(diagram, { showAll: true });
    expect(all.outsideBelow).toEqual([]);
    expect(all.outsideAbove).toEqual([]);
    expect(all.columns[0]!.levels).toHaveLength(water.energies_hartree.length);
    for (const { level, y } of all.columns[0]!.levels) expect(y).toBe(all.scale(level.energy_eV));
  });

  it("puts degenerate levels side by side at the same height and moves only colliding labels", () => {
    // HOMO and a degenerate π pair 0.05 eV apart: lines stay at their energies, labels separate.
    const pi: OrbitalChannel = {
      spin: "alpha",
      energies_hartree: [-0.6, -0.5, -0.5, -0.4985, 0.1, 0.1],
      occupations: [2, 2, 2, 2, 0, 0],
      labels: [],
    };
    const l = layoutMoDiagram(prepareMoDiagram({ channels: [pi] }));
    const placed = l.columns[0]!.levels;
    const pair = placed.filter((p) => p.level.index === 1 || p.level.index === 2);
    expect(pair[0]!.y).toBeCloseTo(pair[1]!.y, 9);
    expect(pair[0]!.x).not.toBe(pair[1]!.x);
    for (const { level, y } of placed) expect(y).toBe(l.scale(level.energy_eV));
    const labels = [...l.columns[0]!.labels].sort((a, b) => a.y - b.y);
    for (let i = 1; i < labels.length; i++) expect(labels[i]!.y - labels[i - 1]!.y).toBeGreaterThanOrEqual(LABEL_SEPARATION - 1e-9);
    expect(labels.some((x) => x.leader)).toBe(true);
    const lumo = l.columns[0]!.labels.find((x) => x.frontier === "LUMO")!;
    expect(lumo.count).toBe(2);
  });
});

describe("spreadLabels", () => {
  it("keeps labels that do not collide and separates those that do, inside the bounds", () => {
    expect(spreadLabels([10, 50, 90], 12, 0, 100)).toEqual([10, 50, 90]);
    const ys = spreadLabels([95, 96, 97], 12, 0, 100);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
    expect(ys[1]! - ys[0]!).toBeGreaterThanOrEqual(12);
    expect(ys[2]! - ys[1]!).toBeGreaterThanOrEqual(12);
  });
});
