/**
 * The QuantumBlocks tools (SPEC §4.8, ADR 0008), shared by the MCP server (server.ts) and the CLI
 * (cli.ts). Each tool is a zod v4 input schema plus an async function that returns plain JSON or
 * throws a ToolError; the server and the CLI only differ in how they deliver that JSON.
 *
 * All tools are read-only except `export`, which writes new files inside its output directory and
 * never overwrites or deletes anything.
 */

import { mkdir, rmdir, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import * as z from "zod";
import {
  BOHR_IN_ANGSTROM,
  buildFormulas,
  elementBundle,
  elementGlyphDefinition,
  elementGlyphSvg,
  ELEMENT_FORMATS,
  EXPORT_GENERATOR,
  glyphLayout,
  HARTREE_IN_EV,
  linearColor,
  meanRadius,
  MOLECULE_FORMATS,
  moleculeBundle,
  orbitalMesh,
  psi,
  REAL_ORBITAL_LABELS,
  TEMPLATES,
  tierAOrbitalCube,
  uvSphere,
  weldVertices,
  writeGlb,
  writeZip,
  type Bundle,
  type BundleFormat,
  type ComputeResultInput,
  type ElementRecord,
  type GlbMesh,
  type GlbNode,
  type OrbitalSpec,
} from "@quantumblocks/core";
import { ComputeService, SERVE_COMMAND, type JobStatusBody } from "./compute-client.ts";
import { DataStore } from "./data.ts";
import { ToolError } from "./errors.ts";
import { buildMolecule, moleculeSummary, MoleculeStore, portableNameProblem, recordJob, type BuiltMolecule, type MoleculeSpec } from "./molecules.ts";

// ======================================================================= context

export interface ToolContext {
  readonly data: DataStore;
  readonly molecules: MoleculeStore;
  readonly compute: ComputeService;
  /** Directory that relative export paths resolve against (the process working directory). */
  readonly cwd: string;
  /** Default export directory, relative to cwd (QB_EXPORT_DIR or ./quantumblocks-exports). */
  readonly defaultExportDir: string;
  /**
   * Overall time budget, in ms, for fetching the Molden and cube files of a computed molecule
   * during one export. It stays well under common MCP client tool timeouts (Codex: 60 s).
   */
  readonly exportFetchBudgetMs: number;
}

export const DEFAULT_EXPORT_DIR = "quantumblocks-exports";
export const DEFAULT_EXPORT_FETCH_BUDGET_MS = 45000;

/**
 * Largest cube text or GLB base64 string that get_orbital returns inline, in bytes. An MCP result
 * carries it twice (structuredContent and the text block), and common stdio clients drop the
 * connection on a message above 10 MiB, so larger outputs must go through `export`.
 */
export const MAX_INLINE_PAYLOAD_BYTES = 3 * 1024 * 1024;

export function createContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    data: overrides.data ?? new DataStore(),
    molecules: overrides.molecules ?? new MoleculeStore(),
    compute: overrides.compute ?? new ComputeService(),
    cwd: overrides.cwd ?? process.cwd(),
    defaultExportDir: overrides.defaultExportDir ?? (process.env.QB_EXPORT_DIR?.trim() || DEFAULT_EXPORT_DIR),
    exportFetchBudgetMs: overrides.exportFetchBudgetMs ?? DEFAULT_EXPORT_FETCH_BUDGET_MS,
  };
}

/** Per-call options: the MCP request's abort signal (a cancelled call stops waiting). */
export interface CallOptions {
  readonly signal?: AbortSignal | undefined;
}

export type Json = Record<string, unknown>;

export interface ToolDefinition<S extends z.ZodObject = z.ZodObject> {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly inputSchema: S;
  readonly readOnly: boolean;
  /** Repeating the same call gives the same result and has no further effect. */
  readonly idempotent: boolean;
  readonly run: (ctx: ToolContext, args: z.output<S>, options: CallOptions) => Promise<Json>;
}

function define<S extends z.ZodObject>(tool: ToolDefinition<S>): ToolDefinition<S> {
  return tool;
}

// ======================================================================= shared schemas

const symbolSchema = z
  .string()
  .trim()
  .min(1)
  .max(3)
  .describe('Element symbol such as "O" or "Fe" (case-insensitive), or the atomic number as a string ("8")');

const atomSpecSchema = z.object({
  symbol: symbolSchema,
  charge: z.number().int().min(-15).max(15).optional().describe("Formal charge placed on this atom (default 0)"),
});

const bondSpecSchema = z.object({
  atoms: z.tuple([z.number().int().min(1), z.number().int().min(1)]).describe("The two atoms, as 1-based indices into `atoms`"),
  order: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional().describe("Bond order 1, 2 or 3 (default 1)"),
  dative: z.boolean().optional().describe("Dative (coordinate) bond: the first atom donates both electrons; order must be 1"),
});

export const moleculeSpecSchema = z.object({
  template: z
    .string()
    .optional()
    .describe(`A built-in template instead of atoms/bonds: ${TEMPLATES.map((t) => t.id).join(", ")}`),
  atoms: z.array(atomSpecSchema).min(1).max(200).optional().describe("Atoms in order; indices in `bonds` are 1-based"),
  bonds: z.array(bondSpecSchema).max(600).optional().describe("Bonds between atoms (1-based indices)"),
  propose_bonds: z.boolean().optional().describe("Let the builder propose bonds by typical valence (needs an empty bond list)"),
  charge: z.number().int().min(-30).max(30).optional().describe("Expected total charge; only checked against the sum of the atom charges"),
  multiplicity: z.number().int().min(1).max(15).optional().describe("Spin multiplicity 2S+1 (default: from the Lewis accounting)"),
  id: z.string().optional().describe("Molecule id to use (letters, digits, . _ + -); default: the formula, made unique"),
  title: z.string().max(200).optional().describe("Human-readable title"),
});

const moleculeRefShape = {
  molecule_id: z.string().optional().describe("Id of a molecule made by build_molecule in this session"),
  molecule: moleculeSpecSchema.optional().describe("Inline molecule (same fields as build_molecule), instead of molecule_id; it is built and kept for the session"),
};

function moleculeSpecFromArgs(spec: z.output<typeof moleculeSpecSchema>): MoleculeSpec {
  return {
    template: spec.template,
    atoms: spec.atoms,
    bonds: spec.bonds?.map((b) => ({ atoms: b.atoms, order: b.order, dative: b.dative })),
    propose_bonds: spec.propose_bonds,
    charge: spec.charge,
    multiplicity: spec.multiplicity,
    id: spec.id,
    title: spec.title,
  };
}

function resolveMolecule(ctx: ToolContext, args: { molecule_id?: string | undefined; molecule?: z.output<typeof moleculeSpecSchema> | undefined }): BuiltMolecule {
  if (args.molecule_id !== undefined && args.molecule !== undefined) throw new ToolError("invalid-input", "Give either `molecule_id` or `molecule`, not both.");
  if (args.molecule_id !== undefined) return ctx.molecules.get(args.molecule_id);
  if (args.molecule !== undefined) {
    const built = buildMolecule(ctx.data, moleculeSpecFromArgs(args.molecule), ctx.molecules.ids());
    ctx.molecules.add(built);
    return built;
  }
  throw new ToolError("invalid-input", "Give `molecule_id` (from build_molecule) or an inline `molecule`.");
}

// ======================================================================= list_elements

export const listElements = define({
  name: "list_elements",
  title: "List elements",
  description:
    "List the 118 elements with atomic number Z, symbol, names (en, ja), block, period, group, category, ground-state configuration and its status (evaluated / theoretical / predicted). All filters are optional and combine with AND.",
  inputSchema: z.object({
    block: z.enum(["s", "p", "d", "f"]).optional().describe("Only this block"),
    period: z.number().int().min(1).max(7).optional().describe("Only this period (row)"),
    group: z.number().int().min(1).max(18).optional().describe("Only this group (column); lanthanoids and actinoids have none"),
    category: z.string().optional().describe('Only this category, e.g. "noble-gas", "halogen", "transition-metal"'),
    status: z.enum(["evaluated", "theoretical", "predicted"]).optional().describe("Only this configuration status"),
    query: z.string().optional().describe("Case-insensitive match on symbol or English/Japanese name"),
  }),
  readOnly: true,
  idempotent: true,
  async run(ctx, args) {
    const q = args.query?.trim().toLowerCase();
    const elements = ctx.data
      .index()
      .elements.filter(
        (e) =>
          (args.block === undefined || e.position.block === args.block) &&
          (args.period === undefined || e.position.period === args.period) &&
          (args.group === undefined || e.position.group === args.group) &&
          (args.category === undefined || e.category === args.category) &&
          (args.status === undefined || e.configuration_status === args.status) &&
          (!q || e.symbol.toLowerCase() === q || e.name.en.toLowerCase().includes(q) || e.name.ja.includes(args.query!.trim())),
      )
      .map((e) => ({
        Z: e.Z,
        symbol: e.symbol,
        name_en: e.name.en,
        name_ja: e.name.ja,
        block: e.position.block,
        period: e.position.period,
        group: e.position.group ?? null,
        category: e.category,
        configuration: e.configuration,
        configuration_status: e.configuration_status,
        valence_electrons: e.valence_electrons,
        has_stable_isotope: e.has_stable_isotope,
      }));
    return {
      count: elements.length,
      elements,
      source: "data/elements.json (generated by tools/data-pipeline; configurations from NIST ASD, status per element)",
    };
  },
});

// ======================================================================= get_element

const SUMMARY_KEYS = ["schema", "kind", "id", "title", "units", "conventions", "summary", "provenance", "citations", "notes"];

export const getElement = define({
  name: "get_element",
  title: "Get element",
  description:
    "The full element data as in the exported JSON bundle (schema quantumblocks/export/1): configuration, every electron's quantum numbers and spin, term symbol, Z_eff (Slater), ionization energies, electron affinity, covalent radii, isotopes, both glyph layouts, Tier A orbitals with ⟨r⟩, node counts and isosurface levels, with sources. detail \"summary\" returns only the summary, units, conventions and citations (much smaller).",
  inputSchema: z.object({
    symbol: symbolSchema,
    detail: z.enum(["full", "summary"]).default("full").describe('"full" (default) or "summary"'),
  }),
  readOnly: true,
  idempotent: true,
  async run(ctx, args) {
    const record = ctx.data.record(args.symbol);
    const bundle = elementBundle(record, { formats: ["json"], sources: ctx.data.sources() });
    const file = bundle.files.find((f) => f.name === `${bundle.id}.json`);
    if (!file || typeof file.content !== "string") throw new ToolError("internal", "The element JSON was not produced.");
    const data = JSON.parse(file.content) as Json;
    if (args.detail === "full") return data;
    return Object.fromEntries(Object.entries(data).filter(([k]) => SUMMARY_KEYS.includes(k)));
  },
});

// ======================================================================= get_orbital

const TIER_A_NOTE =
  "Tier A: hydrogen-like orbital with Z_eff from Slater's rules (1930). The angular shape is exact in form; the radial size is an approximation for every atom except hydrogen. Real spherical harmonics without the Condon–Shortley phase (p_x is positive on +x).";

function orbitalFormulaSummaries() {
  const generic = buildFormulas({ kind: "generic" });
  const wanted = ["orbital.radial", "orbital.laguerre", "orbital.angular", "orbital.psi", "orbital.mean_radius", "orbital.isosurface"];
  return generic.formulas
    .filter((f) => wanted.includes(f.id))
    .map((f) => ({ id: f.id, name: f.name, latex: f.latex, variables: f.variables, ...(f.definition !== undefined ? { definition: f.definition } : {}) }));
}

function orbitalGlb(record: ElementRecord, label: string, mesh: ReturnType<typeof orbitalMesh>, info: Json): Uint8Array {
  const sphere = uvSphere(16, 12);
  const meshes: GlbMesh[] = [{ name: "nucleus", primitives: [{ ...sphere, material: 2 }] }];
  const nodes: GlbNode[] = [{ name: `${record.symbol} nucleus`, mesh: 0, scale: [0.08, 0.08, 0.08], extras: { kind: "nucleus", note: "marker only; size not physical" } }];
  const primitives = (["positive", "negative"] as const)
    .filter((phase) => mesh[phase].positions.length > 0)
    .map((phase) => ({
      ...weldVertices(mesh[phase].positions, mesh[phase].normals),
      material: phase === "positive" ? 0 : 1,
      extras: { phase, surface: phase === "positive" ? "psi = +level" : "psi = -level" },
    }));
  const children = [0];
  if (primitives.length > 0) {
    meshes.push({ name: `${record.symbol} ${label}`, primitives });
    nodes.push({ name: `${record.symbol} ${label}`, mesh: 1, extras: { kind: "orbital", ...info } });
    children.push(1);
  }
  nodes.push({ name: record.symbol, children, extras: { kind: "element", symbol: record.symbol, Z: record.Z, length_unit: "bohr" } });
  return writeGlb({
    generator: EXPORT_GENERATOR,
    copyright: "Generated by QuantumBlocks (MCP get_orbital); data sources: data/manifest.json.",
    assetExtras: { quantumblocks: info },
    sceneName: `${record.symbol} ${label} Tier A orbital`,
    sceneExtras: { length_unit: "bohr", axes: "physics x, y, z unchanged" },
    roots: [nodes.length - 1],
    nodes,
    meshes,
    materials: [
      { name: "phase-positive", baseColor: linearColor("#e8743b", 0.75), metallic: 0, roughness: 0.5, alphaMode: "BLEND", doubleSided: true, extras: { meaning: "ψ > 0 lobe (surface ψ = +level)" } },
      { name: "phase-negative", baseColor: linearColor("#3b7de8", 0.75), metallic: 0, roughness: 0.5, alphaMode: "BLEND", doubleSided: true, extras: { meaning: "ψ < 0 lobe (surface ψ = −level)" } },
      { name: "nucleus", baseColor: linearColor("#4a4f57"), metallic: 0, roughness: 0.6, alphaMode: "OPAQUE", doubleSided: false },
    ],
  });
}

function checkInlineSize(format: "cube" | "glb", bytes: number, gridSize: number, symbol: string, label: string): void {
  if (bytes <= MAX_INLINE_PAYLOAD_BYTES) return;
  const mib = (n: number) => (n / 1048576).toFixed(1);
  throw new ToolError(
    "too-large",
    `The ${format} output at grid_size ${gridSize} is ${mib(bytes)} MiB, above the ${mib(MAX_INLINE_PAYLOAD_BYTES)} MiB limit for inline results. ` +
      `Use a smaller grid_size, or write it to a file with export: {"target": "${symbol}", "kind": "element", "formats": ["${format}"], "orbitals": ["${label}"]} ` +
      `(export writes element cube files on its own fixed grid of 40 points per axis, not at the grid_size asked for here).`,
    { format, grid_size: gridSize, bytes, limit_bytes: MAX_INLINE_PAYLOAD_BYTES },
  );
}

export const getOrbital = define({
  name: "get_orbital",
  title: "Get Tier A orbital",
  description:
    `One Tier A (hydrogen-like, Slater Z_eff) orbital of an element's occupied subshell. format \"json\" (default): formula parameters, ⟨r⟩, node counts, ψ on the axes, the 90 % isosurface level and a mesh summary. \"cube\": Gaussian cube text (bohr, ψ in bohr^-3/2). \"glb\": glTF 2.0 binary isosurface as base64 (1 unit = 1 bohr). Cube and GLB are large: an output above ${MAX_INLINE_PAYLOAD_BYTES / 1048576} MiB is refused with the error code \"too-large\" (cube grids up to about 56 fit); to save them as files use \`export\` instead. m follows the real-orbital convention: for l = 1, m = 1 is p_x, −1 is p_y, 0 is p_z.`,
  inputSchema: z.object({
    symbol: symbolSchema,
    n: z.number().int().min(1).max(7).describe("Principal quantum number"),
    l: z.number().int().min(0).max(3).describe("Angular momentum quantum number (0 s, 1 p, 2 d, 3 f)"),
    m: z.number().int().min(-3).max(3).describe("Real-orbital index m, −l…l"),
    format: z.enum(["json", "cube", "glb"]).default("json").describe('"json" (default), "cube" or "glb"'),
    grid_size: z
      .number()
      .int()
      .min(8)
      .max(80)
      .optional()
      .describe("Grid points per axis: isosurface grid for json/glb (default 56), cube grid (default 32)"),
  }),
  readOnly: true,
  idempotent: true,
  async run(ctx, args) {
    const { n, l, m } = args;
    if (l >= n) throw new ToolError("invalid-input", `l must be smaller than n (got n = ${n}, l = ${l}).`);
    if (Math.abs(m) > l) throw new ToolError("invalid-input", `m must be between −l and l (got l = ${l}, m = ${m}).`);
    const record = ctx.data.record(args.symbol);
    const zeff = record.effective_nuclear_charge.find((z) => z.n === n && z.l === l);
    if (!zeff) {
      const subshells = record.effective_nuclear_charge.map((z) => z.subshell).join(", ");
      throw new ToolError(
        "no-zeff",
        `${record.symbol} has no Z_eff for the ${n}${"spdf"[l]} subshell: Tier A orbitals are given for the occupied subshells (${subshells}).`,
      );
    }
    const spec: OrbitalSpec = { n, l, m, zeff: zeff.value };
    const label = `${n}${REAL_ORBITAL_LABELS[l]?.[m] ?? `l${l}m${m}`}`;
    const occupied = record.orbitals.find((o) => o.n === n && o.l === l && o.ml === m);
    const r = meanRadius(n, l, zeff.value);
    const info = {
      element: record.symbol,
      Z: record.Z,
      label,
      n,
      l,
      m,
      zeff: zeff.value,
      zeff_method: zeff.method,
      occupancy: occupied?.occupancy ?? 0,
      valence: record.glyph.valence_subshells.includes(zeff.subshell),
      tier: "A",
      mean_radius_bohr: r,
      mean_radius_angstrom: r * BOHR_IN_ANGSTROM,
      radial_nodes: n - l - 1,
      angular_nodes: l,
      psi_on_axes_at_mean_radius: {
        radius_bohr: r,
        "+x": psi(spec, r, 0, 0),
        "-x": psi(spec, -r, 0, 0),
        "+y": psi(spec, 0, r, 0),
        "-y": psi(spec, 0, -r, 0),
        "+z": psi(spec, 0, 0, r),
        "-z": psi(spec, 0, 0, -r),
      },
    };
    const units = { length: "bohr (a0 = 0.529177210544 Å)", psi: "bohr^-3/2", density: "bohr^-3" };

    if (args.format === "cube") {
      const size = args.grid_size ?? 32;
      const cube = tierAOrbitalCube({ spec, Z: record.Z, size, title: `QuantumBlocks ${record.symbol} ${label} Tier A orbital (Z_eff = ${zeff.value}, ${zeff.method})` });
      checkInlineSize("cube", Buffer.byteLength(cube, "utf8"), size, record.symbol, label);
      return { ...info, format: "cube", grid_size: size, units, media_type: "chemical/x-gaussian-cube", cube, note: TIER_A_NOTE };
    }

    const gridSize = args.grid_size ?? 56;
    const mesh = orbitalMesh(spec, { size: gridSize, fraction: 0.9 });
    const isosurface = {
      fraction: 0.9,
      grid_size: gridSize,
      psi_level: mesh.level,
      density_level: mesh.level ** 2,
      grid_probability: mesh.gridProbability,
      half_extent_bohr: mesh.extent,
      definition: "Surfaces ψ = ±level, where level is chosen so that the grid points with |ψ|² ≥ level² hold 90 % of the probability (formulas.json orbital.isosurface).",
    };
    if (args.format === "glb") {
      const glb = orbitalGlb(record, label, mesh, { ...info, isosurface });
      const glbBase64 = Buffer.from(glb).toString("base64");
      checkInlineSize("glb", glbBase64.length, gridSize, record.symbol, label);
      return { ...info, format: "glb", isosurface, units, media_type: "model/gltf-binary", glb_bytes: glb.byteLength, glb_base64: glbBase64, note: TIER_A_NOTE };
    }
    const meshSummary = (["positive", "negative"] as const).map((phase) => ({
      phase,
      triangles: mesh[phase].positions.length / 9,
      vertices_unwelded: mesh[phase].positions.length / 3,
    }));
    return {
      ...info,
      format: "json",
      isosurface,
      mesh: meshSummary,
      formulas: orbitalFormulaSummaries(),
      formula_parameters: { n, l, m, Z_eff: zeff.value, a0: 1 },
      units,
      note: TIER_A_NOTE,
      source: `data/elements (orbitals and Z_eff, ${zeff.method}); evaluation by packages/core/src/orbital.ts`,
    };
  },
});

// ======================================================================= get_glyph

export const getGlyph = define({
  name: "get_glyph",
  title: "Get element glyph",
  description:
    'The element glyph as SVG 1.1 text plus its definition (corner positions, subshell, m_l and spin of each corner, probability radius, inner shells). mode "valence" (default): one corner per valence electron; "slots": one corner per place in the valence capacity, empty slots hollow. SVG user units, centre (0, 0), y DOWN.',
  inputSchema: z.object({
    symbol: symbolSchema,
    mode: z.enum(["valence", "slots"]).default("valence").describe('"valence" (default) or "slots"'),
  }),
  readOnly: true,
  idempotent: true,
  async run(ctx, args) {
    const record = ctx.data.record(args.symbol);
    const svg = elementGlyphSvg(record, args.mode, 80);
    const definition = elementGlyphDefinition(record, glyphLayout(record, args.mode, 80));
    return { element: record.symbol, Z: record.Z, mode: args.mode, media_type: "image/svg+xml", definition, svg };
  },
});

// ======================================================================= build_molecule

export const buildMoleculeTool = define({
  name: "build_molecule",
  title: "Build molecule",
  description:
    "Build a molecule from atoms and bonds (or a template) with the same builder as the web app: Lewis electron accounting (lone pairs, unpaired electrons, empty slots, formal charges, multiplicity), VSEPR shapes and model geometry in Å, and the table-based energy ledger (kJ/mol, negative = released). Unusual structures are built and flagged in `issues`, not refused. The molecule is kept in memory for this session under the returned molecule_id (for compute and export).",
  inputSchema: moleculeSpecSchema,
  readOnly: true,
  idempotent: false,
  async run(ctx, args) {
    const built = buildMolecule(ctx.data, moleculeSpecFromArgs(args), ctx.molecules.ids());
    ctx.molecules.add(built);
    return moleculeSummary(built);
  },
});

// ======================================================================= compute

export const DEFAULT_METHOD = "b3lyp/def2-svp";

const V = (a: readonly number[], b: readonly number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!] as const;
const norm = (a: readonly number[]) => Math.hypot(a[0]!, a[1]!, a[2]!);

/** Bond lengths and angles of a geometry (Å, degrees) over the molecule's bonds. */
function bondGeometry(m: BuiltMolecule, positions: readonly (readonly number[])[]) {
  const index = new Map(m.molecule.atoms.map((a, i) => [a.id, i]));
  const symbol = (i: number) => m.records.get(m.molecule.atoms[i]!.Z)?.symbol ?? "?";
  const neighbours = m.molecule.atoms.map(() => new Set<number>());
  const bonds = [];
  for (const b of m.molecule.bonds) {
    const i = index.get(b.a);
    const j = index.get(b.b);
    if (i === undefined || j === undefined || i === j) continue;
    neighbours[i]!.add(j);
    neighbours[j]!.add(i);
    bonds.push({ atoms: [i + 1, j + 1], label: `${symbol(i)}${i + 1}–${symbol(j)}${j + 1}`, length_angstrom: round(norm(V(positions[i]!, positions[j]!)), 4) });
  }
  const angles = [];
  for (const [c, set] of neighbours.entries()) {
    const ns = [...set].sort((a, b) => a - b);
    for (let p = 0; p < ns.length; p++) {
      for (let q = p + 1; q < ns.length; q++) {
        const u = V(positions[ns[p]!]!, positions[c]!);
        const w = V(positions[ns[q]!]!, positions[c]!);
        const cos = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (norm(u) * norm(w));
        angles.push({
          atoms: [ns[p]! + 1, c + 1, ns[q]! + 1],
          label: `${symbol(ns[p]!)}${ns[p]! + 1}–${symbol(c)}${c + 1}–${symbol(ns[q]!)}${ns[q]! + 1}`,
          angle_deg: round((Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI, 3),
        });
      }
    }
  }
  return { bonds, angles };
}

function round(v: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

type Orb = { spin: string; index: number; energy_hartree: number } | null | undefined;
const orbitalJson = (o: Orb) => (o ? { spin: o.spin, index: o.index, energy_hartree: o.energy_hartree, energy_eV: o.energy_hartree * HARTREE_IN_EV } : null);

/** A compact, labelled summary of a ComputeResult (ADR 0007). */
export function computeSummary(m: BuiltMolecule, result: Json | null) {
  if (!result) return null;
  const r = result as ComputeResultInput & {
    scf?: { energy_hartree: number; converged?: boolean; s2?: number; s2_ideal?: number; stable?: boolean | null; stable_external?: boolean | null; restricted?: boolean } | null;
    timing_s?: unknown;
  };
  const method = r.method ?? null;
  const geometryAtoms = r.geometry?.atoms;
  const geometryMatches =
    geometryAtoms !== undefined &&
    geometryAtoms.length === m.molecule.atoms.length &&
    geometryAtoms.every((a, i) => a.symbol === (m.records.get(m.molecule.atoms[i]!.Z)?.symbol ?? ""));
  return {
    status: r.status,
    messages: r.messages,
    method,
    tier: method?.tier ?? "B",
    energy: r.scf
      ? {
          total_hartree: r.scf.energy_hartree,
          total_eV: r.scf.energy_hartree * HARTREE_IN_EV,
          converged: r.scf.converged ?? null,
          s2: r.scf.s2 ?? null,
          s2_ideal: r.scf.s2_ideal ?? null,
          stable: r.scf.stable ?? null,
          stable_external: r.scf.stable_external ?? null,
          restricted: r.scf.restricted ?? null,
          label: `SCF total energy, ${method?.label ?? method?.id ?? "compute service"}`,
        }
      : null,
    geometry:
      r.geometry && geometryAtoms
        ? {
            source: `computed, ${method?.label ?? "compute service"}${r.geometry.optimized ? " (optimized)" : " (input geometry, not optimized)"}`,
            unit: "angstrom",
            optimized: r.geometry.optimized ?? false,
            converged: r.geometry.converged ?? null,
            atoms: geometryAtoms.map((a, i) => ({ index: i + 1, symbol: a.symbol, position: a.position })),
            ...(geometryMatches ? bondGeometry(m, geometryAtoms.map((a) => a.position)) : {}),
          }
        : null,
    homo: orbitalJson(r.orbitals?.homo),
    lumo: orbitalJson(r.orbitals?.lumo),
    gap_eV: r.orbitals?.gap_eV ?? null,
    frequencies: r.frequencies
      ? {
          imaginary_count: r.frequencies.imaginary_count,
          wavenumbers_cm1: r.frequencies.wavenumbers_cm1 ?? [],
          note: "Harmonic frequencies; imaginary modes are negative numbers. Minimum/saddle is classified only at a stationary point (stability.minimum).",
        }
      : null,
    ledger: r.ledger ? { ...r.ledger, unit: "kJ/mol", sign: "positive = energy put in; negative = energy released", process: "free neutral ground-state atoms → the molecule, same method throughout" } : null,
    stability: r.stability ?? null,
    // Barrier search (ADR 0010): saddle point, endpoints, barriers and the lifetime class.
    barrier: r.barrier ?? null,
    timing_s: r.timing_s ?? null,
  };
}

function checkJobMatches(m: BuiltMolecule, result: Json | null | undefined, jobId: string): void {
  const atoms = (result as ComputeResultInput | null | undefined)?.geometry?.atoms;
  if (!atoms) return;
  const ours = m.molecule.atoms.map((a) => m.records.get(a.Z)?.symbol ?? "?");
  const theirs = atoms.map((a) => a.symbol);
  if (ours.length !== theirs.length || ours.some((s, i) => s !== theirs[i])) {
    throw new ToolError(
      "job-mismatch",
      `Job ${jobId} computed atoms ${theirs.join(" ")}, but molecule "${m.id}" has atoms ${ours.join(" ")} (order matters).`,
    );
  }
  // Same atoms are not enough: H2+ (doublet) must not attach to neutral H2 (GPT review of Phase 5).
  const input = ((result as { input?: { molecule?: { charge?: unknown; multiplicity?: unknown } } } | null | undefined)?.input?.molecule) ?? {};
  const charge = typeof input.charge === "number" ? input.charge : 0;
  const multiplicity = typeof input.multiplicity === "number" ? input.multiplicity : undefined;
  if (charge !== m.account.charge || (multiplicity !== undefined && multiplicity !== m.account.multiplicity)) {
    throw new ToolError(
      "job-mismatch",
      `Job ${jobId} computed charge ${charge} and multiplicity ${multiplicity ?? "?"}, but molecule "${m.id}" has charge ${m.account.charge} and multiplicity ${m.account.multiplicity}.`,
    );
  }
}

async function attachJob(ctx: ToolContext, m: BuiltMolecule, jobId: string, waitMs: number, signal: AbortSignal | undefined, method?: string, tasks?: { optimize: boolean; frequencies: boolean }) {
  const outcome = await ctx.compute.waitFor(jobId, waitMs, signal);
  const status: JobStatusBody = outcome.status;
  const result = (status.result ?? null) as Json | null;
  checkJobMatches(m, result, jobId);
  const methodId = method ?? ((result?.method as { id?: string } | undefined)?.id ?? "unknown");
  const input = (result?.input ?? {}) as { tasks?: { optimize?: boolean; frequencies?: boolean } };
  // A job that is still running (or failed) is recorded as the latest job, but never replaces an
  // earlier finished result: export keeps using that until a newer job finishes.
  recordJob(m, {
    job_id: jobId,
    method: methodId,
    tasks: tasks ?? { optimize: input.tasks?.optimize ?? false, frequencies: input.tasks?.frequencies ?? false },
    state: status.state,
    result,
    finished: outcome.finished,
  });
  return { outcome, status, result };
}

export const compute = define({
  name: "compute",
  title: "Compute molecule (Tier B / C)",
  description: `Run a quantum-chemical calculation of a built molecule on the local QuantumBlocks compute service (PySCF; QB_COMPUTE_URL, default http://127.0.0.1:8765) and wait for it up to timeout_s. Returns status, total energy, the computed geometry with bond lengths and angles, HOMO and LUMO (hartree and eV), harmonic frequencies, the computed energy ledger and the stability report, each labelled with the method. With "saddle" it runs a barrier search and also returns "barrier" (saddle point, endpoints, barriers, lifetime class). The full result is stored with the molecule for export. If the wait ends first, the job keeps running: call compute again with job_id to keep waiting. If the service is not running, the result says how to start it (${SERVE_COMMAND}).`,
  inputSchema: z.object({
    ...moleculeRefShape,
    method: z.string().default(DEFAULT_METHOD).describe('Method id from the service catalog, e.g. "b3lyp/def2-svp" (default), "hf/def2-svp", "b3lyp/def2-tzvp", "gfn2-xtb" (xTB needs Linux/WSL), and Tier C "b3lyp-x2c/dyall-v2z" (scalar-relativistic, all-electron, every element up to Og); the service lists them at GET /methods'),
    tasks: z
      .object({
        optimize: z.boolean().default(true).describe("Optimize the geometry first (default true)"),
        frequencies: z.boolean().default(false).describe("Harmonic frequencies, needed for minimum/saddle and zero-point energy (default false; slower)"),
      })
      .default({ optimize: true, frequencies: false }),
    saddle: z
      .object({
        start: z.enum(["guess", "mode"]).default("guess").describe('"guess": the molecule is a transition-state guess (for example planar NH3); "mode": optimize to a minimum first, then follow one vibrational mode uphill'),
        mode: z.number().int().min(0).default(0).describe("With start \"mode\": the vibrational mode to follow, 0 = lowest"),
      })
      .optional()
      .describe("Barrier search instead of a plain calculation (ADR 0010): finds a first-order saddle point, verifies it (one imaginary mode, downhill runs to both sides), and returns barriers (ΔE‡, ΔE‡+ZPE, ΔG‡ at 298.15 K) and the Eyring half-life class for each side, valid for this pathway only. tasks are ignored. Several Hessians: slower than a plain calculation."),
    timeout_s: z.number().min(0).max(3600).default(300).describe("How long this call waits for the job, in seconds (default 300). Raise the MCP client's tool timeout to match."),
    time_limit_s: z.number().min(1).max(86400).default(600).describe("Time limit of the job on the service, in seconds (default 600)"),
    job_id: z.string().optional().describe("Keep waiting for (or attach) an existing job of this molecule instead of starting a new one"),
  }),
  readOnly: true,
  idempotent: false,
  async run(ctx, args, options) {
    const m = resolveMolecule(ctx, args);
    const waitMs = args.timeout_s * 1000;
    let jobId = args.job_id;
    if (jobId === undefined) {
      const blocking = m.account.issues.find((i) => i.kind === "multiplicity-parity" || i.kind === "charge-exceeds-valence");
      if (blocking) {
        throw new ToolError(
          "not-computable",
          `Molecule "${m.id}" cannot be sent to the compute service: ${blocking.kind === "multiplicity-parity" ? "the multiplicity does not fit the electron count (parity)" : "a charge exceeds the atom's valence electrons"}. Fix the structure with build_molecule.`,
          { issue: blocking },
        );
      }
      const atoms = m.molecule.atoms.map((a) => {
        const p = m.geometry.positions.get(a.id);
        const record = m.records.get(a.Z)!;
        if (!p || !p.every(Number.isFinite)) throw new ToolError("internal", `No model position for atom ${a.id}.`);
        return { symbol: record.symbol, position: [p[0], p[1], p[2]] };
      });
      const atomMultiplicities: Record<string, number> = {};
      for (const r of m.records.values()) atomMultiplicities[r.symbol] = r.ground_state.multiplicity;
      jobId = await ctx.compute.submit({
        kind: "molecule",
        molecule: { atoms, charge: m.account.charge, multiplicity: m.account.multiplicity },
        method: args.method,
        tasks: { optimize: args.tasks.optimize, frequencies: args.tasks.frequencies, ledger: true },
        atom_multiplicities: atomMultiplicities,
        time_limit_s: args.time_limit_s,
        ...(args.saddle ? { saddle: args.saddle } : {}),
      }, options.signal);
      // Known to the session at once, even if this call is cancelled while it waits.
      m.latestJob = { job_id: jobId, method: args.method, state: "queued", finished: false };
    }
    const { outcome, status, result } = await attachJob(ctx, m, jobId, waitMs, options.signal, args.job_id === undefined ? args.method : undefined, args.job_id === undefined ? args.tasks : undefined);
    const base = {
      molecule_id: m.id,
      job_id: jobId,
      state: status.state,
      finished: outcome.finished,
      waited_s: round(outcome.waited_s, 1),
      service: ctx.compute.baseUrl,
      starting_geometry: "builder VSEPR model geometry (Å)",
    };
    if (!outcome.finished) {
      const progress = Array.isArray(status.progress) ? status.progress.slice(-3) : [];
      const kept = m.compute && m.compute.job_id !== jobId ? ` Until it finishes, export uses the earlier finished job ${m.compute.job_id} (${m.compute.method}).` : "";
      return {
        ...base,
        message: `The job is still ${status.state} after ${round(outcome.waited_s, 1)} s. It keeps running on the service; call compute again with {"molecule_id": "${m.id}", "job_id": "${jobId}"} to keep waiting.${kept}`,
        recent_progress: progress,
        result: null,
      };
    }
    return {
      ...base,
      ...(status.error ? { error: status.error } : {}),
      result: computeSummary(m, result),
    };
  },
});

// ======================================================================= export

const ALL_FORMATS = ["json", "glb", "cube", "svg", "formulas", "xyz", "sdf", "molden"] as const;

/** Grid points per axis of the molecular-orbital cube files (as in the web app). */
const MO_CUBE_SIZE = 40;

export interface WrittenFile {
  readonly name: string;
  readonly path: string;
  readonly bytes: number;
  readonly media_type: string;
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;

function unsafeName(name: string): string | undefined {
  if (!SAFE_NAME.test(name)) return "has characters outside A-Z a-z 0-9 . _ + -";
  return portableNameProblem(name);
}

function errorCode(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

/** Creates `<base>`, `<base>-2`, … (a new directory, never an existing one). */
async function newDirectory(parent: string, base: string, signal?: AbortSignal): Promise<string> {
  for (let k = 1; k < 10000; k++) {
    throwIfCancelled(signal); // also between name-collision retries (GPT review of Phase 5, round 2)
    const name = k === 1 ? base : `${base}-${k}`;
    const path = join(parent, name);
    try {
      await mkdir(path);
      return path;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
  }
  throw new ToolError("export-failed", `Too many existing bundles named ${base} in ${parent}.`);
}

/** Writes `<stem><ext>`, `<stem>-2<ext>`, … with exclusive create (never overwrites). */
async function newFile(parent: string, stem: string, ext: string, content: Uint8Array | string, signal?: AbortSignal): Promise<string> {
  for (let k = 1; k < 10000; k++) {
    throwIfCancelled(signal); // a cancel during an EEXIST retry must not write the next name
    const path = join(parent, `${k === 1 ? stem : `${stem}-${k}`}${ext}`);
    try {
      await writeFile(path, content, { flag: "wx" });
      return path;
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
    }
  }
  throw new ToolError("export-failed", `Too many existing files named ${stem}${ext} in ${parent}.`);
}

function bytesOf(content: string | Uint8Array): number {
  return typeof content === "string" ? Buffer.byteLength(content, "utf8") : content.byteLength;
}

/** Writes a bundle inside outputDir, as a new directory or a new ZIP file. Never overwrites, never deletes. */
/**
 * Writes the bundle. Cancellation (ADR 0008, "a cancelled export writes nothing") is checked after
 * every asynchronous step up to the commit point: the single ZIP write, or the last file of a
 * directory bundle. If the call is cancelled while a directory bundle is being written, the files
 * and the directory that THIS call created are removed again; nothing that existed before is ever
 * touched. (GPT review of Phase 5: cancellation during mkdir used to be ignored.)
 */
export async function writeBundle(
  bundle: Bundle,
  outputDir: string,
  packaging: "directory" | "zip",
  signal?: AbortSignal,
): Promise<{ path: string; files: WrittenFile[] }> {
  for (const f of bundle.files) {
    const problem = unsafeName(f.name);
    if (problem) throw new ToolError("internal", `Unsafe file name in bundle: ${JSON.stringify(f.name)} ${problem}.`);
  }
  const idProblem = unsafeName(bundle.id);
  if (idProblem) throw new ToolError("invalid-input", `Bundle id ${JSON.stringify(bundle.id)} ${idProblem}; it is used as a file name.`);
  throwIfCancelled(signal);
  await mkdir(outputDir, { recursive: true });
  throwIfCancelled(signal);
  if (packaging === "zip") {
    const zip = writeZip(bundle.files.map((f) => ({ name: `${bundle.id}/${f.name}`, content: f.content })));
    throwIfCancelled(signal);
    const path = await newFile(outputDir, bundle.id, ".zip", zip, signal);
    return { path, files: [{ name: relative(outputDir, path), path, bytes: zip.byteLength, media_type: "application/zip" }] };
  }
  const dir = await newDirectory(outputDir, bundle.id, signal);
  const files: WrittenFile[] = [];
  const rollBack = async () => {
    for (const w of files) await unlink(w.path).catch(() => undefined);
    await rmdir(dir).catch(() => undefined); // only removes the directory if it is empty
  };
  for (const f of bundle.files) {
    if (signal?.aborted) {
      await rollBack();
      throwIfCancelled(signal);
    }
    const path = join(dir, f.name);
    if (!isInside(dir, path)) throw new ToolError("internal", `Refusing to write outside ${dir}: ${f.name}`);
    try {
      await writeFile(path, f.content, { flag: "wx" });
    } catch (error) {
      throw new ToolError("export-failed", `Could not write ${path}: ${(error as Error).message}`, { written: files.map((w) => w.path) });
    }
    files.push({ name: f.name, path, bytes: bytesOf(f.content), media_type: f.mediaType });
  }
  return { path: dir, files };
}

interface ComputeFiles {
  molden?: string;
  cubes: { orbital: string; content: string; description: string }[];
  problems: string[];
}

/**
 * Fetches the Molden file and the HOMO/LUMO cubes of the molecule's finished job. Every request is
 * bounded by what is left of the export's time budget, and `signal` (the MCP call) cancels it.
 * After the first timeout, offline service or used-up budget the remaining files are skipped, so a
 * hung service costs at most the budget, not one full request timeout per file. A cancelled call
 * throws ToolError "cancelled".
 */
async function fetchComputeFiles(ctx: ToolContext, m: BuiltMolecule, formats: ReadonlySet<BundleFormat>, signal: AbortSignal | undefined): Promise<ComputeFiles> {
  const out: ComputeFiles = { cubes: [], problems: [] };
  const job = m.compute;
  if (!job?.result || job.state !== "done") return out;
  const result = job.result as ComputeResultInput;
  const label = `${result.method?.label ?? result.method?.id ?? job.method}, Tier ${result.method?.tier ?? "B"}`;
  const tasks: { file: string; run: (timeoutMs: number) => Promise<void> }[] = [];
  if (formats.has("molden") && result.orbitals) {
    tasks.push({
      file: "Molden file",
      run: async (timeoutMs) => {
        out.molden = await ctx.compute.molden(job.job_id, { timeoutMs, signal });
      },
    });
  }
  if (formats.has("cube")) {
    for (const [orbital, ref] of [
      ["HOMO", result.orbitals?.homo],
      ["LUMO", result.orbitals?.lumo],
    ] as const) {
      if (!ref) continue;
      tasks.push({
        file: `${orbital} cube`,
        run: async (timeoutMs) => {
          const content = await ctx.compute.cube(job.job_id, { index: ref.index, spin: ref.spin, size: MO_CUBE_SIZE }, { timeoutMs, signal });
          out.cubes.push({
            orbital,
            content,
            description:
              `Molecular orbital ${orbital} (${ref.spin} spin, 0-based index ${ref.index}, ε = ${ref.energy_hartree} hartree = ${(ref.energy_hartree * HARTREE_IN_EV).toFixed(3)} eV) ` +
              `from the compute service (${label}); ${MO_CUBE_SIZE}³ grid, bohr, ψ in bohr^-3/2.`,
          });
        },
      });
    }
  }
  const deadline = Date.now() + ctx.exportFetchBudgetMs;
  for (const [k, task] of tasks.entries()) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      out.problems.push(`skipped ${tasks.slice(k).map((t) => t.file).join(", ")}: the time budget of ${ctx.exportFetchBudgetMs / 1000} s for compute-service files is used up.`);
      break;
    }
    try {
      await task.run(Math.min(remaining, ComputeService.FILE_TIMEOUT_MS));
    } catch (error) {
      if (error instanceof ToolError && error.code === "cancelled") throw error;
      const message = error instanceof Error ? error.message : String(error);
      out.problems.push(`${task.file}: ${message}`);
      if (error instanceof ToolError && (error.code === "service-offline" || error.code === "compute-timeout")) {
        const rest = tasks.slice(k + 1).map((t) => t.file);
        if (rest.length > 0) out.problems.push(`skipped ${rest.join(", ")} after that ${error.code === "service-offline" ? "connection failure" : "timeout"}.`);
        break;
      }
    }
  }
  out.cubes.sort((a, b) => a.orbital.localeCompare(b.orbital));
  return out;
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ToolError("cancelled", "The export was cancelled; nothing was written.");
}

export const exportTool = define({
  name: "export",
  title: "Export bundle",
  description:
    "Write an AI-readable bundle (SPEC §4.7) for an element (symbol) or a molecule (molecule_id or inline molecule): README.md first, then JSON (schema quantumblocks/export/1), GLB, cube, SVG glyphs, formulas.json, and for molecules XYZ, SDF and (after compute) Molden and HOMO/LUMO cubes. Files are written only inside output_dir (default ./quantumblocks-exports, relative to the server's working directory) as a new directory <id>/ or a new <id>.zip; an existing name gets a numbered suffix (-2, -3, …). Nothing is overwritten or deleted. Returns the absolute paths.",
  inputSchema: z.object({
    target: z.string().optional().describe("Element symbol (e.g. \"O\") or the id of a molecule built in this session"),
    kind: z.enum(["element", "molecule"]).optional().describe("What `target` names, when it could be both"),
    ...moleculeRefShape,
    job_id: z.string().optional().describe("Attach this finished compute job to the molecule before exporting (e.g. a job started by the CLI)"),
    formats: z.array(z.enum(ALL_FORMATS)).min(1).optional().describe(`Formats to include (README.md is always included). Element: ${ELEMENT_FORMATS.join(", ")}. Molecule: ${MOLECULE_FORMATS.join(", ")}. Default: all that apply.`),
    output_dir: z.string().optional().describe("Output directory (created if missing); relative paths resolve against the server's working directory"),
    packaging: z.enum(["directory", "zip"]).default("directory").describe('"directory" (default) or "zip" (stored entries, one <id>/ folder inside)'),
    geometry: z.enum(["builder", "computed"]).optional().describe("Molecule coordinates for XYZ, SDF, GLB and JSON: builder model or computed (default: computed when a result exists)"),
    orbitals: z.array(z.string()).optional().describe('Element bundles: orbital labels for GLB and cube, e.g. ["2p_x", "2p_y"] (default: the occupied valence orbitals)'),
  }),
  readOnly: false,
  idempotent: false,
  async run(ctx, args, options) {
    const elementWanted = args.kind === "element";
    const hasMoleculeRef = args.molecule_id !== undefined || args.molecule !== undefined;
    if (args.target !== undefined && hasMoleculeRef) throw new ToolError("invalid-input", "Give either `target` or `molecule_id`/`molecule`, not both.");

    let kind: "element" | "molecule";
    let m: BuiltMolecule | undefined;
    let record: ElementRecord | undefined;
    if (hasMoleculeRef) {
      if (elementWanted) throw new ToolError("invalid-input", '`kind: "element"` cannot be used with `molecule_id`/`molecule`.');
      kind = "molecule";
      m = resolveMolecule(ctx, args);
    } else if (args.target !== undefined) {
      const isMolecule = ctx.molecules.ids().has(args.target);
      let isElement = false;
      try {
        ctx.data.entry(args.target);
        isElement = true;
      } catch {
        isElement = false;
      }
      if (args.kind === undefined && isMolecule && isElement) {
        throw new ToolError("ambiguous-target", `"${args.target}" is both an element and a molecule id in this session; add kind "element" or "molecule".`);
      }
      kind = args.kind ?? (isMolecule ? "molecule" : "element");
      if (kind === "molecule") m = ctx.molecules.get(args.target);
      else record = ctx.data.record(args.target);
    } else {
      throw new ToolError("invalid-input", "Give `target` (element symbol or molecule id), `molecule_id` or an inline `molecule`.");
    }

    const outputDir = resolve(ctx.cwd, args.output_dir ?? ctx.defaultExportDir);
    const warnings: string[] = [];
    let bundle: Bundle;
    let computeInfo: Json | null = null;

    if (kind === "element") {
      if (args.job_id !== undefined || args.geometry !== undefined) throw new ToolError("invalid-input", "`job_id` and `geometry` apply to molecule bundles only.");
      const formats = (args.formats ?? ELEMENT_FORMATS).filter((f) => {
        const ok = ELEMENT_FORMATS.includes(f);
        if (!ok) warnings.push(`Format "${f}" does not apply to element bundles and was skipped.`);
        return ok;
      });
      if (formats.length === 0 && args.formats) throw new ToolError("invalid-input", `None of the formats apply to an element bundle (${ELEMENT_FORMATS.join(", ")}).`);
      bundle = elementBundle(record!, { formats, sources: ctx.data.sources(), ...(args.orbitals ? { orbitals: args.orbitals } : {}) });
    } else {
      if (args.orbitals !== undefined) throw new ToolError("invalid-input", "`orbitals` applies to element bundles only; molecule bundles take the HOMO and LUMO cubes from the compute result.");
      if (args.job_id !== undefined) {
        const { outcome } = await attachJob(ctx, m!, args.job_id, 0, options.signal);
        if (!outcome.finished || outcome.status.state !== "done") warnings.push(`Job ${args.job_id} is ${outcome.status.state}; its result is not included.`);
      }
      const hasResult = m!.compute?.result != null && m!.compute.state === "done";
      const latest = m!.latestJob;
      if (latest && latest.job_id !== m!.compute?.job_id) {
        warnings.push(
          hasResult
            ? `The latest compute job ${latest.job_id} (${latest.method}) is ${latest.state}; the bundle uses the earlier finished job ${m!.compute!.job_id} (${m!.compute!.method}).`
            : `The compute job ${latest.job_id} is ${latest.state}; computed values are not included.`,
        );
      }
      let formats = (args.formats ?? MOLECULE_FORMATS).slice();
      if (!hasResult) {
        const skipped = formats.filter((f) => f === "cube" || f === "molden");
        if (skipped.length > 0 && args.formats) warnings.push(`${skipped.join(" and ")} need a finished compute job (run compute first); skipped.`);
        formats = formats.filter((f) => f !== "cube" && f !== "molden");
      }
      const files = hasResult ? await fetchComputeFiles(ctx, m!, new Set(formats), options.signal) : { cubes: [], problems: [] as string[] };
      for (const p of files.problems) warnings.push(`Compute-service file not included: ${p}`);
      const result = hasResult ? (m!.compute!.result as ComputeResultInput) : undefined;
      if (args.geometry === "computed" && !result?.geometry) throw new ToolError("invalid-input", '`geometry: "computed"` needs a finished compute result with a geometry; run compute first.');
      bundle = moleculeBundle(
        {
          id: m!.id,
          title: m!.title,
          molecule: m!.molecule,
          elements: [...m!.records.values()],
          account: m!.account,
          geometry: m!.geometry,
          ledger: m!.ledger,
          ...(result ? { compute: result } : {}),
          ...(args.geometry ? { geometrySource: args.geometry } : {}),
          ...(files.cubes.length > 0 ? { cubes: files.cubes } : {}),
          ...("molden" in files && files.molden !== undefined ? { molden: files.molden } : {}),
          caveats: m!.caveats,
        },
        { formats, sources: ctx.data.sources() },
      );
      computeInfo = hasResult ? { job_id: m!.compute!.job_id, method: m!.compute!.method, state: m!.compute!.state } : null;
    }

    // A call that the client cancelled (or gave up on) must not leave a bundle behind later.
    throwIfCancelled(options.signal);
    const written = await writeBundle(bundle, outputDir, args.packaging, options.signal);
    return {
      kind,
      id: bundle.id,
      packaging: args.packaging,
      output_dir: outputDir,
      path: written.path,
      read_first: args.packaging === "directory" ? join(written.path, "README.md") : `${written.path} → ${bundle.id}/README.md`,
      files: written.files,
      ...(kind === "molecule" ? { compute: computeInfo } : {}),
      warnings,
    };
  },
});

// ======================================================================= registry

export const TOOLS = [listElements, getElement, getOrbital, getGlyph, buildMoleculeTool, compute, exportTool] as const;

export type AnyTool = (typeof TOOLS)[number];

export function findTool(name: string): AnyTool | undefined {
  return TOOLS.find((t) => t.name === name);
}

/** Validates raw arguments with the tool's schema and runs it. Throws ToolError on bad input. */
export async function runTool(ctx: ToolContext, tool: AnyTool, rawArgs: unknown, options: CallOptions = {}): Promise<Json> {
  const parsed = tool.inputSchema.safeParse(rawArgs ?? {});
  if (!parsed.success) {
    throw new ToolError("invalid-input", `Invalid arguments for ${tool.name}: ${z.prettifyError(parsed.error)}`);
  }
  return (tool.run as (c: ToolContext, a: unknown, o: CallOptions) => Promise<Json>)(ctx, parsed.data, options);
}


