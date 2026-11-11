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
});
