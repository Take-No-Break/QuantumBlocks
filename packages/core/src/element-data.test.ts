// Validates the generated dataset in data/ against the JSON Schemas and checks cross-file consistency.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import type { ElementIndex, ElementRecord, ThermochemistryData } from "./element.js";
import { polygonVertices } from "./glyph.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true });
ajv.addSchema(readJson("schemas/element.schema.json") as object);
const validateElement = ajv.getSchema("https://quantumblocks.local/schemas/element.schema.json")!;
const validateIndex = ajv.compile(readJson("schemas/element-index.schema.json") as object);
const validateThermochemistry = ajv.compile(readJson("schemas/thermochemistry.schema.json") as object);

const files = readdirSync(join(root, "data", "elements")).filter((f) => f.endsWith(".json")).sort();
const elements = files.map((f) => readJson(`data/elements/${f}`) as ElementRecord);
const index = readJson("data/elements.json") as ElementIndex;
const thermochemistry = readJson("data/thermochemistry.json") as ThermochemistryData;

describe("element dataset", () => {
  it("has one file per element, Z = 1..118", () => {
    expect(elements.map((e) => e.Z)).toEqual(Array.from({ length: 118 }, (_, i) => i + 1));
  });

  it("every element file matches the element schema", () => {
    const failures = elements.flatMap((e) =>
      validateElement(e) ? [] : [`${e.symbol}: ${ajv.errorsText(validateElement.errors)}`],
    );
    expect(failures).toEqual([]);
  });

  it("the index matches its schema and the element files", () => {
    expect(validateIndex(index), ajv.errorsText(validateIndex.errors)).toBe(true);
    for (const entry of index.elements) {
      const element = elements[entry.Z - 1]!;
      expect(entry.file).toBe(`elements/${files[entry.Z - 1]}`);
      expect(entry.symbol).toBe(element.symbol);
      expect(entry.configuration).toBe(element.ground_state.configuration);
    }
  });

  it("electron counts add up for every element", () => {
    for (const e of elements) {
      const gs = e.ground_state;
      expect(gs.electrons).toHaveLength(e.Z);
      expect(gs.subshells.reduce((sum, s) => sum + s.occupancy, 0)).toBe(e.Z);
      expect(e.orbitals.reduce((sum, o) => sum + o.occupancy, 0)).toBe(e.Z);
      const inner = e.glyph.inner_shells.reduce((sum, s) => sum + s.electrons, 0);
      expect(inner + e.glyph.valence_electrons).toBe(e.Z);
      expect(e.glyph.valence_electrons).toBeLessThanOrEqual(e.glyph.valence_capacity);
    }
  });

  it("the Pauli principle holds: no two electrons share all four quantum numbers", () => {
    for (const e of elements) {
      const keys = e.ground_state.electrons.map((x) => `${x.n},${x.l},${x.ml},${x.ms}`);
      expect(new Set(keys).size, e.symbol).toBe(keys.length);
    }
  });

  it("the glyph polygon of every element has one corner per valence electron", () => {
    for (const e of elements) {
      expect(polygonVertices(e.glyph.valence_electrons, 1)).toHaveLength(e.glyph.valence_electrons);
    }
  });

  it("oxygen matches the SPEC example: hexagon, [He] 2s2 2p4, triplet", () => {
    const o = elements[7]!;
    expect(o.ground_state.configuration).toBe("[He] 2s2 2p4");
    expect(o.ground_state.term?.symbol).toBe("3P2");
    expect(o.ground_state.multiplicity).toBe(3);
    expect(o.glyph.valence_electrons).toBe(6);
    expect(o.glyph.valence_capacity).toBe(8);
  });
});

describe("thermochemistry dataset", () => {
  it("matches its schema", () => {
    expect(validateThermochemistry(thermochemistry), ajv.errorsText(validateThermochemistry.errors)).toBe(true);
  });

  it("every bond energy names a reference molecule that contains that bond", () => {
    const molecules = new Map(thermochemistry.molecules.map((m) => [m.id, m]));
    for (const b of thermochemistry.bond_energies) {
      const m = molecules.get(b.derived_from);
      expect(m, b.derived_from).toBeDefined();
      expect(m!.bonds.some((x) => x.a === b.a && x.b === b.b && x.order === b.order)).toBe(true);
    }
  });

  it("electron affinities in the element files equal the thermochemistry values", () => {
    const ea = new Map(thermochemistry.electron_affinities.map((a) => [a.Z, a.value_eV]));
    for (const e of elements) {
      expect(e.energies.electron_affinity_eV?.value, e.symbol).toBe(ea.get(e.Z));
    }
  });

  it("covalent radii: Pyykkö spot checks", () => {
    expect(elements[5]!.covalent_radius_pm).toEqual({ single: 75, double: 67, triple: 60, source: "pyykko-radii" });
    expect(elements[0]!.covalent_radius_pm).toEqual({ single: 32, source: "pyykko-radii" });
  });
});
