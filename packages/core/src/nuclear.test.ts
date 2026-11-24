// Per-element binding energy: bins and the values read from data/elements.json (AME2020).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ElementIndex, ElementRecord } from "./element.js";
import { BINDING_BINS, bindingBin, bindingEnergyOfElement } from "./nuclear.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));
const index = readJson("data/elements.json") as ElementIndex;
const bySymbol = new Map(index.elements.map((e) => [e.symbol, e]));
const entry = (symbol: string) => bySymbol.get(symbol)!;

describe("binding energy bins", () => {
  it("covers 0 MeV and up with half-open bins", () => {
    expect(BINDING_BINS).toEqual(["0to6", "6to7_5", "7_5to8", "8to8_5", "8_5to8_7", "8_7up"]);
    expect(bindingBin(0)).toBe("0to6");
    expect(bindingBin(5.999)).toBe("0to6");
    expect(bindingBin(6)).toBe("6to7_5");
    expect(bindingBin(8.69)).toBe("8_5to8_7");
    expect(bindingBin(8.79)).toBe("8_7up");
  });
});

describe("binding energy of elements (AME2020)", () => {
  it("gives every element a value", () => {
    expect(index.elements.every((e) => bindingEnergyOfElement(e) !== undefined)).toBe(true);
  });

  it("matches AME2020 for reference nuclides", () => {
    // AME2020 mass_1.mas20.txt, column BINDING ENERGY/A (keV).
    expect(bindingEnergyOfElement(entry("Fe"))).toMatchObject({ nuclide: "56Fe", mev: 8.7903563, estimated: false, basis: "most-abundant", bin: "8_7up" });
    expect(bindingEnergyOfElement(entry("He"))?.mev).toBeCloseTo(7.0739156, 7);
    expect(bindingEnergyOfElement(entry("C"))?.mev).toBeCloseTo(7.6801446, 7);
    expect(bindingEnergyOfElement(entry("U"))).toMatchObject({ nuclide: "238U", bin: "7_5to8" });
    expect(bindingEnergyOfElement(entry("H"))).toMatchObject({ nuclide: "1H", mev: 0, bin: "0to6" });
  });

  it("marks superheavy estimates and longest-lived choices", () => {
    expect(bindingEnergyOfElement(entry("Og"))).toMatchObject({ estimated: true, basis: "longest-lived" });
    expect(bindingEnergyOfElement(entry("Tc"))).toMatchObject({ nuclide: "97Tc", basis: "longest-lived", estimated: false });
  });

  it("agrees with the nuclide record in the element file", () => {
    for (const e of index.elements) {
      const r = e.representative_nuclide!;
      const record = readJson(`data/${e.file}`) as ElementRecord;
      const nuclide = record.isotopes.nuclides.find((n) => n.A === r.A)!;
      expect(nuclide.binding_energy_per_nucleon_keV, e.symbol).toEqual(r.binding_energy_per_nucleon_keV);
    }
  });

  it("peaks at iron among elements; nickel's most abundant isotope 58Ni is not the 62Ni maximum", () => {
    const best = index.elements.map((e) => ({ s: e.symbol, mev: bindingEnergyOfElement(e)!.mev })).sort((a, b) => b.mev - a.mev);
    expect(best.slice(0, 3).map((x) => x.s)).toEqual(["Fe", "Cr", "Co"]);
    expect(bindingEnergyOfElement(entry("Ni"))).toMatchObject({ nuclide: "58Ni", bin: "8_7up" });
  });
});
