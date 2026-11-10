// VSEPR coordinates with real Pyykkö covalent radii (ADR 0006): rings and fused rings close without
// overlapping atoms, disconnected fragments do not overlap, the octahedral template keeps lone
// pairs trans, and the geometry reports its own quality.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ElementRecord } from "./element.js";
import { accountMolecule, validBonds, type AtomInfo, type BondOrder, type Molecule, type MoleculeBond } from "./molecule.js";
import { angleBetween, buildGeometry, measuredAngles, type BondLength, type MoleculeGeometry, type Vec3 } from "./vsepr.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const records = readdirSync(join(root, "data", "elements"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(root, "data", "elements", f), "utf8")) as ElementRecord);
const bySymbol = new Map(records.map((r) => [r.symbol, r]));
const byZ = new Map(records.map((r) => [r.Z, r]));

const infoOf = (Z: number): AtomInfo | undefined => {
  const r = byZ.get(Z);
  return r
    ? {
        Z,
        symbol: r.symbol,
        period: r.position.period,
        block: r.position.block,
        valenceElectrons: r.glyph.valence_electrons,
        groundStateUnpaired: r.ground_state.unpaired_electrons,
      }
    : undefined;
};

/** Pyykkö radii for the bond order, single radius where the order-specific one is missing, 1.2 Å without data (as the app). */
const bondLength: BondLength = (a, b, order) => {
  const radius = (Z: number) => {
    const r = byZ.get(Z)?.covalent_radius_pm;
    const value = order === 3 ? (r?.triple ?? r?.single) : order === 2 ? (r?.double ?? r?.single) : r?.single;
    return value !== undefined ? value / 100 : 1.2;
  };
  return radius(a) + radius(b);
};

const TETRAHEDRAL = (Math.acos(-1 / 3) * 180) / Math.PI;

/**
 * Builds a molecule from heavy atoms and bonds ("0-1", "0=1", "0:1" aromatic), fills carbon valences
 * with hydrogens (appended after the heavy atoms) and turns aromatic bonds into one Kekulé structure.
 */
function molecule(heavy: string, bonds: string, charges: Record<number, number> = {}): Molecule {
  const symbols = heavy.split(" ");
  const parsed = bonds
    .split(" ")
    .filter(Boolean)
    .map((text) => {
      const [a, op, b] = text.match(/^(\d+)([-=:])(\d+)$/)!.slice(1) as [string, string, string];
      return { a: Number(a), b: Number(b), op };
    });
  // Kekulé structure: every aromatic atom gets exactly one double bond (backtracking matching).
  const aromatic = parsed.filter((p) => p.op === ":");
  const aromaticAtoms = [...new Set(aromatic.flatMap((p) => [p.a, p.b]))].sort((p, q) => p - q);
  const double = new Set<number>();
  const matched = new Set<number>();
  const solve = (k: number): boolean => {
    const atom = aromaticAtoms[k];
    if (atom === undefined) return true;
    if (matched.has(atom)) return solve(k + 1);
    for (let i = 0; i < aromatic.length; i++) {
      const p = aromatic[i]!;
      const partner = p.a === atom ? p.b : p.b === atom ? p.a : undefined;
      if (partner === undefined || matched.has(partner)) continue;
      matched.add(atom).add(partner);
      double.add(i);
      if (solve(k + 1)) return true;
      matched.delete(atom);
      matched.delete(partner);
      double.delete(i);
    }
    return false;
  };
  if (!solve(0)) throw new Error("no Kekulé structure");
  const orders = parsed.map((p) => (p.op === "=" || (p.op === ":" && double.has(aromatic.indexOf(p))) ? 2 : 1) as BondOrder);

  const atoms = symbols.map((s, i) => ({ id: `a${i}`, Z: bySymbol.get(s)!.Z, charge: charges[i] ?? 0 }));
  const bondList: MoleculeBond[] = parsed.map((p, i) => ({ id: `b${i}`, a: `a${p.a}`, b: `a${p.b}`, order: orders[i]! }));
  const used = symbols.map(() => 0);
  parsed.forEach((p, i) => {
    used[p.a] = used[p.a]! + orders[i]!;
    used[p.b] = used[p.b]! + orders[i]!;
  });
  symbols.forEach((s, i) => {
    if (s !== "C") return;
    for (let h = used[i]!; h < 4; h++) {
      const id = `a${atoms.length}`;
      atoms.push({ id, Z: 1, charge: 0 });
      bondList.push({ id: `b${bondList.length}`, a: `a${i}`, b: id, order: 1 });
    }
  });
  return { atoms, bonds: bondList };
}

/**
 * The same molecule with atoms and bonds in a different (deterministic) order. Ids are kept, so atoms
 * are still addressed as `a<i>`; only the order the builder sees changes, as when a user adds atoms in
 * any order.
 */
function shuffled(m: Molecule, seed: number): Molecule {
  let h = Math.imul(seed, 2654435761) >>> 0;
  const next = (n: number) => {
    h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
    return h % n;
  };
  const permute = <T,>(list: readonly T[]): T[] => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = next(i + 1);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  return { ...m, atoms: permute(m.atoms), bonds: permute(m.bonds) };
}
/** Input orders tried for every molecule: as written, then three shuffles. */
const ORDERS = [0, 1, 2, 3] as const;
const inOrder = (m: Molecule, order: number) => (order === 0 ? m : shuffled(m, order));

const ring = (n: number, op = "-", offset = 0) =>
  Array.from({ length: n }, (_, k) => `${offset + k}${op}${offset + ((k + 1) % n)}`).join(" ");
const carbons = (n: number) => Array.from({ length: n }, () => "C").join(" ");

function build(m: Molecule) {
  const account = accountMolecule(m, infoOf);
  const started = performance.now();
  const geometry = buildGeometry(m, account.atoms, infoOf, bondLength);
  return { geometry, milliseconds: performance.now() - started };
}

const p = (g: MoleculeGeometry, i: number): Vec3 => g.positions.get(`a${i}`)!;
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Smallest distance between atoms that are neither 1–2 nor 1–3 through the bond graph (independent of the implementation). */
function closestNonBonded(m: Molecule, g: MoleculeGeometry): { distance: number; meanBond: number } {
  const bonds = validBonds(m);
  const adjacency = new Map(m.atoms.map((a) => [a.id, new Set<string>()]));
  for (const b of bonds) {
    adjacency.get(b.a)!.add(b.b);
    adjacency.get(b.b)!.add(b.a);
  }
  const near = (a: string, b: string) => adjacency.get(a)!.has(b) || [...adjacency.get(a)!].some((c) => adjacency.get(c)!.has(b));
  let closest = Infinity;
  for (let i = 0; i < m.atoms.length; i++) {
    for (let j = i + 1; j < m.atoms.length; j++) {
      const a = m.atoms[i]!.id;
      const b = m.atoms[j]!.id;
      if (!near(a, b)) closest = Math.min(closest, distance(g.positions.get(a)!, g.positions.get(b)!));
    }
  }
  const meanBond = bonds.reduce((s, b) => s + distance(g.positions.get(b.a)!, g.positions.get(b.b)!), 0) / bonds.length;
  return { distance: closest, meanBond };
}

/** Bond angles at the given atoms between their carbon neighbours. */
function carbonAngles(m: Molecule, g: MoleculeGeometry, atoms: readonly number[]): number[] {
  const isCarbon = (id: string) => m.atoms.find((a) => a.id === id)!.Z === 6;
  return atoms.flatMap((i) => {
    const centre = `a${i}`;
    const nbs = validBonds(m)
      .filter((b) => b.a === centre || b.b === centre)
      .map((b) => (b.a === centre ? b.b : b.a))
      .filter(isCarbon)
      .map((id) => g.positions.get(id)!);
    const here = g.positions.get(centre)!;
    const out: number[] = [];
    for (let x = 0; x < nbs.length; x++) {
      for (let y = x + 1; y < nbs.length; y++) {
        out.push(angleBetween([nbs[x]![0] - here[0], nbs[x]![1] - here[1], nbs[x]![2] - here[2]], [nbs[y]![0] - here[0], nbs[y]![1] - here[1], nbs[y]![2] - here[2]]));
      }
    }
    return out;
  });
}

/** Largest distance of any atom from the best plane through all atoms (smallest principal axis). */
function nonPlanarity(g: MoleculeGeometry): number {
  const pts = [...g.positions.values()];
  const c = [0, 1, 2].map((k) => pts.reduce((s, v) => s + v[k]!, 0) / pts.length);
  // Normal of the best plane: power iteration on the inverse is overkill; scan the cross products of spread vectors.
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const u = pts[i]!.map((v, k) => v - c[k]!);
      const v = pts[j]!.map((x, k) => x - c[k]!);
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const len = Math.hypot(...n);
      if (len < 1) continue;
      const worst = Math.max(...pts.map((q) => Math.abs(q.reduce((s, x, k) => s + (x - c[k]!) * n[k]!, 0)) / len));
      best = Math.min(best, worst);
    }
  }
  return best;
}

function expectClean(m: Molecule, g: MoleculeGeometry) {
  expect(g.quality.closeContacts).toEqual([]);
  const { distance: closest, meanBond } = closestNonBonded(m, g);
  expect(closest).toBeGreaterThan(0.6 * meanBond);
  expect(closest).toBeGreaterThan(1.5); // Å: hydrogens included, no overlapping atoms
}

const aromaticCases: [string, Molecule, number[]][] = [
  ["biphenyl", molecule(carbons(12), `${ring(6, ":")} ${ring(6, ":", 6)} 0-6`), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]],
  ["stilbene", molecule(carbons(14), `${ring(6, ":")} 0-6 6=7 7-8 ${ring(6, ":", 8)}`), [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13]],
  // IUPAC numbering C1…C8, then C4a (8) and C8a (9).
  ["naphthalene (natural numbering)", molecule(carbons(10), "0:1 1:2 2:3 3:8 8:4 4:5 5:6 6:7 7:9 9:0 8:9"), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
  ["naphthalene (perimeter numbering)", molecule(carbons(10), `${ring(10, ":")} 4:9`), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
  // IUPAC numbering C1…C10, then C4a (10), C8a (11), C9a (12), C10a (13).
  [
    "anthracene",
    molecule(carbons(14), "0:1 1:2 2:3 3:10 10:9 9:13 13:4 4:5 5:6 6:7 7:11 11:8 8:12 12:0 10:12 11:13"),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
  ],
];

describe("aromatic and conjugated rings close flat without overlaps", () => {
  it.each(aromaticCases.flatMap(([name, m, ringAtoms]) => ORDERS.map((order) => [name, order, m, ringAtoms] as const)))(
    "%s (input order %i)",
    (_, order, m, ringAtoms) => {
      const input = inOrder(m, order);
      const { geometry } = build(input);
      expectClean(input, geometry);
      for (const a of carbonAngles(input, geometry, ringAtoms)) expect(Math.abs(a - 120)).toBeLessThan(3);
      expect(nonPlanarity(geometry)).toBeLessThan(0.01);
      expect(geometry.quality.maxAngleDeviation).toBeLessThan(3);
      expect(geometry.quality.converged).toBe(true);
    },
  );
});

const saturatedCases: [string, Molecule][] = [
  ["cyclohexane", molecule(carbons(6), ring(6))],
  ["cyclooctane", molecule(carbons(8), ring(8))],
  ["cyclononane", molecule(carbons(9), ring(9))],
  ["cyclodecane", molecule(carbons(10), ring(10))],
  // trans-Decalin, C1…C8 then C4a (8) and C8a (9).
  ["trans-decalin", molecule(carbons(10), "0-1 1-2 2-3 3-8 8-4 4-5 5-6 6-7 7-9 9-0 8-9")],
  // Adamantane: four chairs fused at every bond (needs the right handedness at each bridgehead).
  ["adamantane", molecule(carbons(10), "0-1 1-2 2-3 3-4 4-5 5-0 6-7 7-0 6-8 8-2 6-9 9-4")],
];

describe("saturated rings close with tetrahedral angles", () => {
  it.each(saturatedCases.flatMap(([name, m]) => ORDERS.map((order) => [name, order, m] as const)))("%s (input order %i)", (_, order, m) => {
    const input = inOrder(m, order);
    const { geometry } = build(input);
    expectClean(input, geometry);
    const ringAtoms = input.atoms.filter((a) => a.Z === 6).map((a) => Number(a.id.slice(1)));
    for (const a of carbonAngles(input, geometry, ringAtoms)) expect(Math.abs(a - TETRAHEDRAL)).toBeLessThan(3);
    expect(geometry.quality.maxAngleDeviation).toBeLessThan(3);
    expect(geometry.quality.converged).toBe(true);
  });

  it.each(ORDERS)("cyclohexane is a chair: ring torsions alternate in sign at about ±55° (input order %i)", (order) => {
    const m = inOrder(molecule(carbons(6), ring(6)), order);
    const { geometry } = build(m);
    const torsion = (a: number, b: number, c: number, d: number) => {
      const [A, B, C, D] = [a, b, c, d].map((i) => p(geometry, i));
      const b1 = [B![0] - A![0], B![1] - A![1], B![2] - A![2]] as const;
      const b2 = [C![0] - B![0], C![1] - B![1], C![2] - B![2]] as const;
      const b3 = [D![0] - C![0], D![1] - C![1], D![2] - C![2]] as const;
      const cr = (u: readonly number[], v: readonly number[]) => [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const n1 = cr(b1, b2);
      const n2 = cr(b2, b3);
      const dt = (u: readonly number[], v: readonly number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
      return (Math.atan2(Math.hypot(...b2) * dt(b1, n2), dt(n1, n2)) * 180) / Math.PI;
    };
    const torsions = [0, 1, 2, 3, 4, 5].map((k) => torsion(k, (k + 1) % 6, (k + 2) % 6, (k + 3) % 6));
    for (let k = 0; k < 6; k++) {
      expect(Math.abs(torsions[k]!)).toBeGreaterThan(45);
      expect(Math.abs(torsions[k]!)).toBeLessThan(65);
      expect(Math.sign(torsions[k]!)).toBe(-Math.sign(torsions[(k + 1) % 6]!));
    }
  });
});

describe("disconnected fragments", () => {
  it.each(ORDERS)("lays two 1-fluorohexanes side by side without overlap (input order %i)", (order) => {
    const chain = "0-1 1-2 2-3 3-4 4-5 5-6";
    const shifted = chain.replace(/\d+/g, (d) => String(Number(d) + 7));
    const written = molecule("F C C C C C C F C C C C C C", `${chain} ${shifted}`);
    const m = inOrder(written, order);
    const { geometry } = build(m);
    expectClean(m, geometry);
    // Heavy atoms a0–a6 and their hydrogens form the first molecule.
    const fragment = (id: string) => {
      const heavy = written.atoms.find((a) => a.id === id)!.Z === 1 ? written.bonds.find((b) => b.b === id)!.a : id;
      return Number(heavy.slice(1)) < 7 ? 0 : 1;
    };
    let closest = Infinity;
    for (const a of m.atoms) {
      for (const b of m.atoms) {
        if (fragment(a.id) === 0 && fragment(b.id) === 1) closest = Math.min(closest, distance(geometry.positions.get(a.id)!, geometry.positions.get(b.id)!));
      }
    }
    expect(closest).toBeGreaterThan(1.5);
    // Lone pairs of each fluorine stay clear of the other molecule as well.
    for (const d of geometry.electronDomains) {
      for (const b of m.atoms) {
        if (fragment(b.id) !== fragment(d.atom)) expect(distance(d.position, geometry.positions.get(b.id)!)).toBeGreaterThan(1);
      }
    }
  });
});

describe("octahedral template keeps lone pairs trans", () => {
  const charged = (atoms: string, bonds: string, charge: number) => {
    const m = molecule(atoms, bonds, { 0: charge });
    const account = accountMolecule(m, infoOf);
    const geometry = buildGeometry(m, account.atoms, infoOf, bondLength);
    return { m, geometry };
  };

  it("AX2E4 ([XeF2]2−) is linear at 180°", () => {
    const { m, geometry } = charged("Xe F F", "0-1 0-2", -2);
    expect(geometry.centers[0]!.domains).toEqual({ neighbours: 2, lonePairs: 4, radicals: 0 });
    expect(geometry.centers[0]!.shape).toBe("linear");
    expect(geometry.centers[0]!.idealAngles).toEqual([180]);
    expect(measuredAngles(m, geometry, "a0")[0]).toBeCloseTo(180, 3);
    expect(geometry.quality.maxAngleDeviation).toBeLessThan(1e-3);
  });

  it.each([
    ["AX3E3 ([XeF3]−) T-shaped", "Xe F F F", "0-1 0-2 0-3", -1, "t-shaped", [90, 180], [90, 90, 180]],
    ["AX4E2 (XeF4) square planar", "Xe F F F F", "0-1 0-2 0-3 0-4", 0, "square-planar", [90, 180], [90, 90, 90, 90, 180, 180]],
    ["AX5E (BrF5) square pyramidal", "Br F F F F F", "0-1 0-2 0-3 0-4 0-5", 0, "square-pyramidal", [90, 180], [90, 90, 90, 90, 90, 90, 90, 90, 180, 180]],
  ] as const)("%s", (_, atoms, bonds, charge, shape, ideal, measured) => {
    const { m, geometry } = charged(atoms, bonds, charge);
    expect(geometry.centers[0]!.shape).toBe(shape);
    expect(geometry.centers[0]!.idealAngles).toEqual(ideal);
    expect(measuredAngles(m, geometry, "a0").map((a) => Math.round(a)).sort((x, y) => x - y)).toEqual(measured);
  });
});

describe("geometry quality report", () => {
  it("flags overlapping atoms and strained angles instead of hiding them", () => {
    // Cyclopropane cannot reach tetrahedral angles: the deviation is reported.
    const m = molecule(carbons(3), ring(3));
    const { geometry } = build(m);
    expect(geometry.quality.maxAngleDeviation).toBeGreaterThan(20);
    expect(geometry.quality.closeContacts).toEqual([]);
  });
});

describe("performance (SPEC: the UI never blocks)", () => {
  it.each([
    ["cyclo-C20H40", molecule(carbons(20), ring(20))],
    ["naphthalene", molecule(carbons(10), `${ring(10, ":")} 4:9`)],
  ])("builds %s in well under 150 ms", (_, m) => {
    build(m); // warm-up (JIT)
    const { geometry, milliseconds } = build(m);
    expectClean(m, geometry);
    expect(milliseconds).toBeLessThan(150);
  });
});
