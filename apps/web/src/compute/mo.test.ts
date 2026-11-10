// MO diagram data preparation: HOMO / LUMO selection, degeneracy grouping, the energy window.
import { describe, expect, it } from "vitest";
import { frontierOrbitals, groupDegenerate, prepareMoDiagram, type MoLevel } from "./mo.js";
import { HARTREE_EV, type OrbitalChannel } from "./types.js";

/** A closed-shell N₂-like spectrum (hartree): σ, σ*, σ, π×2 (degenerate), σ HOMO, π*×2 LUMO, σ*. */
const n2: OrbitalChannel = {
  spin: "alpha",
  energies_hartree: [-15.69, -15.69, -1.21, -0.58, -0.47, -0.47 + 2e-6, -0.43, -0.07, -0.07 - 3e-6, 0.4],
  occupations: [2, 2, 2, 2, 2, 2, 2, 0, 0, 0],
  labels: [],
};

describe("frontierOrbitals", () => {
  it("picks the highest occupied and lowest virtual orbital", () => {
    const { homo, lumo } = frontierOrbitals([n2]);
    expect(homo).toEqual({ spin: "alpha", index: 6, energy_hartree: -0.43 });
    expect(lumo).toEqual({ spin: "alpha", index: 8, energy_hartree: -0.07 - 3e-6 });
  });

  it("searches both spin channels of an open shell", () => {
    // O₂-like triplet: the two π* α orbitals are occupied, their β partners are empty.
    const alpha: OrbitalChannel = { spin: "alpha", energies_hartree: [-0.7, -0.35, -0.35, 0.2], occupations: [1, 1, 1, 0], labels: [] };
    const beta: OrbitalChannel = { spin: "beta", energies_hartree: [-0.65, -0.2, -0.2, 0.25], occupations: [1, 0, 0, 0], labels: [] };
    const { homo, lumo } = frontierOrbitals([alpha, beta]);
    expect(homo).toMatchObject({ spin: "alpha", index: 1 });
    expect(lumo).toMatchObject({ spin: "beta", index: 1 });
  });
});

describe("groupDegenerate", () => {
  const level = (index: number, energy_eV: number): MoLevel => ({ spin: "alpha", index, energy_eV, occupation: 2, label: undefined, homo: false, lumo: false });

  it("groups levels within the tolerance and keeps others apart", () => {
    const groups = groupDegenerate([level(0, -10), level(2, -5.00001), level(1, -5), level(3, -4.9)]);
    expect(groups.map((g) => g.levels.map((l) => l.index))).toEqual([[0], [2, 1], [3]]);
    expect(groups[1]!.energy_eV).toBeCloseTo(-5.000005, 9);
  });
});

describe("prepareMoDiagram", () => {
  it("marks HOMO and LUMO, groups degenerate π sets and reports the gap", () => {
    const d = prepareMoDiagram({ channels: [n2] });
    expect(d.openShell).toBe(false);
    const [channel] = d.channels;
    expect(channel!.groups.map((g) => g.levels.length)).toEqual([2, 1, 1, 2, 1, 2, 1]);
    const homoGroup = channel!.groups.find((g) => g.levels.some((l) => l.homo))!;
    expect(homoGroup.levels.map((l) => l.index)).toEqual([6]);
    const lumoGroup = channel!.groups.find((g) => g.levels.some((l) => l.lumo))!;
    expect(lumoGroup.levels.map((l) => l.index).sort()).toEqual([7, 8]);
    expect(d.gap_eV).toBeCloseTo((-0.07 - 3e-6 + 0.43) * HARTREE_EV, 9);
    expect(d.range[0]).toBeCloseTo(-15.69 * HARTREE_EV, 9);
    expect(d.range[1]).toBeCloseTo(0.4 * HARTREE_EV, 9);
  });

  it("prefers the service's HOMO, LUMO and gap when present", () => {
    const d = prepareMoDiagram({ channels: [n2], homo: { spin: "alpha", index: 6, energy_hartree: -0.43 }, lumo: { spin: "alpha", index: 7, energy_hartree: -0.07 }, gap_eV: 9.79 });
    expect(d.gap_eV).toBe(9.79);
    expect(d.channels[0]!.groups.flatMap((g) => g.levels).filter((l) => l.lumo).map((l) => l.index)).toEqual([7]);
  });

  it("limits the window around the frontier orbitals and counts what it hides", () => {
    const d = prepareMoDiagram({ channels: [n2] }, { below: 2, above: 1 });
    // Sorted by energy: orbital 8 lies 3 µEh below orbital 7.
    const shown = d.channels[0]!.groups.flatMap((g) => g.levels.map((l) => l.index));
    expect(shown).toEqual([4, 5, 6, 8, 7]);
    expect(d.channels[0]!.hiddenBelow).toBe(4);
    expect(d.channels[0]!.hiddenAbove).toBe(1);
  });

  it("draws alpha and beta channels side by side for open shells", () => {
    const alpha: OrbitalChannel = { spin: "alpha", energies_hartree: [-0.7, -0.35, -0.35, 0.2], occupations: [1, 1, 1, 0], labels: ["a", "b", "c", "d"] };
    const beta: OrbitalChannel = { spin: "beta", energies_hartree: [-0.65, -0.2, -0.2, 0.25], occupations: [1, 0, 0, 0], labels: [] };
    const d = prepareMoDiagram({ channels: [alpha, beta] });
    expect(d.openShell).toBe(true);
    expect(d.channels.map((c) => c.spin)).toEqual(["alpha", "beta"]);
    expect(d.channels[0]!.groups.map((g) => g.levels.length)).toEqual([1, 2, 1]);
    expect(d.channels[0]!.groups[1]!.levels.every((l) => l.occupation === 1)).toBe(true);
    expect(d.channels[0]!.groups[0]!.levels[0]!.label).toBe("a");
    expect(d.channels[1]!.groups[1]!.levels.some((l) => l.lumo)).toBe(true);
  });
});
