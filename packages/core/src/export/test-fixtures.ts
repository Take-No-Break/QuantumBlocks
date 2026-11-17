// Test helpers for the export tests (Node only; not exported from the package).
// Loads the generated datasets and builds sample molecules the way the web app does.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { expect } from "vitest";
import { moleculeFromTemplate, TEMPLATES } from "../builder-tools.js";
import type { ElementRecord, ThermochemistryData } from "../element.js";
import { energyLedger, type LedgerTables } from "../ledger.js";
import { accountMolecule, type AtomInfo, type Molecule } from "../molecule.js";
import { buildGeometry, type BondLength } from "../vsepr.js";
import type { ComputeResultInput, MoleculeBundleInput, SourceCitations } from "./bundle.js";

export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
export const readJson = (path: string): unknown => JSON.parse(readFileSync(join(repoRoot, path), "utf8"));

export const records: readonly ElementRecord[] = readdirSync(join(repoRoot, "data", "elements"))
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => readJson(`data/elements/${f}`) as ElementRecord);
export const bySymbol = new Map(records.map((r) => [r.symbol, r]));
export const byZ = new Map(records.map((r) => [r.Z, r]));

const manifest = readJson("data/manifest.json") as { datasets: SourceCitations; methods: SourceCitations };
export const sources: SourceCitations = { ...manifest.datasets, ...manifest.methods };
const thermochemistry = readJson("data/thermochemistry.json") as ThermochemistryData;

export const infoOf = (Z: number): AtomInfo | undefined => {
  const r = byZ.get(Z);
  return r
    ? { Z, symbol: r.symbol, period: r.position.period, block: r.position.block, valenceElectrons: r.glyph.valence_electrons, groundStateUnpaired: r.ground_state.unpaired_electrons }
    : undefined;
};

/** Pyykkö radii for the bond order, as the app (apps/web/src/builder/bondLength.ts). */
export const bondLength: BondLength = (a, b, order) => {
  const radius = (Z: number) => {
    const r = byZ.get(Z)?.covalent_radius_pm;
    const value = order === 3 ? (r?.triple ?? r?.single) : order === 2 ? (r?.double ?? r?.single) : r?.single;
    return value !== undefined ? value / 100 : 1.2;
  };
  return radius(a) + radius(b);
};

const bondTable = new Map(thermochemistry.bond_energies.map((b) => [`${b.a}|${b.b}|${b.order}`, b]));
export const ledgerTables: LedgerTables = {
  ionizationEnergies: (Z) => byZ.get(Z)?.energies.ionization_eV.slice().sort((a, b) => a.stage - b.stage).map((e) => e.value),
  electronAffinity: (Z) => byZ.get(Z)?.energies.electron_affinity_eV?.value,
  bondEnergy: (a, b, order) => bondTable.get(`${a}|${b}|${order}`),
};

export function templateMolecule(id: string): Molecule {
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(`no template ${id}`);
  const molecule = moleculeFromTemplate(template, (s) => bySymbol.get(s)?.Z);
  if (!molecule) throw new Error(`template ${id} has an unknown element`);
  return molecule;
}

/** Everything moleculeBundle needs, built as the web app builds it. */
export function moleculeInput(id: string, extra: Partial<MoleculeBundleInput> = {}): MoleculeBundleInput {
  const molecule = templateMolecule(id);
  const account = accountMolecule(molecule, infoOf);
  const geometry = buildGeometry(molecule, account.atoms, infoOf, bondLength);
  const ledger = energyLedger(molecule, infoOf, ledgerTables);
  const elements = [...new Set(molecule.atoms.map((a) => a.Z))].map((Z) => byZ.get(Z)!);
  return { id, molecule, elements, account, geometry, ledger, ...extra };
}

/**
 * A SAMPLE compute result for H2O in the ADR 0007 shape, for testing the export only.
 * The numbers are placeholders of the right magnitude, not results of a calculation.
 */
const sampleH2oResult = {
  schema: "quantumblocks/compute-result/1",
  status: "ok",
  messages: [],
  method: { id: "b3lyp/def2-svp", label: "B3LYP/def2-SVP", tier: "B", citations: [] },
  program: { quantumblocks_compute: "test", pyscf: "2.15.0", pyberny: "0.7.0", python: "3.14" },
  input: {},
  geometry: {
    atoms: [
      { symbol: "O", position: [0, 0, 0.1194] },
      { symbol: "H", position: [0, 0.7571, -0.4776] },
      { symbol: "H", position: [0, -0.7571, -0.4776] },
    ],
    optimized: true,
    converged: true,
    steps: 5,
    fragments_initial: 1,
    fragments_final: 1,
    trajectory_energies_hartree: [-76.3, -76.32],
  },
  scf: { energy_hartree: -76.32, converged: true, cycles: 9, s2: 0, s2_ideal: 0, stable: true, stable_external: true, restricted: true },
  orbitals: {
    channels: [],
    homo: { spin: "alpha", index: 4, energy_hartree: -0.2589 },
    lumo: { spin: "alpha", index: 5, energy_hartree: 0.0113 },
    gap_eV: 7.352,
  },
  frequencies: { wavenumbers_cm1: [1650, 3700, 3800], imaginary_count: 0, near_zero_imaginary: [], zpe_hartree: 0.0213, thermal_enthalpy_correction_hartree: 0.0251 },
  ledger: {
    entries: [
      { kind: "electronic", value_kJ: -960, detail: "E(molecule) - sum E(atoms)" },
      { kind: "zero-point", value_kJ: 55.9, detail: "ZPE" },
    ],
    total_kJ: -904.1,
    closure_error_kJ: 0,
    atoms: [],
  },
  stability: { bound: true, survives_optimization: true, minimum: "minimum", imaginary_count: 0, gap_eV: 7.352, warnings: [] },
  timing_s: {},
};
export const SAMPLE_H2O_RESULT: ComputeResultInput = sampleH2oResult;

/** Ajv with the element and export schemas registered (strict mode, as element-data.test.ts). */
export function exportAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  ajv.addSchema(readJson("schemas/element.schema.json") as object);
  ajv.addSchema(readJson("schemas/export.schema.json") as object);
  return ajv;
}
export const EXPORT_SCHEMA_ID = "https://quantumblocks.local/schemas/export.schema.json";

/**
 * Small strict XML well-formedness check (no DTD): one root element, balanced and correctly
 * nested tags, quoted and unique attributes, valid entity references, CDATA, comments and
 * processing instructions. Returns the root element name; throws on the first error.
 */
export function checkWellFormedXml(text: string): string {
  const name = "[A-Za-z_:][A-Za-z0-9_.:-]*";
  const stack: string[] = [];
  let root: string | undefined;
  let i = 0;
  const fail = (message: string): never => {
    throw new Error(`XML error at ${i}: ${message}`);
  };
  const checkText = (t: string) => {
    if (t.includes("<")) fail("raw < in text");
    for (const m of t.matchAll(/&([^;]*);?/g)) {
      if (!/^(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9A-Fa-f]+)$/.test(m[1] ?? "") || !m[0].endsWith(";")) fail(`bad entity ${m[0]}`);
    }
  };
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    const chunk = lt < 0 ? text.slice(i) : text.slice(i, lt);
    checkText(chunk);
    if (stack.length === 0 && chunk.trim() !== "") fail("text outside the root element");
    if (lt < 0) break;
    i = lt;
    if (text.startsWith("<?", i)) {
      const end = text.indexOf("?>", i);
      if (end < 0) fail("unterminated processing instruction");
      i = end + 2;
    } else if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i);
      if (end < 0) fail("unterminated comment");
      i = end + 3;
    } else if (text.startsWith("<![CDATA[", i)) {
      if (stack.length === 0) fail("CDATA outside the root");
      const end = text.indexOf("]]>", i);
      if (end < 0) fail("unterminated CDATA");
      i = end + 3;
    } else if (text.startsWith("</", i)) {
      const m = new RegExp(`^</(${name})\\s*>`).exec(text.slice(i));
      if (!m) fail("bad end tag");
      if (stack.pop() !== m![1]) fail(`mismatched end tag ${m![1]}`);
      i += m![0].length;
    } else {
      const m = new RegExp(`^<(${name})((?:\\s+${name}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(/?)>`).exec(text.slice(i));
      if (!m) fail("bad start tag");
      const attributes = [...m![2]!.matchAll(new RegExp(`(${name})\\s*=\\s*("[^"<]*"|'[^'<]*')`, "g"))];
      const names = attributes.map((a) => a[1]);
      if (new Set(names).size !== names.length) fail("duplicate attribute");
      for (const a of attributes) checkText(a[2]!.slice(1, -1));
      if (stack.length === 0) {
        if (root !== undefined) fail("second root element");
        root = m![1];
      }
      if (m![3] !== "/") stack.push(m![1]!);
      i += m![0].length;
    }
  }
  if (stack.length > 0) throw new Error(`unclosed elements: ${stack.join(", ")}`);
  if (root === undefined) throw new Error("no root element");
  return root;
}

/** The JSON inside <qb:glyph><![CDATA[…]]></qb:glyph> of a glyph SVG. */
export function glyphMetadata(svg: string): unknown {
  const m = /<metadata><qb:glyph xmlns:qb="https:\/\/quantumblocks\.local\/ns\/glyph\/1"><!\[CDATA\[([\s\S]*?)\]\]><\/qb:glyph><\/metadata>/.exec(svg);
  if (!m) throw new Error("no glyph metadata");
  return JSON.parse(m[1]!);
}


type Json = Record<string, unknown>;
const arr = (v: unknown) => v as Json[];

/** Checks the accessor / bufferView / buffer bookkeeping of a parsed GLB against the data. */
export function checkGlbAccessors(json: Json, bin: Uint8Array | undefined): void {
  const views = arr(json.bufferViews);
  const accessors = arr(json.accessors);
  const buffers = arr(json.buffers);
  expect(buffers).toHaveLength(1);
  expect(buffers[0]!.uri).toBeUndefined();
  const byteLength = buffers[0]!.byteLength as number;
  expect(bin!.byteLength - byteLength).toBeGreaterThanOrEqual(0);
  expect(bin!.byteLength - byteLength).toBeLessThanOrEqual(3);
  for (const view of views) {
    expect((view.byteOffset as number) % 4).toBe(0);
    expect((view.byteOffset as number) + (view.byteLength as number)).toBeLessThanOrEqual(byteLength);
    expect(view.byteStride).toBeUndefined();
  }
  const size: Record<string, number> = { SCALAR: 1, VEC3: 3 };
  const bytes: Record<number, number> = { 5126: 4, 5123: 2, 5125: 4 };
  for (const a of accessors) {
    const view = views[a.bufferView as number]!;
    expect((a.count as number) * size[a.type as string]! * bytes[a.componentType as number]!).toBe(view.byteLength);
  }
  for (const mesh of arr(json.meshes)) {
    for (const p of arr(mesh.primitives)) {
      const attributes = p.attributes as Record<string, number>;
      const position = accessors[attributes.POSITION!]!;
      expect(position.type).toBe("VEC3");
      expect(position.componentType).toBe(5126);
      expect(position.min).toHaveLength(3);
      expect(position.max).toHaveLength(3);
      // min / max equal the actual data.
      const view = views[position.bufferView as number]!;
      const data = new Float32Array(bin!.slice(view.byteOffset as number, (view.byteOffset as number) + (view.byteLength as number)).buffer);
      for (let axis = 0; axis < 3; axis++) {
        const values = Array.from(data.filter((_, i) => i % 3 === axis));
        expect(Math.min(...values)).toBe((position.min as number[])[axis]);
        expect(Math.max(...values)).toBe((position.max as number[])[axis]);
      }
      if (attributes.NORMAL !== undefined) expect(accessors[attributes.NORMAL]!.count).toBe(position.count);
      if (p.indices !== undefined) {
        const ia = accessors[p.indices as number]!;
        expect(ia.type).toBe("SCALAR");
        const iv = views[ia.bufferView as number]!;
        expect(iv.target).toBe(34963);
        const raw = bin!.slice(iv.byteOffset as number, (iv.byteOffset as number) + (iv.byteLength as number)).buffer;
        const indices = ia.componentType === 5123 ? new Uint16Array(raw) : new Uint32Array(raw);
        expect(Math.max(...indices)).toBeLessThan(position.count as number);
        expect(indices.length % 3).toBe(0);
      }
    }
  }
}
