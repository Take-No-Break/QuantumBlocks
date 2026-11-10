// Tier B ↔ Tier A orbital matching by label, and the progress / job-polling helpers.
import { describe, expect, it } from "vitest";
import { ComputeClient } from "./client.js";
import { normalizeResult } from "./result.js";
import { atomJobProblem, matchTierBOrbitals, normalizeOrbitalLabel, tierBGate, virtualMatches } from "./tierB.js";
import type { JobRequest, MethodInfo, OrbitalChannel } from "./types.js";
import { JobAbortedError, latestProgress, runJob } from "./useCompute.js";

describe("Tier B orbital matching", () => {
  it("normalizes service labels and Tier A labels to the same key", () => {
    // Service (atoms.py): "2p_x", "3d_z^2", "3d_x2-y2"; Tier A data: "2p_x", "3d_z2", "3d_x2-y2".
    expect(normalizeOrbitalLabel("3d_z^2")).toBe(normalizeOrbitalLabel("3d_z2"));
    expect(normalizeOrbitalLabel("3d_x2-y2")).toBe("3dx2-y2");
    expect(normalizeOrbitalLabel("2p_x")).toBe("2px");
  });

  it("prefers occupied orbitals, then the lowest energy, and leaves unmatched labels out", () => {
    // Oxygen-like alpha channel with a virtual 3s and a duplicate (virtual) 2p_x character.
    const alpha: OrbitalChannel = {
      spin: "alpha",
      energies_hartree: [-19.1, -1.0, -0.45, -0.44, -0.44, 0.6, 0.9],
      occupations: [1, 1, 1, 1, 1, 0, 0],
      labels: ["1s", "2s", "2p_z", "2p_x", "2p_y", "3s", "2p_x"],
    };
    const beta: OrbitalChannel = { spin: "beta", energies_hartree: [-19.0], occupations: [1], labels: ["1s"] };
    const m = matchTierBOrbitals(["1s", "2p_x", "3s", "3d_z2"], [beta, alpha]);
    expect(m.get("1s")).toMatchObject({ spin: "alpha", index: 0 });
    expect(m.get("2p_x")).toMatchObject({ index: 3, occupation: 1 });
    expect(m.get("3s")).toMatchObject({ index: 5, occupation: 0 });
    expect(m.has("3d_z2")).toBe(false);
  });
});

describe("tierBGate", () => {
  const def2: MethodInfo = { id: "b3lyp/def2-svp", label: "B3LYP/def2-SVP", tier: "B", citations: [], available: true, max_z: 86 };
  const sto: MethodInfo = { id: "hf/sto-3g", label: "HF/STO-3G", tier: "B", citations: [], available: true, max_z: 86, supported_z: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] };

  it("submits nothing for an element the method does not cover, and says why", () => {
    expect(tierBGate([def2, sto], undefined, "b3lyp/def2-svp", 8)).toEqual({ state: "ready" });
    expect(tierBGate([def2, sto], undefined, "b3lyp/def2-svp", 92)).toEqual({ state: "unsupported", problem: { reason: "element", detail: "Z = 92" } });
    expect(tierBGate([def2, sto], undefined, "hf/sto-3g", 26)).toEqual({ state: "unsupported", problem: { reason: "element", detail: "Z = 26" } });
    expect(tierBGate([{ ...def2, available: false, reason: "tblite missing" }], undefined, "b3lyp/def2-svp", 8)).toMatchObject({ state: "unsupported" });
  });

  it("waits for the method catalog before deciding", () => {
    expect(tierBGate([], undefined, "b3lyp/def2-svp", 8)).toEqual({ state: "loading" });
    expect(tierBGate([], "HTTP 500", "b3lyp/def2-svp", 8)).toEqual({ state: "unsupported", problem: { reason: "unknown" } });
  });
});

describe("Tier B atom job outcome", () => {
  const channels = [{ spin: "alpha", energies_hartree: [-0.5], occupations: [1], labels: ["1s"] }];

  it("accepts only a done job whose result is ok and holds orbitals", () => {
    const ok = normalizeResult({ status: "ok", messages: [], orbitals: { channels } })!;
    expect(atomJobProblem({ state: "done", result: ok })).toBeUndefined();
  });

  it("treats a result whose status is not ok as an error, not as ready", () => {
    const notConverged = normalizeResult({ status: "scf-not-converged", messages: ["SCF did not converge in 100 cycles"], orbitals: { channels } })!;
    expect(atomJobProblem({ state: "done", result: notConverged })).toBe("scf-not-converged: SCF did not converge in 100 cycles");
    const cancelled = normalizeResult({ status: "cancelled", messages: ["Cancelled"] })!;
    expect(atomJobProblem({ state: "cancelled", result: cancelled })).toBe("cancelled");
    expect(atomJobProblem({ state: "done", result: normalizeResult({ status: "ok" })! })).toBe("The result holds no orbitals");
    expect(atomJobProblem({ state: "failed", result: null, error: "worker crashed" })).toBe("worker crashed");
  });

  it("flags Tier A labels matched to a virtual orbital", () => {
    const alpha: OrbitalChannel = { spin: "alpha", energies_hartree: [-0.5, 0.1, 0.3], occupations: [1, 0, 0], labels: ["1s", "2s", "2p_x"] };
    const matches = matchTierBOrbitals(["1s", "2s", "2p_x"], [alpha]);
    expect(virtualMatches(matches)).toEqual(["2s", "2p_x"]);
  });
});

describe("latestProgress", () => {
  it("keeps the stage, its step, the optimization step and the last finite energy", () => {
    const p = latestProgress([
      { stage: "started" },
      { stage: "optimize", step: 4, energy_hartree: -76.3 },
      { stage: "scf", step: 7, energy_hartree: null },
    ]);
    expect(p).toEqual({ stage: "scf", step: 7, optimizeStep: 4, energy: -76.3 });
    expect(latestProgress([{ stage: "scf", step: 2 }, { stage: "hessian" }])).toEqual({ stage: "hessian" });
  });
});

describe("runJob", () => {
  const request = {} as JobRequest;

  function fakeClient(states: string[]) {
    const calls: string[] = [];
    let i = 0;
    const client = {
      submit: async () => (calls.push("submit"), "j1"),
      status: async () => {
        calls.push("status");
        const state = states[Math.min(i++, states.length - 1)]!;
        return { id: "j1", state, progress: [{ stage: state }], result: state === "done" ? ({ status: "ok" } as never) : null };
      },
      cancel: async () => void calls.push("cancel"),
    } as unknown as ComputeClient;
    return { client, calls };
  }

  it("polls until a final state and reports each update", async () => {
    const { client, calls } = fakeClient(["queued", "done"]);
    const updates: string[] = [];
    const status = await runJob(request, { client, onUpdate: (s) => updates.push(s.state) });
    expect(status.state).toBe("done");
    expect(updates).toEqual(["queued", "done"]);
    expect(calls).toEqual(["submit", "status", "status"]);
  }, 5000);

  it("cancels the job on the service when aborted", async () => {
    const { client, calls } = fakeClient(["running"]);
    const controller = new AbortController();
    const done = runJob(request, { client, signal: controller.signal, onUpdate: () => controller.abort() });
    await expect(done).rejects.toBeInstanceOf(JobAbortedError);
    expect(calls).toContain("cancel");
  });
});
