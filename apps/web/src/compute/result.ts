// Normalizes a ComputeResult from the service (ADR 0007). Every section is optional ("partial
// results"), and placeholder results for cancelled, timed-out or crashed jobs carry only
// {schema, status, messages, program, input}. The normalizer keeps a section only when its shape is
// usable, so the views can rely on the types instead of re-checking the service's output.
import type { BarrierValues, ComputeResult, LifetimeSummary, OrbitalRef, ResultStatus } from "./types.js";

type Rec = Record<string, unknown>;

const STATUSES: readonly ResultStatus[] = [
  "ok",
  "scf-not-converged",
  "optimization-not-converged",
  "dissociated",
  "unsupported-element",
  "failed",
  "timeout",
  "cancelled",
];

function record(value: unknown): Rec | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Rec) : undefined;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const numbers = (value: unknown): value is number[] => Array.isArray(value) && value.every((v) => typeof v === "number");
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

function method(value: unknown): ComputeResult["method"] {
  const m = record(value);
  if (!m || typeof m.id !== "string") return undefined;
  return {
    id: m.id,
    label: typeof m.label === "string" ? m.label : m.id,
    tier: typeof m.tier === "string" ? m.tier : "B",
    citations: Array.isArray(m.citations) ? m.citations : [],
  };
}

function geometry(value: unknown): ComputeResult["geometry"] {
  const g = record(value);
  if (!g || !Array.isArray(g.atoms)) return undefined;
  const atoms = g.atoms.map(record);
  if (!atoms.every((a) => a && typeof a.symbol === "string" && numbers(a.position) && a.position.length === 3)) return undefined;
  return {
    ...(g as object),
    atoms: atoms as never,
    optimized: g.optimized === true,
    converged: g.converged === true,
    steps: isNumber(g.steps) ? g.steps : 0,
    fragments_initial: isNumber(g.fragments_initial) ? g.fragments_initial : 1,
    fragments_final: isNumber(g.fragments_final) ? g.fragments_final : 1,
    trajectory_energies_hartree: numbers(g.trajectory_energies_hartree) ? g.trajectory_energies_hartree : [],
  };
}

function scf(value: unknown): ComputeResult["scf"] {
  const s = record(value);
  if (!s || !isNumber(s.energy_hartree)) return undefined;
  return {
    energy_hartree: s.energy_hartree,
    converged: s.converged === true,
    cycles: isNumber(s.cycles) ? s.cycles : 0,
    s2: isNumber(s.s2) ? s.s2 : 0,
    s2_ideal: isNumber(s.s2_ideal) ? s.s2_ideal : 0,
    stable: typeof s.stable === "boolean" ? s.stable : null,
    restricted: s.restricted !== false,
  };
}

function orbitals(value: unknown): ComputeResult["orbitals"] {
  const o = record(value);
  if (!o || !Array.isArray(o.channels)) return undefined;
  const channels = o.channels.map(record).filter((c): c is Rec => !!c && (c.spin === "alpha" || c.spin === "beta") && numbers(c.energies_hartree));
  if (channels.length === 0) return undefined;
  const ref = (r: unknown): OrbitalRef | undefined => {
    const x = record(r);
    return x && (x.spin === "alpha" || x.spin === "beta") && isNumber(x.index) && isNumber(x.energy_hartree)
      ? { spin: x.spin, index: x.index, energy_hartree: x.energy_hartree }
      : undefined;
  };
  return {
    channels: channels.map((c) => ({
      spin: c.spin as "alpha" | "beta",
      energies_hartree: c.energies_hartree as number[],
      occupations: numbers(c.occupations) ? c.occupations : [],
      labels: strings(c.labels),
    })),
    homo: ref(o.homo) ?? null,
    lumo: ref(o.lumo) ?? null,
    gap_eV: isNumber(o.gap_eV) ? o.gap_eV : null,
  };
}

function frequencies(value: unknown): ComputeResult["frequencies"] {
  const f = record(value);
  if (!f || !numbers(f.wavenumbers_cm1)) return undefined;
  return {
    wavenumbers_cm1: f.wavenumbers_cm1,
    imaginary_count: isNumber(f.imaginary_count) ? f.imaginary_count : f.wavenumbers_cm1.filter((w) => w < 0).length,
    zpe_hartree: isNumber(f.zpe_hartree) ? f.zpe_hartree : 0,
    thermal_enthalpy_correction_hartree: isNumber(f.thermal_enthalpy_correction_hartree) ? f.thermal_enthalpy_correction_hartree : 0,
  };
}

function ledger(value: unknown): ComputeResult["ledger"] {
  const l = record(value);
  if (!l || !Array.isArray(l.entries) || !isNumber(l.total_kJ)) return undefined;
  const entries = l.entries
    .map(record)
    .filter((e): e is Rec => !!e && typeof e.kind === "string" && isNumber(e.value_kJ))
    .map((e) => ({ kind: e.kind as string, value_kJ: e.value_kJ as number, detail: typeof e.detail === "string" ? e.detail : "" }));
  const atoms = (Array.isArray(l.atoms) ? l.atoms : [])
    .map(record)
    .filter((a): a is Rec => !!a && typeof a.symbol === "string" && isNumber(a.energy_hartree))
    .map((a) => ({ symbol: a.symbol as string, multiplicity: isNumber(a.multiplicity) ? a.multiplicity : 0, energy_hartree: a.energy_hartree as number }));
  return { entries, total_kJ: l.total_kJ, closure_error_kJ: isNumber(l.closure_error_kJ) ? l.closure_error_kJ : Number.NaN, atoms };
}

function stability(value: unknown): ComputeResult["stability"] {
  const s = record(value);
  if (!s) return undefined;
  const minimum = s.minimum === "minimum" || s.minimum === "saddle" ? s.minimum : "not-computed";
  return {
    bound: typeof s.bound === "boolean" ? s.bound : null,
    survives_optimization: typeof s.survives_optimization === "boolean" ? s.survives_optimization : null,
    minimum,
    imaginary_count: isNumber(s.imaginary_count) ? s.imaginary_count : 0,
    gap_eV: isNumber(s.gap_eV) ? s.gap_eV : null,
    warnings: strings(s.warnings),
  };
}

function lifetimeSummary(value: unknown): LifetimeSummary | null {
  const l = record(value);
  if (!l) return null;
  const cls = record(l.class);
  const range = Array.isArray(l.half_life_range_s) && l.half_life_range_s.length === 2 && l.half_life_range_s.every(isNumber) ? (l.half_life_range_s as [number, number]) : null;
  return {
    half_life_s: isNumber(l.half_life_s) ? l.half_life_s : null,
    half_life_range_s: range,
    class: cls && typeof cls.band === "string" ? { decade: isNumber(cls.decade) ? cls.decade : null, band: cls.band } : null,
    uncertainty_factor: isNumber(l.uncertainty_factor) ? l.uncertainty_factor : Number.NaN,
    warning: typeof l.warning === "string" ? l.warning : "",
  };
}

function barrierValues(value: unknown): BarrierValues | null {
  const b = record(value);
  if (!b) return null;
  const num = (v: unknown) => (isNumber(v) ? v : null);
  return {
    electronic_kj_per_mol: num(b.electronic_kj_per_mol),
    electronic_zpe_kj_per_mol: num(b.electronic_zpe_kj_per_mol),
    gibbs_kj_per_mol: num(b.gibbs_kj_per_mol),
    lifetime: lifetimeSummary(b.lifetime),
  };
}

function barrier(value: unknown): ComputeResult["barrier"] {
  const b = record(value);
  if (!b) return undefined;
  const search = record(b.search);
  const ts = record(b.transition_state);
  const mode = record(b.followed_mode);
  const fromStart = barrierValues(b.from_start);
  return {
    start: b.start === "mode" ? "mode" : "guess",
    followed_mode: mode && isNumber(mode.index) && isNumber(mode.wavenumber_cm1) ? { index: mode.index, wavenumber_cm1: mode.wavenumber_cm1 } : null,
    search: search ? { converged: search.converged === true, steps: isNumber(search.steps) ? search.steps : 0, stop_reason: typeof search.stop_reason === "string" ? search.stop_reason : null } : null,
    transition_state: ts ? { imaginary_count: isNumber(ts.imaginary_count) ? ts.imaginary_count : 0, imaginary_wavenumber_cm1: isNumber(ts.imaginary_wavenumber_cm1) ? ts.imaginary_wavenumber_cm1 : null } : null,
    endpoints: (Array.isArray(b.endpoints) ? b.endpoints : [])
      .map(record)
      .filter((e): e is Rec => !!e)
      .map((e) => ({
        side: typeof e.side === "string" ? e.side : "?",
        converged: e.converged === true,
        dissociated: e.dissociated === true,
        imaginary_count: isNumber(e.imaginary_count) ? e.imaginary_count : null,
        bonds_only_here: strings(e.bonds_only_here),
        same_as_start: typeof e.same_as_start === "boolean" ? e.same_as_start : null,
        barrier: barrierValues(e.barrier),
      })),
    lifetime: lifetimeSummary(b.lifetime),
    ...(fromStart ? { from_start: fromStart } : {}),
    verified: b.verified === true,
    issues: strings(b.issues),
  };
}

function timing(value: unknown): ComputeResult["timing_s"] {
  const t = record(value);
  if (!t) return undefined;
  return Object.fromEntries(Object.entries(t).filter(([, v]) => isNumber(v))) as Record<string, number>;
}

/** A usable ComputeResult, or undefined when the value is not a result at all. */
export function normalizeResult(value: unknown): ComputeResult | undefined {
  const r = record(value);
  if (!r) return undefined;
  const status = typeof r.status === "string" && (STATUSES as readonly string[]).includes(r.status) ? (r.status as ResultStatus) : "failed";
  const messages = strings(r.messages);
  if (typeof r.status === "string" && status !== r.status) messages.push(`Unknown result status "${r.status}"`);
  const program = record(r.program);
  const sections = {
    method: method(r.method),
    geometry: geometry(r.geometry),
    scf: scf(r.scf),
    orbitals: orbitals(r.orbitals),
    frequencies: frequencies(r.frequencies),
    ledger: ledger(r.ledger),
    stability: stability(r.stability),
    barrier: barrier(r.barrier),
    timing_s: timing(r.timing_s),
  };
  const out: Rec = {
    schema: "quantumblocks/compute-result/1",
    status,
    messages,
    ...(program ? { program: Object.fromEntries(Object.entries(program).filter(([, v]) => typeof v === "string")) } : {}),
    ...("input" in r ? { input: r.input } : {}),
  };
  for (const [key, section] of Object.entries(sections)) if (section !== undefined) out[key] = section;
  return out as unknown as ComputeResult;
}

/** The method's display label, falling back to its id and then to `fallback`. */
export function resultMethodLabel(result: ComputeResult | null | undefined, fallback = ""): string {
  return withTier(result?.method?.label || result?.method?.id || fallback, result?.method?.tier);
}

/** "B3LYP / def2-SVP, Tier B": the accuracy tier travels with every method label (SPEC §5),
 * because the service offers Tier B and Tier C methods (ADR 0011). */
export function withTier(label: string, tier: string | undefined): string {
  return tier && label ? `${label}, Tier ${tier}` : label;
}
