/**
 * Builds molecules with the same core functions as the browser builder (ADR 0006): Lewis
 * accounting, VSEPR geometry and the table-based energy ledger. Built molecules are kept in
 * memory for the session (MCP server process); nothing is written to disk.
 *
 * The adapters below mirror apps/web/src/builder/chemistry.ts and bondLength.ts, so the MCP
 * server and the web app give the same accounting, geometry and ledger for the same input.
 */

import {
  accountMolecule,
  buildGeometry,
  energyLedger,
  molecularFormula,
  moleculeFromTemplate,
  proposeBonds,
  TEMPLATES,
  type AtomInfo,
  type ElementRecord,
  type EnergyLedger,
  type LedgerTables,
  type Molecule,
  type MoleculeAccount,
  type MoleculeBond,
  type MoleculeGeometry,
} from "@quantumblocks/core";
import type { DataStore } from "./data.ts";
import { ToolError } from "./errors.ts";

/** Fallback covalent radius (Å) when an element has none tabulated (as in the web app). */
const FALLBACK_RADIUS = 1.2;

/**
 * English text of the template caveats (apps/web/src/locales/en.json, builder.caveat.*).
 * Keep in sync when a template caveat changes.
 */
export const TEMPLATE_CAVEATS: Readonly<Record<string, string>> = {
  o2Triplet:
    "The real ground state of O₂ is a triplet (two unpaired electrons), but the Lewis structure with a double bond is a singlet. This is a limit of the model. Drawn with a single bond, each O carries one unpaired electron, giving a triplet.",
  benzeneKekule:
    "Benzene's π electrons are spread over the whole ring (delocalized). Shown here is one structure with alternating single and double bonds (Kekulé form).",
  methylPlanar: "The methyl radical CH₃• is planar in reality; this model counts the unpaired electron as a domain, so it comes out pyramidal.",
};

export const MOLECULE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/** Windows device names, reserved with or without an extension ("NUL", "con.json"). */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * Why `name` is not a portable file or directory name, or undefined when it is. Win32 strips a
 * trailing dot or space (so "h2." cannot be opened by ordinary Windows tools), and the device names
 * CON, PRN, AUX, NUL, COM0–9 and LPT0–9 are reserved, also with an extension.
 */
export function portableNameProblem(name: string): string | undefined {
  if (/[. ]$/.test(name)) return "must not end in a dot or a space";
  const stem = name.split(".")[0] ?? name;
  if (WINDOWS_RESERVED.test(stem)) return "is (or starts with) a reserved device name on Windows";
  return undefined;
}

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

export function ledgerTables(data: DataStore, records: ReadonlyMap<number, ElementRecord>): LedgerTables {
  const bondTable = new Map(data.thermochemistry().bond_energies.map((b) => [`${b.a}|${b.b}|${b.order}`, b]));
  return {
    ionizationEnergies: (Z) =>
      records
        .get(Z)
        ?.energies.ionization_eV.slice()
        .sort((a, b) => a.stage - b.stage)
        .map((e) => e.value),
    electronAffinity: (Z) => records.get(Z)?.energies.electron_affinity_eV?.value,
    bondEnergy: (a, b, order) => bondTable.get(`${a}|${b}|${order}`),
  };
}

/** Pyykkö covalent radius in Å for a bond order; double/triple fall back to single, then 1.2 Å. */
export function radiusFor(record: ElementRecord | undefined, order: number): number {
  const r = record?.covalent_radius_pm;
  const value = order === 3 ? (r?.triple ?? r?.single) : order === 2 ? (r?.double ?? r?.single) : r?.single;
  return value !== undefined && value !== null ? value / 100 : FALLBACK_RADIUS;
}

export interface MoleculeSpec {
  readonly template?: string | undefined;
  readonly atoms?: readonly { readonly symbol: string; readonly charge?: number | undefined }[] | undefined;
  readonly bonds?: readonly { readonly atoms: readonly [number, number]; readonly order?: 1 | 2 | 3 | undefined; readonly dative?: boolean | undefined }[] | undefined;
  readonly propose_bonds?: boolean | undefined;
  readonly charge?: number | undefined;
  readonly multiplicity?: number | undefined;
  readonly id?: string | undefined;
  readonly title?: string | undefined;
}

export interface StoredCompute {
  readonly job_id: string;
  readonly method: string;
  readonly tasks: { readonly optimize: boolean; readonly frequencies: boolean };
  readonly state: string;
  readonly result: Record<string, unknown> | null;
  readonly finished: boolean;
}

/** The most recent compute job attached to a molecule, in any state. */
export interface JobRecord {
  readonly job_id: string;
  readonly method: string;
  readonly state: string;
  readonly finished: boolean;
}

export interface BuiltMolecule {
  readonly id: string;
  readonly title: string;
  readonly formula: string;
  readonly spec: MoleculeSpec;
  readonly molecule: Molecule;
  readonly records: ReadonlyMap<number, ElementRecord>;
  readonly account: MoleculeAccount;
  readonly geometry: MoleculeGeometry;
  readonly ledger: EnergyLedger;
  readonly caveats: readonly string[];
  /**
   * The result that export uses: the most recently attached job that finished with state "done"
   * and a result. A job that is still running, or that failed, never replaces it.
   */
  compute?: StoredCompute;
  /** The most recently attached job, in any state (it may differ from `compute`). */
  latestJob?: JobRecord;
}

/** Records a job on the molecule; only a finished job with a result replaces `compute`. */
export function recordJob(m: BuiltMolecule, job: StoredCompute): void {
  m.latestJob = { job_id: job.job_id, method: job.method, state: job.state, finished: job.finished };
  if (job.finished && job.state === "done" && job.result) m.compute = job;
}

function chargeSuffix(charge: number): string {
  if (charge === 0) return "";
  if (charge === 1) return "+";
  if (charge === -1) return "-";
  return charge > 0 ? `+${charge}` : String(charge);
}

/** Builds a molecule from a spec. Never refuses an unusual structure; only malformed input fails. */
export function buildMolecule(data: DataStore, spec: MoleculeSpec, takenIds: ReadonlySet<string> = new Set()): BuiltMolecule {
  let molecule: Molecule;
  const caveats: string[] = [];
  if (spec.template !== undefined) {
    if (spec.atoms !== undefined || spec.bonds !== undefined) throw new ToolError("invalid-input", "Give either `template` or `atoms`/`bonds`, not both.");
    const template = TEMPLATES.find((t) => t.id.toLowerCase() === spec.template!.trim().toLowerCase());
    if (!template) throw new ToolError("unknown-template", `Unknown template "${spec.template}". Templates: ${TEMPLATES.map((t) => t.id).join(", ")}.`);
    const built = moleculeFromTemplate(template, (s) => data.entry(s).Z, "a");
    if (!built) throw new ToolError("internal", `Template ${template.id} has an unknown element.`);
    // Template atom ids are a0…; renumber to a1… so ids match the 1-based indices used everywhere else.
    const rename = new Map(built.atoms.map((a, i) => [a.id, `a${i + 1}`]));
    molecule = {
      atoms: built.atoms.map((a) => ({ ...a, id: rename.get(a.id)! })),
      bonds: built.bonds.map((b, i) => ({ ...b, id: `b${i + 1}`, a: rename.get(b.a)!, b: rename.get(b.b)! })),
    };
    if (template.caveat) caveats.push(TEMPLATE_CAVEATS[template.caveat] ?? template.caveat);
  } else {
    const atoms = spec.atoms ?? [];
    if (atoms.length === 0) throw new ToolError("invalid-input", "Give at least one atom (or a `template`).");
    const molAtoms = atoms.map((a, i) => {
      let Z: number;
      try {
        Z = data.entry(a.symbol).Z;
      } catch (error) {
        throw new ToolError("unknown-element", `Atom ${i + 1}: ${(error as Error).message}`);
      }
      return { id: `a${i + 1}`, Z, charge: a.charge ?? 0 };
    });
    const bonds: MoleculeBond[] = (spec.bonds ?? []).map((b, i) => {
      const [p, q] = b.atoms;
      for (const k of [p, q]) {
        if (!Number.isInteger(k) || k < 1 || k > molAtoms.length) throw new ToolError("invalid-input", `Bond ${i + 1}: atom index ${k} is not between 1 and ${molAtoms.length} (indices are 1-based).`);
      }
      if (b.dative && (b.order ?? 1) !== 1) throw new ToolError("invalid-input", `Bond ${i + 1}: a dative bond has order 1.`);
      return { id: `b${i + 1}`, a: `a${p}`, b: `a${q}`, order: b.order ?? 1, ...(b.dative ? { dative: true } : {}) };
    });
    molecule = { atoms: molAtoms, bonds };
  }

  const records = new Map<number, ElementRecord>();
  for (const atom of molecule.atoms) if (!records.has(atom.Z)) records.set(atom.Z, data.record(atom.Z));
  const infoByZ = new Map([...records.values()].map((r) => [r.Z, atomInfo(r)]));
  const infoOf = (Z: number) => infoByZ.get(Z);

  if (spec.propose_bonds) {
    if (molecule.bonds.length > 0) throw new ToolError("invalid-input", "`propose_bonds` needs an empty bond list.");
    molecule = { ...molecule, bonds: proposeBonds(molecule, infoOf).map((b, i) => ({ ...b, id: `b${i + 1}` })) };
  }
  if (spec.multiplicity !== undefined) molecule = { ...molecule, multiplicity: spec.multiplicity };

  const account = accountMolecule(molecule, infoOf);
  if (spec.charge !== undefined && spec.charge !== account.charge) {
    throw new ToolError(
      "charge-mismatch",
      `The atom charges add up to ${account.charge}, but charge ${spec.charge} was given. Charges are placed on atoms (atoms[k].charge); \`charge\` only checks their sum.`,
    );
  }
  const geometry = buildGeometry(molecule, account.atoms, infoOf, (a, b, order) => radiusFor(records.get(a), order) + radiusFor(records.get(b), order));
  const ledger = energyLedger(molecule, infoOf, ledgerTables(data, records));
  const formula = molecularFormula(molecule, (Z) => records.get(Z)?.symbol ?? `Z${Z}`);

  let id: string;
  if (spec.id !== undefined) {
    if (!MOLECULE_ID_PATTERN.test(spec.id)) throw new ToolError("invalid-input", `Molecule id "${spec.id}" must match ${MOLECULE_ID_PATTERN} (it becomes a file name).`);
    const problem = portableNameProblem(spec.id);
    if (problem) throw new ToolError("invalid-input", `Molecule id "${spec.id}" ${problem} (it becomes a file name).`);
    if (takenIds.has(spec.id)) throw new ToolError("duplicate-id", `A molecule with id "${spec.id}" already exists in this session.`);
    id = spec.id;
  } else {
    let stem = `${formula}${chargeSuffix(account.charge)}`.slice(0, 56);
    if (!MOLECULE_ID_PATTERN.test(stem) || portableNameProblem(stem)) stem = `mol-${stem.replace(/[^A-Za-z0-9._+-]/g, "_")}`.slice(0, 56).replace(/[. ]+$/, "");
    id = stem;
    for (let k = 2; takenIds.has(id); k++) id = `${stem}-${k}`;
  }
  return { id, title: spec.title ?? `${formula}${chargeSuffix(account.charge)}`, formula, spec, molecule, records, account, geometry, ledger, caveats };
}

const LEWIS_NOTE =
  "Accounting is the builder's Lewis model with Hund's rule on each atom (ADR 0006), a counting model; geometry is a VSEPR model (ideal polyhedron angles, not optimized); the ledger is a table estimate from average bond energies (NASA Glenn derived), not a quantum-chemical result.";

/** JSON summary of a built molecule (the build_molecule result). */
export function moleculeSummary(m: BuiltMolecule) {
  const index = new Map(m.molecule.atoms.map((a, i) => [a.id, i + 1]));
  const accountOf = new Map(m.account.atoms.map((a) => [a.id, a]));
  const symbolOf = (Z: number) => m.records.get(Z)?.symbol ?? `Z${Z}`;
  return {
    molecule_id: m.id,
    title: m.title,
    formula: m.formula,
    charge: m.account.charge,
    multiplicity: m.account.multiplicity,
    multiplicity_source: m.account.multiplicitySource,
    unpaired_electrons: m.account.unpairedElectrons,
    total_electrons: m.account.totalElectrons,
    total_valence_electrons: m.account.totalValenceElectrons,
    atoms: m.molecule.atoms.map((atom, i) => {
      const acc = accountOf.get(atom.id);
      const p = m.geometry.positions.get(atom.id);
      return {
        index: i + 1,
        id: atom.id,
        symbol: symbolOf(atom.Z),
        Z: atom.Z,
        charge: atom.charge,
        formal_charge: acc?.formalCharge ?? null,
        lone_pairs: acc?.lonePairs ?? null,
        unpaired_electrons: acc?.unpaired ?? null,
        empty_slots: acc?.emptySlots ?? null,
        electron_count: acc?.electronCount ?? null,
        shell_target: acc?.target ?? null,
        shell_status: acc?.status ?? null,
        position_angstrom: p ? [p[0], p[1], p[2]] : null,
      };
    }),
    bonds: m.molecule.bonds.map((b) => ({ id: b.id, atoms: [index.get(b.a) ?? null, index.get(b.b) ?? null], order: b.order, dative: b.dative ?? false })),
    vsepr: m.geometry.centers.map((c) => ({ atom: c.id, index: index.get(c.id) ?? null, symbol: symbolOf(m.molecule.atoms[(index.get(c.id) ?? 1) - 1]!.Z), shape: c.shape, domains: c.domains, ideal_angles_deg: c.idealAngles })),
    geometry: {
      source: "builder VSEPR model geometry (estimate, not optimized)",
      unit: "angstrom",
      residual: m.geometry.residual,
      quality: m.geometry.quality,
    },
    ledger_table: {
      method: "Table estimate (average bond energies, ionization energies, electron affinities); not a quantum-chemical calculation",
      process: "free neutral atoms in their ground states (gas, 0 K) → the molecule as built",
      unit: "kJ/mol",
      sign: "positive = energy put in; negative = energy released",
      entries: m.ledger.entries,
      total_kJ: m.ledger.total_kJ,
      energy_in_kJ: m.ledger.energyIn_kJ,
      energy_out_kJ: m.ledger.energyOut_kJ,
      complete: m.ledger.complete,
      not_estimated: m.ledger.notEstimated,
    },
    issues: m.account.issues,
    caveats: m.caveats,
    accounting: m.account,
    notes: [LEWIS_NOTE],
    computed: m.compute ? { job_id: m.compute.job_id, method: m.compute.method, state: m.compute.state } : null,
    latest_job: m.latestJob ?? null,
  };
}

export class MoleculeStore {
  private readonly molecules = new Map<string, BuiltMolecule>();

  ids(): ReadonlySet<string> {
    return new Set(this.molecules.keys());
  }

  add(m: BuiltMolecule): void {
    this.molecules.set(m.id, m);
  }

  get(id: string): BuiltMolecule {
    const m = this.molecules.get(id);
    if (!m) {
      const known = [...this.molecules.keys()];
      throw new ToolError(
        "unknown-molecule",
        `No molecule "${id}" in this session. ${known.length > 0 ? `Known ids: ${known.join(", ")}.` : "Build one with build_molecule first."} Molecules live only as long as the server process.`,
      );
    }
    return m;
  }
}
