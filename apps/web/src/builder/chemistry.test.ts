// The web adapters must actually reach the generated tables (a wrong import path once left them empty).
import { describe, expect, it } from "vitest";
import { hasBondEnergies, ledgerTables } from "./chemistry.js";
import { radiusFor } from "./bondLength.js";

describe("web data adapters", () => {
  it("loads the bond-energy table", () => {
    expect(hasBondEnergies).toBe(true);
    const tables = ledgerTables(new Map());
    expect(tables.bondEnergy("H", "O", 1)?.derived_from).toBe("H2O");
    expect(tables.bondEnergy("C", "O", 2)?.value_kJ).toBeGreaterThan(700);
    expect(tables.bondEnergy("O", "H", 1)).toBeUndefined(); // keys are alphabetical, as the ledger asks
  });

  it("picks covalent radii by bond order with single-radius fallback", () => {
    const table = { 6: { single: 75, double: 67, triple: 60 }, 1: { single: 32 } };
    expect(radiusFor(table, 6, 2)).toBeCloseTo(0.67, 12);
    expect(radiusFor(table, 1, 3)).toBeCloseTo(0.32, 12);
    expect(radiusFor(table, 99, 1)).toBe(1.2);
  });
});
