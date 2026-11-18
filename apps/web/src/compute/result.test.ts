// Result normalization: placeholder results (cancel, timeout, crash) and malformed sections must not
// reach the views as shapes they would crash on.
import { describe, expect, it } from "vitest";
import { parseJobStatus } from "./client.js";
import { normalizeResult, resultMethodLabel } from "./result.js";

/** What jobs.placeholder_result sends for a cancelled job: no method and no result sections. */
const placeholder = {
  schema: "quantumblocks/compute-result/1",
  status: "cancelled",
  messages: ["Cancelled by the client"],
  program: { quantumblocks_compute: "0.4.0" },
  input: { kind: "molecule", method: "b3lyp/def2-svp" },
};

describe("normalizeResult", () => {
  it("accepts a minimal placeholder result without a method section", () => {
    const r = normalizeResult(placeholder)!;
    expect(r.status).toBe("cancelled");
    expect(r.messages).toEqual(["Cancelled by the client"]);
    expect(r.method).toBeUndefined();
    for (const section of ["geometry", "scf", "orbitals", "frequencies", "ledger", "stability", "timing_s"] as const) expect(r[section]).toBeUndefined();
    // The label falls back to the requested method instead of reading result.method.label.
    expect(resultMethodLabel(r, "b3lyp/def2-svp")).toBe("b3lyp/def2-svp");
    // With a method section the tier travels with the label (Tier B and Tier C methods exist).
    expect(resultMethodLabel({ ...r, method: { id: "b3lyp-x2c/dyall-v2z", label: "B3LYP sfX2C-1e / Dyall v2z", tier: "C", citations: [] } })).toBe("B3LYP sfX2C-1e / Dyall v2z, Tier C");
  });

  it("is applied to the job status, so a cancelled job's result is safe to render", () => {
    const status = parseJobStatus({ id: "j1", state: "cancelled", progress: [], result: placeholder });
    expect(status.result?.method).toBeUndefined();
    expect(status.result?.messages).toHaveLength(1);
    expect(parseJobStatus({ id: "j2", state: "failed", events: [] }).result).toBeNull();
  });

  it("drops malformed sections and fills missing lists", () => {
    const r = normalizeResult({
      status: "ok",
      method: { id: "b3lyp/def2-svp" },
      orbitals: { channels: "none" },
      ledger: { entries: [{ kind: "electronic", value_kJ: -900 }], total_kJ: -900 },
      stability: { bound: true },
      scf: { converged: true },
    })!;
    expect(r.messages).toEqual([]);
    expect(r.method).toEqual({ id: "b3lyp/def2-svp", label: "b3lyp/def2-svp", tier: "B", citations: [] });
    expect(r.orbitals).toBeUndefined();
    expect(r.scf).toBeUndefined();
    expect(r.ledger).toMatchObject({ entries: [{ kind: "electronic", value_kJ: -900, detail: "" }], atoms: [] });
    expect(r.stability).toMatchObject({ warnings: [], minimum: "not-computed", gap_eV: null });
  });

  it("reports an unknown status as failed, keeping the original in the messages", () => {
    const r = normalizeResult({ status: "exploded", messages: 3 })!;
    expect(r.status).toBe("failed");
    expect(r.messages).toEqual(['Unknown result status "exploded"']);
    expect(normalizeResult(null)).toBeUndefined();
    expect(normalizeResult("ok")).toBeUndefined();
  });

  it("keeps a barrier section (ADR 0010) and drops malformed parts", () => {
    const r = normalizeResult({
      schema: "quantumblocks/compute-result/1",
      status: "ok",
      messages: [],
      barrier: {
        start: "guess",
        followed_mode: null,
        search: { converged: true, steps: 3, stop_reason: null },
        transition_state: { imaginary_count: 1, imaginary_wavenumber_cm1: -830.5 },
        endpoints: [
          { side: "+", converged: true, bonds_only_here: ["C1-H3"], same_as_start: null, imaginary_count: 0, barrier: { electronic_kj_per_mol: 200.2, electronic_zpe_kj_per_mol: 190, gibbs_kj_per_mol: 181.1, lifetime: { half_life_s: 5.8e18, half_life_range_s: [1e17, 3e20], class: { decade: 18, band: "years-or-longer" }, uncertainty_factor: 56.5, warning: "w" } } },
          "junk",
        ],
        verified: true,
        issues: [],
      },
    })!;
    expect(r.barrier?.verified).toBe(true);
    expect(r.barrier?.endpoints).toHaveLength(1);
    expect(r.barrier?.endpoints[0]?.barrier?.lifetime?.class).toEqual({ decade: 18, band: "years-or-longer" });
    expect(r.barrier?.transition_state?.imaginary_wavenumber_cm1).toBe(-830.5);
    expect(normalizeResult({ schema: "quantumblocks/compute-result/1", status: "ok", messages: [] })!.barrier).toBeUndefined();
  });

  it("keeps 'not computed' (null) stability values instead of turning them into negative results", () => {
    // GPT review of Phase 4: a single point without a ledger has bound/survives null, and an
    // unavailable SCF stability check has stable null.
    const r = normalizeResult({
      schema: "quantumblocks/compute-result/1",
      status: "ok",
      messages: [],
      scf: { energy_hartree: -1.1, converged: true, cycles: 5, s2: 0, s2_ideal: 0, stable: null, restricted: true },
      stability: { bound: null, survives_optimization: null, minimum: "not-computed", imaginary_count: 0, warnings: [] },
    })!;
    expect(r.stability?.bound).toBeNull();
    expect(r.stability?.survives_optimization).toBeNull();
    expect(r.scf?.stable).toBeNull();
    const yes = normalizeResult({ schema: "quantumblocks/compute-result/1", status: "ok", messages: [], stability: { bound: true, survives_optimization: false, warnings: [] } })!;
    expect(yes.stability?.bound).toBe(true);
    expect(yes.stability?.survives_optimization).toBe(false);
  });
});
