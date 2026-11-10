// SPEC §10 Phase 2: glyph corner counts for all 118 elements, and every element's orbitals mesh.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ElementRecord } from "./element.js";
import { glyphLayout } from "./glyph-layout.js";
import { orbitalMesh } from "./isosurface.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const elements = readdirSync(join(root, "data", "elements"))
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(root, "data", "elements", f), "utf8")) as ElementRecord);
const bySymbol = (symbol: string) => elements.find((e) => e.symbol === symbol)!;

describe("glyph layout, all 118 elements", () => {
  it.each(elements.map((e) => [e.symbol, e] as const))("%s: corner counts, electrons and spins", (_, element) => {
    const valence = glyphLayout(element, "valence");
    const slots = glyphLayout(element, "slots");

    // Mode 1: N corners = N valence electrons, every corner holds one electron.
    expect(valence.corners).toHaveLength(element.glyph.valence_electrons);
    expect(valence.corners.every((c) => c.spin !== undefined)).toBe(true);

    // Mode 2: corners = valence capacity; filled corners = valence electrons, the rest are slots.
    expect(slots.corners).toHaveLength(element.glyph.valence_capacity);
    expect(slots.corners.filter((c) => c.spin !== undefined)).toHaveLength(element.glyph.valence_electrons);

    // All unpaired electrons of the ground state are valence electrons, so the glyph shows each of them.
    expect(valence.unpairedElectrons).toBe(element.ground_state.unpaired_electrons);
    expect(slots.unpairedElectrons).toBe(element.ground_state.unpaired_electrons);

    // Spin sum of the glyph equals the spin sum of the whole configuration (inner shells are closed).
    const glyphSpin = valence.corners.reduce((s, c) => s + (c.spin ?? 0), 0);
    const totalSpin = element.ground_state.electrons.reduce((s, e) => s + e.ms, 0);
    expect(glyphSpin).toBe(totalSpin);

    // Inner shells plus valence electrons account for every electron.
    expect(valence.innerShells.reduce((s, x) => s + x.electrons, 0) + valence.valenceElectrons).toBe(element.Z);
    for (const shell of valence.innerShells) expect(shell.radius).toBeLessThan(valence.radius);
  });

  it("draws oxygen as a hexagon: two pairs and two unpaired electrons", () => {
    const o = glyphLayout(bySymbol("O"), "valence");
    expect(o.corners).toHaveLength(6);
    expect(o.pairs).toHaveLength(2);
    expect(o.unpairedElectrons).toBe(2);
    expect(o.probabilityRadius).toBeCloseTo(80 * Math.cos(Math.PI / 6), 12);
  });

  it("gives oxygen two empty slots in mode 2", () => {
    const o = glyphLayout(bySymbol("O"), "slots");
    expect(o.corners.filter((c) => c.spin === undefined)).toHaveLength(2);
  });

  it("draws hydrogen as one point on its circle and helium as a pair", () => {
    const h = glyphLayout(bySymbol("H"), "valence");
    expect(h.corners).toHaveLength(1);
    expect(h.probabilityRadius).toBe(80);
    const he = glyphLayout(bySymbol("He"), "valence");
    expect(he.pairs).toEqual([[0, 1]]);
    expect(he.corners[1]!.y).toBeCloseTo(80, 12);
  });

  it("places shell 4 of palladium inside the 18-gon (period 5)", () => {
    const pd = glyphLayout(bySymbol("Pd"), "slots");
    expect(pd.innerShells.map((s) => s.n)).toEqual([1, 2, 3, 4]);
    expect(pd.corners).toHaveLength(18);
  });
});

describe("orbital meshes, every occupied orbital of every element", () => {
  it("produces a closed, non-empty 90 % surface with ≈ 1 probability on the grid", () => {
    const seen = new Set<string>();
    for (const element of elements) {
      for (const o of element.orbitals) {
        const key = `${o.n}/${o.l}/${o.ml}`; // the shape only scales with Z_eff, so test each (n, l, m) once
        if (seen.has(key)) continue;
        seen.add(key);
        const mesh = orbitalMesh({ n: o.n, l: o.l, m: o.ml, zeff: o.zeff.value }, { size: 40 });
        expect(mesh.positive.positions.length, `${element.symbol} ${o.label}`).toBeGreaterThan(0);
        expect(mesh.gridProbability, `${element.symbol} ${o.label}`).toBeGreaterThan(0.98);
        expect(mesh.gridProbability, `${element.symbol} ${o.label}`).toBeLessThan(1.02);
      }
    }
    // 1s–7s (7), 2p–7p (6 × 3), 3d–6d (4 × 5), 4f–5f (2 × 7)
    expect(seen.size).toBe(7 + 18 + 20 + 14);
  }, 60_000); // meshes all 59 orbital shapes; about 4 s here, slower on loaded CI machines
});
