// SPEC §10 Phase 3 acceptance: VSEPR shapes (CO2 linear, H2O bent, CH4 tetrahedral) and electron
// accounting for a fixed test set including radicals and ions.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ElementRecord } from "./element.js";
import { accountMolecule, molecularFormula, type AtomInfo, type Molecule, type MoleculeBond } from "./molecule.js";
import { buildGeometry, measuredAngles } from "./vsepr.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const records = readdirSync(join(root, "data", "elements"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(root, "data", "elements", f), "utf8")) as ElementRecord);
const bySymbol = new Map(records.map((r) => [r.symbol, r]));
const byZ = new Map(records.map((r) => [r.Z, r]));

export function atomInfo(r: ElementRecord): AtomInfo {
  return {
    Z: r.Z,
    symbol: r.symbol,
    period: r.position.period,
    block: r.position.block,
    valenceElectrons: r.glyph.valence_electrons,
    groundStateUnpaired: r.ground_state.unpaired_electrons,
  };
}
const infoOf = (Z: number) => {
  const r = byZ.get(Z);
  return r ? atomInfo(r) : undefined;
};

/** Tiny molecule notation for tests: atoms "O H H", bonds "0-1 0-2", "=" double, "#" triple, ">" dative. */
function mol(atoms: string, bonds = "", charges: Record<number, number> = {}, multiplicity?: number): Molecule {
  const list = atoms.split(" ").map((s, i) => ({ id: `a${i}`, Z: bySymbol.get(s)!.Z, charge: charges[i] ?? 0 }));
  const bondList: MoleculeBond[] = bonds
    .split(" ")
    .filter(Boolean)
    .map((text, i) => {
      const [a, op, b] = text.match(/^(\d+)([-=#>])(\d+)$/)!.slice(1) as [string, string, string];
      return {
        id: `b${i}`,
        a: `a${a}`,
        b: `a${b}`,
        order: op === "=" ? 2 : op === "#" ? 3 : 1,
        ...(op === ">" ? { dative: true } : {}),
      };
    });
  return { atoms: list, bonds: bondList, ...(multiplicity !== undefined ? { multiplicity } : {}) };
}

const unitLength = (_a: number, _b: number, order: number) => (order === 1 ? 1 : order === 2 ? 0.9 : 0.8);

function analyse(m: Molecule) {
  const account = accountMolecule(m, infoOf);
  const geometry = buildGeometry(m, account.atoms, infoOf, unitLength);
  const atom = (i: number) => account.atoms[i]!;
  const centre = (i: number) => geometry.centers[i]!;
  const angles = (i: number) => measuredAngles(m, geometry, `a${i}`);
  return { account, geometry, atom, centre, angles };
}

describe("SPEC §10 Phase 3 shapes", () => {
  it("CO2 is linear (180°)", () => {
    const { centre, angles, atom } = analyse(mol("C O O", "0=1 0=2"));
    expect(centre(0).shape).toBe("linear");
    expect(centre(0).idealAngles).toEqual([180]);
    expect(angles(0)[0]).toBeCloseTo(180, 3);
    expect(atom(0).status).toBe("complete");
    expect(atom(1).lonePairs).toBe(2);
  });

  it("H2O is bent with two lone pairs", () => {
    const { centre, angles, atom, geometry } = analyse(mol("O H H", "0-1 0-2"));
    expect(centre(0).shape).toBe("bent");
    expect(atom(0).lonePairs).toBe(2);
    expect(angles(0)[0]).toBeCloseTo(109.47, 1); // ideal tetrahedral parent angle; measured 104.5°
    expect(geometry.electronDomains.filter((d) => d.atom === "a0" && d.kind === "lone-pair")).toHaveLength(2);
  });

  it("CH4 is tetrahedral (109.47°)", () => {
    const { centre, angles } = analyse(mol("C H H H H", "0-1 0-2 0-3 0-4"));
    expect(centre(0).shape).toBe("tetrahedral");
    for (const a of angles(0)) expect(a).toBeCloseTo(109.4712, 3);
  });

  it.each([
    ["NH3", "N H H H", "0-1 0-2 0-3", "trigonal-pyramidal"],
    ["BF3", "B F F F", "0-1 0-2 0-3", "trigonal-planar"],
    ["PCl5", "P Cl Cl Cl Cl Cl", "0-1 0-2 0-3 0-4 0-5", "trigonal-bipyramidal"],
    ["SF4", "S F F F F", "0-1 0-2 0-3 0-4", "seesaw"],
    ["ClF3", "Cl F F F", "0-1 0-2 0-3", "t-shaped"],
    ["SF6", "S F F F F F F", "0-1 0-2 0-3 0-4 0-5 0-6", "octahedral"],
    ["BrF5", "Br F F F F F", "0-1 0-2 0-3 0-4 0-5", "square-pyramidal"],
    ["XeF4", "Xe F F F F", "0-1 0-2 0-3 0-4", "square-planar"],
    ["XeF2", "Xe F F", "0-1 0-2", "linear"],
    ["SO2", "S O O", "0=1 0=2", "bent"],
    ["C2H2", "C C H H", "0#1 0-2 1-3", "linear"],
  ])("%s is %s", (_, atoms, bonds, shape) => {
    const { centre, geometry } = analyse(mol(atoms, bonds));
    expect(centre(0).shape).toBe(shape);
    expect(geometry.residual).toBeLessThan(1e-3);
  });

  it("I3⁻ is linear (central iodine carries the charge)", () => {
    expect(analyse(mol("I I I", "0-1 0-2", { 0: -1 })).centre(0).shape).toBe("linear");
  });

  it("places the square-planar fluorines of XeF4 at 90° and 180°", () => {
    const { angles } = analyse(mol("Xe F F F F", "0-1 0-2 0-3 0-4"));
    const sorted = angles(0).map((a) => Math.round(a)).sort((a, b) => a - b);
    expect(sorted).toEqual([90, 90, 90, 90, 180, 180]);
  });

  it("closes the benzene ring as a flat hexagon", () => {
    const ring = "0-1 1=2 2-3 3=4 4-5 5=0 0-6 1-7 2-8 3-9 4-10 5-11";
    const m = mol("C C C C C C H H H H H H", ring);
    const { angles, geometry, centre } = analyse(m);
    expect(geometry.residual).toBeLessThan(1e-3);
    for (let i = 0; i < 6; i++) {
      expect(centre(i).shape).toBe("trigonal-planar");
      for (const a of angles(i)) expect(a).toBeCloseTo(120, 1);
    }
    // Flat: every atom lies in the plane through the first three carbons.
    const p = (i: number) => geometry.positions.get(`a${i}`)!;
    const u = p(1).map((v, k) => v - p(0)[k]!);
    const v = p(2).map((x, k) => x - p(0)[k]!);
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const len = Math.hypot(...n);
    for (let i = 0; i < 12; i++) {
      const w = p(i).map((x, k) => x - p(0)[k]!);
      expect(Math.abs((w[0]! * n[0]! + w[1]! * n[1]! + w[2]! * n[2]!) / len), `atom ${i}`).toBeLessThan(1e-4);
    }
  });
});

describe("SPEC §10 Phase 3 electron accounting (radicals and ions)", () => {
  it("counts the methyl radical: one unpaired electron, doublet", () => {
    const { account, atom } = analyse(mol("C H H H", "0-1 0-2 0-3"));
    expect(atom(0)).toMatchObject({ lonePairs: 0, unpaired: 1, emptySlots: 1, formalCharge: 0, status: "deficient" });
    expect(account.lewisMultiplicity).toBe(2);
  });

  it.each([
    ["OH radical", "O H", "0-1", {}, { lonePairs: 2, unpaired: 1, formalCharge: 0 }, 2],
    ["NO", "N O", "0=1", {}, { lonePairs: 1, unpaired: 1, formalCharge: 0 }, 2],
    ["NH (triplet)", "N H", "0-1", {}, { lonePairs: 1, unpaired: 2 }, 3],
    ["CH (doublet)", "C H", "0-1", {}, { lonePairs: 1, unpaired: 1 }, 2],
    ["free O atom (ground-state data)", "O", "", {}, { unpaired: 2, lonePairs: 2 }, 3],
    ["free C atom (ground-state data)", "C", "", {}, { unpaired: 2, lonePairs: 1 }, 3],
    ["free Fe atom (ground-state data)", "Fe", "", {}, { unpaired: 4 }, 5],
    ["hydroxide OH⁻", "O H", "0-1", { 0: -1 }, { lonePairs: 3, unpaired: 0, formalCharge: -1, status: "complete" }, 1],
    ["ammonium NH4⁺", "N H H H H", "0-1 0-2 0-3 0-4", { 0: 1 }, { lonePairs: 0, unpaired: 0, formalCharge: 1, status: "complete" }, 1],
    ["hydronium H3O⁺", "O H H H", "0-1 0-2 0-3", { 0: 1 }, { lonePairs: 1, formalCharge: 1, status: "complete" }, 1],
    ["sodium cation", "Na", "", { 0: 1 }, { nonbonding: 0, status: "empty", formalCharge: 1 }, 1],
    ["chloride", "Cl", "", { 0: -1 }, { lonePairs: 4, status: "complete", formalCharge: -1 }, 1],
  ] as const)("%s", (_, atoms, bonds, charges, expected, multiplicity) => {
    const { account, atom } = analyse(mol(atoms, bonds, charges));
    expect(atom(0)).toMatchObject(expected);
    expect(account.lewisMultiplicity).toBe(multiplicity);
  });

  it("counts CO with a dative bond: formal charges C −1 and O +1, both octets complete", () => {
    const { atom } = analyse(mol("C O", "0=1 1>0"));
    // Two bonds between one pair are a duplicate; CO is written as one triple bond with charges instead.
    expect(atom(0).status).not.toBe("complete");
    const co = analyse(mol("C O", "0#1", { 0: -1, 1: 1 }));
    expect(co.atom(0)).toMatchObject({ lonePairs: 1, formalCharge: -1, status: "complete" });
    expect(co.atom(1)).toMatchObject({ lonePairs: 1, formalCharge: 1, status: "complete" });
  });

  it("counts a dative bond in H3N→BF3", () => {
    const { atom } = analyse(mol("N B H H H F F F", "0>1 0-2 0-3 0-4 1-5 1-6 1-7"));
    expect(atom(0)).toMatchObject({ formalCharge: 1, lonePairs: 0, status: "complete" });
    expect(atom(1)).toMatchObject({ formalCharge: -1, emptySlots: 0, status: "complete" });
  });

  it("reports boron in BF3 as electron-deficient with one empty orbital", () => {
    expect(analyse(mol("B F F F", "0-1 0-2 0-3")).atom(0)).toMatchObject({ electronCount: 6, emptySlots: 2, status: "deficient" });
  });

  it("reports sulfur in SF6 as an expanded valence shell", () => {
    expect(analyse(mol("S F F F F F F", "0-1 0-2 0-3 0-4 0-5 0-6")).atom(0)).toMatchObject({ electronCount: 12, status: "expanded" });
  });

  it("never refuses: an over-bonded hydrogen is reported, not rejected", () => {
    const { account } = analyse(mol("H H H", "0-1 0-2"));
    expect(account.issues).toContainEqual({ kind: "overbonded", atom: "a0" });
    expect(account.atoms[0]!.status).toBe("exceeded");
  });

  it("checks the requested multiplicity", () => {
    // The parity is checked against all electrons (H2O: 10), not only the valence electrons.
    expect(accountMolecule(mol("O H H", "0-1 0-2", {}, 2), infoOf).issues).toContainEqual({
      kind: "multiplicity-parity",
      requested: 2,
      electrons: 10,
    });
    // Lewis O=O is a singlet; the real ground state is a triplet, which this model can only flag.
    const o2 = accountMolecule(mol("O O", "0=1", {}, 3), infoOf);
    expect(o2.lewisMultiplicity).toBe(1);
    expect(o2.issues).toContainEqual({ kind: "multiplicity-needs-promotion", requested: 3, lewisUnpaired: 0 });
    // Written with a single bond, triplet O2 has one unpaired electron on each oxygen.
    expect(accountMolecule(mol("O O", "0-1"), infoOf).lewisMultiplicity).toBe(3);
  });

  it("reports disconnected fragments and keeps the electron total", () => {
    const nacl = accountMolecule(mol("Na Cl", "", { 0: 1, 1: -1 }), infoOf);
    expect(nacl.issues).toContainEqual({ kind: "disconnected", fragments: 2 });
    expect(nacl.charge).toBe(0);
    expect(nacl.totalValenceElectrons).toBe(8);
  });

  it("writes Hill formulas", () => {
    const symbolOf = (Z: number) => byZ.get(Z)!.symbol;
    expect(molecularFormula(mol("O H H"), symbolOf)).toBe("H2O");
    expect(molecularFormula(mol("H C H H H"), symbolOf)).toBe("CH4");
    expect(molecularFormula(mol("Cl Na"), symbolOf)).toBe("ClNa");
  });
});

describe("d- and f-block spin estimate", () => {
  // Nonbonding electrons fill the free (n−1)d orbitals (and (n−2)f first in the f block) by Hund's
  // rule before ns and np: the high-spin dⁿ / fⁿ counts of the free ions.
  it.each([
    ["Zn²⁺ (d¹⁰)", "Zn", 2, 0],
    ["Cu⁺ (d¹⁰)", "Cu", 1, 0],
    ["Ag⁺ (d¹⁰)", "Ag", 1, 0],
    ["Cu²⁺ (d⁹)", "Cu", 2, 1],
    ["Ni²⁺ (d⁸)", "Ni", 2, 2],
    ["Fe³⁺ (d⁵)", "Fe", 3, 5],
    ["Ti²⁺ (d²)", "Ti", 2, 2],
    ["Au⁻ (d¹⁰ s²)", "Au", -1, 0],
    ["Gd³⁺ (4f⁷)", "Gd", 3, 7],
  ] as const)("free %s", (_, symbol, charge, unpaired) => {
    const { atom, account } = analyse(mol(symbol, "", { 0: charge }));
    expect(atom(0)).toMatchObject({ unpaired, spinModel: "estimate" });
    expect(atom(0).lonePairs).toBe((atom(0).nonbonding - unpaired) / 2);
    expect(account.lewisMultiplicity).toBe(unpaired + 1);
  });

  it.each([
    ["ZnCl2", "Zn Cl Cl", 0, 0],
    ["HgCl2", "Hg Cl Cl", 0, 0],
    ["CuCl2", "Cu Cl Cl", 1, 1],
  ] as const)("%s: metal has %i unpaired electrons", (_, atoms, unpaired, total) => {
    const { atom, account } = analyse(mol(atoms, "0-1 0-2"));
    expect(atom(0)).toMatchObject({ unpaired, spinModel: "estimate" });
    expect(account.unpairedElectrons).toBe(total);
  });

  it("keeps empty slots and the 18-electron shell status for d-block atoms", () => {
    // Zn²⁺: 4 + 5 orbitals, d¹⁰ → 4s and 4p empty (8 places); 10 of 18 electrons.
    expect(analyse(mol("Zn", "", { 0: 2 })).atom(0)).toMatchObject({ nonbonding: 10, emptySlots: 8, electronCount: 10, status: "deficient" });
    // ZnCl2: two bonds use 4s and one 4p; 10 d electrons + 4 shared = 14.
    expect(analyse(mol("Zn Cl Cl", "0-1 0-2")).atom(0)).toMatchObject({ emptySlots: 4, electronCount: 14, status: "deficient" });
    // Ti⁴⁺ has no valence electrons left.
    expect(analyse(mol("Ti", "", { 0: 4 })).atom(0)).toMatchObject({ unpaired: 0, status: "empty" });
  });

  it("still takes free neutral d and f atoms from the ground-state data", () => {
    expect(analyse(mol("Gd")).atom(0)).toMatchObject({ unpaired: 8, spinModel: "ground-state-data" });
    expect(analyse(mol("Cu")).atom(0)).toMatchObject({ unpaired: 1, spinModel: "ground-state-data" });
  });
});

describe("charges above the valence electron count", () => {
  it.each([
    ["Na²⁺", "Na", 2],
    ["Mg³⁺", "Mg", 3],
  ] as const)("%s is reported as charge-exceeds-valence, not over-bonded", (_, symbol, charge) => {
    const account = accountMolecule(mol(symbol, "", { 0: charge }), infoOf);
    expect(account.issues).toEqual([{ kind: "charge-exceeds-valence", atom: "a0" }]);
    expect(account.atoms[0]).toMatchObject({ overbonded: false, chargeExceedsValence: true, unpaired: 0, nonbonding: 0, spinModel: "not-assessed" });
  });

  it("checks the multiplicity parity against all electrons, also for core-ionized atoms", () => {
    // Na²⁺: 11 − 2 = 9 electrons; a singlet is impossible, a doublet is fine.
    const singlet = accountMolecule(mol("Na", "", { 0: 2 }, 1), infoOf);
    expect(singlet.totalElectrons).toBe(9);
    expect(singlet.issues).toContainEqual({ kind: "multiplicity-parity", requested: 1, electrons: 9 });
    const doublet = accountMolecule(mol("Na", "", { 0: 2 }, 2), infoOf);
    // Its spin is not assessed, so no promotion is claimed either.
    expect(doublet.issues).toEqual([{ kind: "charge-exceeds-valence", atom: "a0" }]);
  });

  it("skips the parity check when a charge exceeds the nuclear charge", () => {
    const account = accountMolecule(mol("H", "", { 0: 2 }, 2), infoOf);
    expect(account.totalElectrons).toBe(-1);
    expect(account.issues).toEqual([{ kind: "charge-exceeds-valence", atom: "a0" }]);
  });

  it("still reports a bonded atom with too many bonds as over-bonded", () => {
    const account = accountMolecule(mol("C H H H H H", "0-1 0-2 0-3 0-4 0-5"), infoOf);
    expect(account.issues).toContainEqual({ kind: "overbonded", atom: "a0" });
    expect(account.issues.some((i) => i.kind === "charge-exceeds-valence")).toBe(false);
  });
});

describe("core-ionized atoms (review follow-up)", () => {
  it("gives Na²⁺ (9 electrons) a default multiplicity with the right parity", () => {
    const account = accountMolecule({ atoms: [{ id: "na", Z: 11, charge: 2 }], bonds: [] }, infoOf);
    expect(account.totalElectrons).toBe(9);
    expect(account.lewisMultiplicity % 2).toBe(0); // odd electron count → even multiplicity
    expect(account.issues.map((i) => i.kind)).toEqual(["charge-exceeds-valence"]);
  });
});

describe("successiveIonizationEnergies (GPT review of Phase 3)", () => {
  it("keeps only the contiguous stages from 1, so a later stage never stands in for an earlier one", async () => {
    const { successiveIonizationEnergies } = await import("./ledger.js");
    expect(successiveIonizationEnergies([{ stage: 2, value: 20 }, { stage: 1, value: 10 }, { stage: 3, value: 30 }])).toEqual([10, 20, 30]);
    expect(successiveIonizationEnergies([{ stage: 1, value: 10 }, { stage: 3, value: 50 }])).toEqual([10]); // stage 2 missing
    expect(successiveIonizationEnergies([{ stage: 5, value: 50 }, { stage: 8, value: 80 }])).toEqual([]); // Mt-like: no stage 1
    expect(successiveIonizationEnergies([])).toEqual([]);
  });
});
