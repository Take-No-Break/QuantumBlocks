// Builds JobRequests (ADR 0007) from the builder state and the element data.
import type { ElementRecord, Molecule, MoleculeAccount } from "@quantumblocks/core";
import type { JobRequest, JobSaddle, JobTasks, MethodInfo, Vec3 } from "./types.js";

export const DEFAULT_METHOD = "b3lyp/def2-svp";
export const DEFAULT_TIME_LIMIT_S = 600;
/** Elements covered by the def2 basis sets (ADR 0007). */
export const DEF2_MAX_Z = 86;

export type MoleculeRequestProblem = "empty" | "missing-record" | "missing-position" | "multiplicity-parity" | "charge-exceeds-valence";

export interface MoleculeRequestInput {
  readonly molecule: Molecule;
  /** Positions in Å by atom id (the VSEPR geometry). */
  readonly positions: ReadonlyMap<string, Vec3> | undefined;
  readonly account: Pick<MoleculeAccount, "charge" | "multiplicity" | "issues"> | undefined;
  readonly records: ReadonlyMap<number, Pick<ElementRecord, "symbol" | "ground_state">>;
  readonly method: string;
  readonly tasks: Pick<JobTasks, "optimize" | "frequencies">;
  readonly timeLimitS?: number;
  /** Barrier search instead of a plain calculation (ADR 0010). */
  readonly saddle?: JobSaddle;
}

export type MoleculeRequestResult =
  | { readonly ok: true; readonly request: JobRequest; readonly atomIds: readonly string[] }
  | { readonly ok: false; readonly problem: MoleculeRequestProblem };

/**
 * Atoms in builder order with their VSEPR positions, the total charge and multiplicity from the
 * accounting, and each element's ground-state multiplicity for the ledger's free atoms.
 * `atomIds` keeps the order so computed positions (keyed by atom order) map back to builder atoms.
 */
export function buildMoleculeRequest(input: MoleculeRequestInput): MoleculeRequestResult {
  const { molecule, positions, account, records } = input;
  if (molecule.atoms.length === 0) return { ok: false, problem: "empty" };
  if (!account) return { ok: false, problem: "missing-record" };
  if (account.issues.some((i) => i.kind === "multiplicity-parity")) return { ok: false, problem: "multiplicity-parity" };
  if (account.issues.some((i) => i.kind === "charge-exceeds-valence")) return { ok: false, problem: "charge-exceeds-valence" };
  const atoms = [];
  const atomMultiplicities: Record<string, number> = {};
  for (const atom of molecule.atoms) {
    const record = records.get(atom.Z);
    if (!record) return { ok: false, problem: "missing-record" };
    const position = positions?.get(atom.id);
    if (!position || !position.every(Number.isFinite)) return { ok: false, problem: "missing-position" };
    atoms.push({ symbol: record.symbol, position: [position[0], position[1], position[2]] as Vec3 });
    atomMultiplicities[record.symbol] = record.ground_state.multiplicity;
  }
  return {
    ok: true,
    atomIds: molecule.atoms.map((a) => a.id),
    request: {
      kind: "molecule",
      molecule: { atoms, charge: account.charge, multiplicity: account.multiplicity },
      method: input.method,
      tasks: { optimize: input.tasks.optimize, frequencies: input.tasks.frequencies, ledger: true },
      atom_multiplicities: atomMultiplicities,
      time_limit_s: input.timeLimitS ?? DEFAULT_TIME_LIMIT_S,
      ...(input.saddle && molecule.atoms.length >= 2 ? { saddle: input.saddle } : {}),
    },
  };
}

/** A free neutral atom in its ground state (Tier B atomic orbitals). */
export function buildAtomRequest(record: Pick<ElementRecord, "symbol" | "ground_state">, method: string, timeLimitS = DEFAULT_TIME_LIMIT_S): JobRequest {
  const multiplicity = record.ground_state.multiplicity;
  return {
    kind: "atom",
    molecule: { atoms: [{ symbol: record.symbol, position: [0, 0, 0] }], charge: 0, multiplicity },
    method,
    tasks: { optimize: false, frequencies: false, ledger: false },
    atom_multiplicities: { [record.symbol]: multiplicity },
    time_limit_s: timeLimitS,
  };
}

/** Why a method cannot run for these atomic numbers, or undefined when it can. */
export function methodProblem(method: MethodInfo | undefined, zs: readonly number[]): { reason: "unknown" | "unavailable" | "element"; detail?: string } | undefined {
  if (!method) return { reason: "unknown" };
  if (!method.available) return { reason: "unavailable", ...(method.reason ? { detail: method.reason } : {}) };
  const maxZ = method.max_z ?? DEF2_MAX_Z;
  const supported = method.supported_z ? new Set(method.supported_z) : undefined;
  const outside = [...new Set(zs.filter((z) => z > maxZ || (supported !== undefined && !supported.has(z))))].sort((a, b) => a - b);
  if (outside.length > 0) return { reason: "element", detail: outside.map((z) => `Z = ${z}`).join(", ") };
  return undefined;
}
