// AGENTS.md rule 4: the TypeScript and Python Tier A implementations agree on shared test vectors.
// The vectors are written by services/compute/src/quantumblocks_compute/tier_a.py.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { psi, radial } from "./orbital.js";

interface VectorCase {
  n: number;
  l: number;
  m: number;
  zeff: number;
  x: number;
  y: number;
  z: number;
  psi: number;
  radial: number;
}

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "test-vectors", "tier-a-orbitals.json");
const vectors = JSON.parse(readFileSync(file, "utf8")) as { relative_tolerance: number; cases: VectorCase[] };

const close = (actual: number, expected: number) =>
  Math.abs(actual - expected) <= vectors.relative_tolerance * Math.max(Math.abs(expected), 1e-300);

describe("shared Tier A test vectors (TypeScript vs Python)", () => {
  it("covers every orbital up to n = 7, l = 3", () => {
    // s: 7, p: 6 × 3, d: 5 × 5, f: 4 × 7
    expect(new Set(vectors.cases.map((c) => `${c.n}/${c.l}/${c.m}`)).size).toBe(7 + 18 + 25 + 28);
  });

  it("reproduces ψ and R for every case", () => {
    const failures = vectors.cases.filter((c) => {
      const r = Math.hypot(c.x, c.y, c.z);
      return !close(psi(c, c.x, c.y, c.z), c.psi) || !close(radial(c.n, c.l, c.zeff, r), c.radial);
    });
    expect(failures).toEqual([]);
  });
});
