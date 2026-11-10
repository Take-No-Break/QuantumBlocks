import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { moleculeFromTemplate, proposeBonds, TEMPLATES } from "./builder-tools.js";
import type { ElementRecord, ThermochemistryData } from "./element.js";
import { energyLedger, EV_TO_KJ_PER_MOL, type LedgerTables } from "./ledger.js";
import { accountMolecule, type AtomInfo, type Molecule } from "./molecule.js";
import { buildGeometry } from "./vsepr.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const records = readdirSync(join(root, "data", "elements"))
  .filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(join(root, "data", "elements", f), "utf8")) as ElementRecord);
const byZ = new Map(records.map((r) => [r.Z, r]));
const zOf = (s: string) => records.find((r) => r.symbol === s)?.Z;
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
const template = (id: string) => moleculeFromTemplate(TEMPLATES.find((t) => t.id === id)!, zOf)!;
const unbonded = (m: Molecule): Molecule => ({ ...m, bonds: [] });
const bondSummary = (m: Molecule, bonds: { a: string; b: string; order: number }[]) => {
  const sym = (id: string) => byZ.get(m.atoms.find((a) => a.id === id)!.Z)!.symbol;
  return bonds.map((b) => [sym(b.a), sym(b.b)].sort().join(["", "-", "=", "#"][b.order]!)).sort();
};

describe("templates", () => {
  it.each(TEMPLATES.map((t) => [t.id]))("%s builds, accounts and relaxes", (id) => {
    const m = template(id);
    const account = accountMolecule(m, infoOf);
    expect(account.issues.filter((i) => i.kind !== "disconnected")).toEqual([]);
    const geometry = buildGeometry(m, account.atoms, infoOf, () => 1);
    expect(geometry.residual).toBeLessThan(1e-2);
    expect(geometry.positions.size).toBe(m.atoms.length);
  });

  it("gives every atom a complete shell except the documented cases", () => {
    const exceptions: Record<string, string[]> = {
      BF3: ["B"],
      SF6: ["S"],
      XeF4: ["Xe"],
      CH3: ["C"],
      NO: ["N"],
      NaCl: ["Na"],
    };
    for (const t of TEMPLATES) {
      const m = template(t.id);
      const notComplete = accountMolecule(m, infoOf)
        .atoms.filter((a) => a.status !== "complete")
        .map((a) => a.symbol);
      expect(notComplete, t.id).toEqual(exceptions[t.id] ?? []);
    }
  });
});

describe("proposeBonds (heuristic)", () => {
  /** Unbonded molecule from element symbols, in the given order. */
  const atoms = (symbols: string): Molecule => ({
    atoms: symbols.split(" ").map((s, i) => ({ id: `x${i}`, Z: zOf(s)!, charge: 0 })),
    bonds: [],
  });
  const propose = (m: Molecule) => ({ ...m, bonds: proposeBonds(m, infoOf) });
  /** Bonds around the atom with the given id, as sorted "<bond><neighbour symbol>" strings. */
  const around = (m: Molecule, id: string) =>
    m.bonds
      .filter((b) => b.a === id || b.b === id)
      .map((b) => ["", "-", "=", "#"][b.order]! + byZ.get(m.atoms.find((a) => a.id === (b.a === id ? b.b : b.a))!.Z)!.symbol)
      .sort();
  /** Every carbon (and other heavy atom), described by its bonds: an order-independent fingerprint. */
  const fingerprint = (m: Molecule) =>
    m.atoms
      .filter((a) => byZ.get(a.Z)!.symbol !== "H")
      .map((a) => `${byZ.get(a.Z)!.symbol}(${around(m, a.id).join(",")})`)
      .sort();

  it.each([
    ["H2O", ["H-O", "H-O"]],
    ["CO2", ["C=O", "C=O"]],
    ["CH4", ["C-H", "C-H", "C-H", "C-H"]],
    ["NH3", ["H-N", "H-N", "H-N"]],
    ["N2", ["N#N"]],
    ["HCN", ["C#N", "C-H"]],
    ["CH2O", ["C-H", "C-H", "C=O"]],
    ["C2H4", ["C-H", "C-H", "C-H", "C-H", "C=C"]],
    ["C2H2", ["C#C", "C-H", "C-H"]],
    ["NaCl", []],
  ])("proposes the usual Lewis bonds for the %s template atoms", (id, expected) => {
    const m = unbonded(template(id));
    expect(bondSummary(m, proposeBonds(m, infoOf))).toEqual([...expected].sort());
  });

  it.each([
    ["H2O", "O H H", ["O(-H,-H)"]],
    ["CO2", "C O O", ["C(=O,=O)", "O(=C)", "O(=C)"]],
    ["CH4", "C H H H H", ["C(-H,-H,-H,-H)"]],
    ["NH3", "N H H H", ["N(-H,-H,-H)"]],
    ["N2", "N N", ["N(#N)", "N(#N)"]],
    ["HCN", "H C N", ["C(#N,-H)", "N(#C)"]],
    ["CH2O", "C H H O", ["C(-H,-H,=O)", "O(=C)"]],
    ["C2H4", "C C H H H H", ["C(-H,-H,=C)", "C(-H,-H,=C)"]],
    ["C2H2", "C C H H", ["C(#C,-H)", "C(#C,-H)"]],
    ["methanol", "C O H H H H", ["C(-H,-H,-H,-O)", "O(-C,-H)"]],
    ["ethanol", "C C O H H H H H H", ["C(-C,-H,-H,-H)", "C(-C,-H,-H,-O)", "O(-C,-H)"]],
    ["acetic acid", "C C O O H H H H", ["C(-C,-H,-H,-H)", "C(-C,-O,=O)", "O(-C,-H)", "O(=C)"]],
    ["acetaldehyde", "C C O H H H H", ["C(-C,-H,-H,-H)", "C(-C,-H,=O)", "O(=C)"]],
    ["acetone", "C C C O H H H H H H", ["C(-C,-C,=O)", "C(-C,-H,-H,-H)", "C(-C,-H,-H,-H)", "O(=C)"]],
    ["propene", "C C C H H H H H H", ["C(-C,-H,-H,-H)", "C(-C,-H,=C)", "C(-H,-H,=C)"]],
    ["formic acid", "C O O H H", ["C(-H,-O,=O)", "O(-C,-H)", "O(=C)"]],
    ["acetonitrile", "C C N H H H", ["C(#N,-C)", "C(-C,-H,-H,-H)", "N(#C)"]],
    ["urea", "C O N N H H H H", ["C(-N,-N,=O)", "N(-C,-H,-H)", "N(-C,-H,-H)", "O(=C)"]],
    ["glycine", "C C N O O H H H H H", ["C(-C,-H,-H,-N)", "C(-C,-O,=O)", "N(-C,-H,-H)", "O(-C,-H)", "O(=C)"]],
    ["chloromethane", "C Cl H H H", ["C(-Cl,-H,-H,-H)", "Cl(-C)"]],
    ["hydrogen peroxide", "O O H H", ["O(-H,-O)", "O(-H,-O)"]],
  ])("proposes the usual Lewis structure of %s with no radical left", (_, symbols, expected) => {
    const m = propose(atoms(symbols));
    expect(fingerprint(m)).toEqual([...expected].sort());
    const account = accountMolecule(m, infoOf);
    expect(account.unpairedElectrons).toBe(0);
    expect(account.issues).toEqual([]);
  });

  it("does not depend on the input order of the atoms", () => {
    const shuffled = propose(atoms("H O H C H O H C"));
    expect(fingerprint(shuffled)).toEqual(fingerprint(propose(atoms("C C O O H H H H"))));
  });

  it("does not close rings (benzene comes from its template)", () => {
    const m = unbonded(template("C6H6"));
    const bonds = proposeBonds(m, infoOf);
    expect(bonds.length).toBeLessThan(12);
    expect(bonds.length).toBe(11); // a tree: 5 C–C bonds and 6 C–H bonds
  });

  it("leaves d and f block atoms and closed-shell ions unbonded", () => {
    expect(proposeBonds(atoms("Fe Cl Cl"), infoOf).map((b) => [b.a, b.b])).toEqual([["x1", "x2"]]);
    expect(proposeBonds(atoms("Gd"), infoOf)).toEqual([]);
    expect(proposeBonds(unbonded(template("NaCl")), infoOf)).toEqual([]);
  });

  it("pairs surplus hydrogens and keeps an unavoidable radical", () => {
    expect(fingerprint(propose(atoms("C H H H H H H")))).toEqual(["C(-H,-H,-H,-H)"]);
    expect(propose(atoms("C H H H H H H")).bonds).toHaveLength(5); // CH4 + H2
    expect(accountMolecule(propose(atoms("C H H H")), infoOf).unpairedElectrons).toBe(1); // CH3•
  });
});

describe("energy ledger", () => {
  const tables: LedgerTables = {
    ionizationEnergies: (Z) => byZ.get(Z)?.energies.ionization_eV.map((e) => e.value),
    electronAffinity: (Z) => (Z === 17 ? 3.6 : undefined),
    bondEnergy: (a, b, order) =>
      a === "H" && b === "O" && order === 1 ? { value_kJ: 460, derived_from: "H2O", derivation: "D0(H2O)/2" } : undefined,
  };

  it("sums bond entries and closes", () => {
    const ledger = energyLedger(template("H2O"), infoOf, tables);
    expect(ledger.entries).toHaveLength(2);
    expect(ledger.total_kJ).toBeCloseTo(-920, 9);
    expect(ledger.complete).toBe(true);
    expect(ledger.closureError_kJ).toBeLessThan(1e-9);
  });

  it("ionizes the cation and attaches the electron to the anion of an ion pair", () => {
    const ledger = energyLedger(template("NaCl"), infoOf, tables);
    const na = byZ.get(11)!.energies.ionization_eV.find((e) => e.stage === 1)!.value;
    expect(ledger.entries.map((e) => e.kind)).toEqual(["ionization", "attachment"]);
    expect(ledger.entries[0]!.value_kJ).toBeCloseTo(na * EV_TO_KJ_PER_MOL, 9);
    expect(ledger.entries[1]!.value_kJ).toBeCloseTo(-3.6 * EV_TO_KJ_PER_MOL, 9);
    expect(ledger.total_kJ).toBeGreaterThan(0); // separated gas-phase ions cost energy
  });

  it("gives no ionization entry for formal charges that cancel in a fragment (C⁻≡O⁺)", () => {
    const ledger = energyLedger(template("CO"), infoOf, tables);
    expect(ledger.entries.map((e) => e.kind)).toEqual(["bond"]);
    expect(ledger.complete).toBe(false); // no C≡O value in the mock tables
    expect(ledger.missing).toBe(1);
  });

  it("charges NH4⁺ to nitrogen", () => {
    const ledger = energyLedger(template("NH4+"), infoOf, tables);
    expect(ledger.entries[0]).toMatchObject({ kind: "ionization", atom: "t0", electrons: 1 });
  });
});

describe("energy ledger with the generated tables (data/thermochemistry.json)", () => {
  const thermo = JSON.parse(readFileSync(join(root, "data", "thermochemistry.json"), "utf8")) as ThermochemistryData;
  const bonds = new Map(thermo.bond_energies.map((b) => [`${b.a}|${b.b}|${b.order}`, b]));
  const molecule = new Map(thermo.molecules.map((m) => [m.id, m]));
  const tables: LedgerTables = {
    ionizationEnergies: (Z) => byZ.get(Z)?.energies.ionization_eV.slice().sort((a, b) => a.stage - b.stage).map((e) => e.value),
    electronAffinity: (Z) => byZ.get(Z)?.energies.electron_affinity_eV?.value,
    bondEnergy: (a, b, order) => bonds.get(`${a}|${b}|${order}`),
  };

  // For a molecule whose bonds were derived from its own atomization energy, the ledger total must
  // equal −D0 of that molecule (up to the 0.1 kJ/mol rounding of each bond value).
  it.each([
    ["H2O", "H2O", 0.2],
    ["CO2", "CO2", 0.2],
    ["CH4", "CH4", 0.4],
    ["N2", "N2", 0.1],
    ["NH3", "NH3", 0.3],
    ["HCl", "HCl", 0.1],
  ])("%s total equals −D0 of the reference molecule", (templateId, moleculeId, tolerance) => {
    const ledger = energyLedger(template(templateId), infoOf, tables);
    expect(ledger.complete).toBe(true);
    const d0 = molecule.get(moleculeId)!.atomization_energy_0K_kJ;
    expect(Math.abs(ledger.total_kJ + d0)).toBeLessThan(tolerance);
  });

  it("prices the gas-phase ion pair Na⁺ + Cl⁻ as IE(Na) − EA(Cl)", () => {
    const ledger = energyLedger(template("NaCl"), infoOf, tables);
    expect(ledger.complete).toBe(true);
    // 5.13908 eV − 3.617 eV ≈ 1.522 eV ≈ 147 kJ/mol: separated ions cost energy.
    expect(ledger.total_kJ).toBeGreaterThan(140);
    expect(ledger.total_kJ).toBeLessThan(155);
  });

  it("has every template bond except the ones the tables lack", () => {
    const missing = new Set<string>();
    for (const t of TEMPLATES) {
      for (const e of energyLedger(template(t.id), infoOf, tables).entries) if (e.value_kJ === null) missing.add(`${t.id}: ${e.label}`);
    }
    // No B–N value (dative adduct), no Xe–F, no second electron affinity; all other template bonds are covered.
    expect([...missing].sort()).toEqual(["H3NBF3: N → B", "XeF4: Xe–F"]);
  });
});
