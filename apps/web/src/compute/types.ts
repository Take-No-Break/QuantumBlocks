// Types of the compute service API (docs/decisions/0007-compute-service.md).
// The ComputeResult and JobRequest shapes follow the ADR exactly; every result section is optional
// because partial results are allowed ("Every section is optional"). Placeholder results of
// cancelled, timed-out or crashed jobs carry only schema, status, messages, program and input.
// Results are passed through normalizeResult (result.ts) before the views see them.

export type Vec3 = readonly [number, number, number];

export interface JobAtom {
  readonly symbol: string;
  /** Å */
  readonly position: Vec3;
}

export interface JobTasks {
  readonly optimize: boolean;
  readonly frequencies: boolean;
  readonly ledger: boolean;
}

/** Barrier search (ADR 0010). "guess": the molecule is a transition-state guess; "mode": optimize,
 * then follow vibrational mode `mode` (0 = lowest) uphill. */
export interface JobSaddle {
  readonly start: "guess" | "mode";
  readonly mode: number;
}

export interface JobRequest {
  readonly kind: "molecule" | "atom";
  readonly molecule: {
    readonly atoms: readonly JobAtom[];
    readonly charge: number;
    readonly multiplicity: number;
  };
  readonly method: string;
  readonly tasks: JobTasks;
  /** Ground-state multiplicity of each element, from data/elements (the ledger needs it). */
  readonly atom_multiplicities: Readonly<Record<string, number>>;
  readonly time_limit_s: number;
  readonly saddle?: JobSaddle;
}

export interface LifetimeSummary {
  readonly half_life_s: number | null;
  readonly half_life_range_s: readonly [number, number] | null;
  readonly class: { readonly decade: number | null; readonly band: string } | null;
  readonly uncertainty_factor: number;
  readonly warning: string;
}

export interface BarrierValues {
  readonly electronic_kj_per_mol: number | null;
  readonly electronic_zpe_kj_per_mol: number | null;
  readonly gibbs_kj_per_mol: number | null;
  readonly lifetime: LifetimeSummary | null;
}

export interface BarrierEndpoint {
  readonly side: string;
  readonly converged: boolean;
  readonly dissociated: boolean;
  readonly imaginary_count: number | null;
  readonly bonds_only_here: readonly string[];
  readonly same_as_start: boolean | null;
  readonly barrier: BarrierValues | null;
}

/** `barrier` section of a barrier-search result (ADR 0010). */
export interface BarrierResult {
  readonly start: "guess" | "mode";
  readonly followed_mode: { readonly index: number; readonly wavenumber_cm1: number } | null;
  readonly search: { readonly converged: boolean; readonly steps: number; readonly stop_reason: string | null } | null;
  readonly transition_state: { readonly imaginary_count: number; readonly imaginary_wavenumber_cm1: number | null } | null;
  readonly endpoints: readonly BarrierEndpoint[];
  readonly lifetime: LifetimeSummary | null;
  readonly from_start?: BarrierValues;
  readonly verified: boolean;
  readonly issues: readonly string[];
}

export type ResultStatus =
  | "ok"
  | "scf-not-converged"
  | "optimization-not-converged"
  | "dissociated"
  | "unsupported-element"
  | "failed"
  | "timeout"
  | "cancelled";

export type Spin = "alpha" | "beta";

export interface OrbitalChannel {
  readonly spin: Spin;
  readonly energies_hartree: readonly number[];
  readonly occupations: readonly number[];
  readonly labels: readonly string[];
}

export interface OrbitalRef {
  readonly spin: Spin;
  readonly index: number;
  readonly energy_hartree: number;
}

export interface LedgerEntry {
  readonly kind: "electronic" | "zero-point" | "thermal-298" | string;
  readonly value_kJ: number;
  readonly detail: string;
}

export interface ComputeResult {
  readonly schema: "quantumblocks/compute-result/1";
  readonly status: ResultStatus;
  readonly messages: readonly string[];
  readonly method?: { readonly id: string; readonly label: string; readonly tier: string; readonly citations: readonly unknown[] };
  readonly program?: Readonly<Record<string, string>>;
  readonly input?: unknown;
  readonly geometry?: {
    readonly atoms: readonly JobAtom[];
    readonly optimized: boolean;
    readonly converged: boolean;
    readonly steps: number;
    readonly fragments_initial: number;
    readonly fragments_final: number;
    readonly trajectory_energies_hartree: readonly number[];
  };
  readonly scf?: {
    readonly energy_hartree: number;
    readonly converged: boolean;
    readonly cycles: number;
    readonly s2: number;
    readonly s2_ideal: number;
    readonly stable: boolean | null;
    readonly restricted: boolean;
  };
  readonly orbitals?: {
    readonly channels: readonly OrbitalChannel[];
    readonly homo?: OrbitalRef | null;
    readonly lumo?: OrbitalRef | null;
    readonly gap_eV?: number | null;
  };
  readonly frequencies?: {
    readonly wavenumbers_cm1: readonly number[];
    readonly imaginary_count: number;
    readonly zpe_hartree: number;
    readonly thermal_enthalpy_correction_hartree: number;
  };
  readonly ledger?: {
    readonly entries: readonly LedgerEntry[];
    readonly total_kJ: number;
    readonly closure_error_kJ: number;
    readonly atoms: readonly { readonly symbol: string; readonly multiplicity: number; readonly energy_hartree: number }[];
  };
  readonly stability?: {
    /** null: not computed (for example a single point without a ledger). */
    readonly bound: boolean | null;
    readonly survives_optimization: boolean | null;
    readonly minimum: "minimum" | "saddle" | "not-computed";
    readonly imaginary_count: number;
    readonly gap_eV?: number | null;
    readonly warnings: readonly string[];
  };
  readonly barrier?: BarrierResult;
  readonly timing_s?: Readonly<Record<string, number>>;
}

/**
 * Job states. The ADR fixes the endpoint, not the state names; anything other than "queued" and
 * "running" is treated as final.
 */
export type JobState = "queued" | "running" | "done" | "failed" | "cancelled" | "timeout" | string;

/** One progress event from the worker queue: stage, SCF cycle, optimization step and energy. */
export interface ProgressEvent {
  readonly stage?: string;
  readonly cycle?: number;
  readonly scf_cycle?: number;
  readonly step?: number;
  readonly energy_hartree?: number | null;
  readonly energy?: number | null;
  readonly message?: string;
  readonly time_s?: number;
}

export interface JobStatus {
  readonly id: string;
  readonly state: JobState;
  readonly progress: readonly ProgressEvent[];
  readonly result?: ComputeResult | null;
  readonly error?: string | null;
  /** The service keeps a wavefunction for orbital grids (false for xTB and unconverged SCF). */
  readonly has_wavefunction?: boolean;
}

export interface MethodInfo {
  readonly id: string;
  readonly label: string;
  readonly tier: string;
  readonly description?: string;
  readonly citations: readonly unknown[];
  /** Validation summary: the tolerances enforced against CCCBDB (string or structured). */
  readonly validation?: unknown;
  readonly available: boolean;
  /** Why the method is unavailable (e.g. tblite not installed). */
  readonly reason?: string | null;
  /** Highest atomic number covered by the basis set (ADR 0007: Z ≤ 86). */
  readonly max_z?: number;
  /** Atomic numbers with basis-set coverage, when the service lists them. */
  readonly supported_z?: readonly number[];
}

export interface Health {
  readonly version?: string;
  readonly python?: string;
  readonly pyscf?: string;
  readonly pyberny?: string;
  readonly tblite?: string | null;
  readonly methods?: unknown;
}

export interface OrbitalGridRequest {
  readonly index: number;
  readonly spin: Spin;
  readonly size: number;
}

/** Decoded orbital grid; lengths in Å, values in the service's ψ units (bohr^-3/2). */
export interface OrbitalGrid {
  readonly origin: Vec3;
  readonly spacing: number;
  readonly size: number;
  readonly values: Float32Array;
  /** Σ|ψ|² ΔV reported by the service, a check on the grid extent. */
  readonly integral: number;
}

export const HARTREE_EV = 27.211386245981; // CODATA 2022
export const HARTREE_KJ_MOL = 2625.4996394799; // CODATA 2022, × N_A
export const BOHR_ANGSTROM = 0.529177210544; // CODATA 2022
