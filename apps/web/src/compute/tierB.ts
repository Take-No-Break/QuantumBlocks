// Tier B atomic orbitals (ADR 0007): one "atom" job per element and method, cached for the session;
// Tier B orbitals are matched to Tier A labels by their dominant atomic-orbital character.
import type { ElementRecord } from "@quantumblocks/core";
import { useEffect, useState } from "react";
import { ComputeError } from "./client.js";
import { OCCUPIED } from "./mo.js";
import { computedOrbitalMesh, type ComputedOrbitalMesh } from "./orbitalMeshes.js";
import { buildAtomRequest, methodProblem } from "./request.js";
import type { ComputeResult, JobStatus, MethodInfo, OrbitalChannel, Spin } from "./types.js";
import { runJob } from "./useCompute.js";

export interface AtomJob {
  readonly jobId: string;
  readonly status: JobStatus;
}

const atomJobs = new Map<string, Promise<AtomJob>>();

/**
 * Why a finished atom job cannot be shown, or undefined when it can: the job must be "done" with a
 * result whose status is "ok" and which holds orbitals. A not-converged or cancelled result is an
 * error, not a ready state.
 */
export function atomJobProblem(status: Pick<JobStatus, "state" | "result" | "error">): string | undefined {
  const result = status.result;
  if (status.state !== "done" || !result) return status.error ?? result?.status ?? status.state;
  if (result.status !== "ok") return [result.status, ...result.messages].join(": ");
  if (!result.orbitals?.channels.length) return "The result holds no orbitals";
  return undefined;
}

/** Runs (once per element and method) the free-atom job. A failed or cancelled job is not cached. */
export function atomJob(record: Pick<ElementRecord, "Z" | "symbol" | "ground_state">, method: string): Promise<AtomJob> {
  const key = `${record.Z}/${method}`;
  let job = atomJobs.get(key);
  if (!job) {
    let jobId = "";
    job = runJob(buildAtomRequest(record, method), { onSubmitted: (id) => (jobId = id) }).then((status) => {
      const problem = atomJobProblem(status);
      if (problem !== undefined) throw new Error(problem);
      return { jobId, status };
    });
    job.catch(() => atomJobs.delete(key));
    atomJobs.set(key, job);
  }
  return job;
}

export type TierBGate =
  | { readonly state: "loading" }
  | { readonly state: "unsupported"; readonly problem: NonNullable<ReturnType<typeof methodProblem>> }
  | { readonly state: "ready" };

/**
 * Whether an atom job may be submitted for element Z with this method: only when the method
 * catalog has loaded and the method covers Z (GET /methods: available, max_z, supported_z).
 */
export function tierBGate(methods: readonly MethodInfo[], methodsError: string | undefined, methodId: string, Z: number): TierBGate {
  if (methods.length === 0 && methodsError === undefined) return { state: "loading" };
  const problem = methodProblem(methods.find((m) => m.id === methodId), [Z]);
  return problem ? { state: "unsupported", problem } : { state: "ready" };
}

/** Drops a cached atom job whose results the service no longer holds. */
export function forgetAtomJob(jobId: string): void {
  for (const [key, job] of atomJobs) {
    void job.then(
      (j) => {
        if (j.jobId === jobId && atomJobs.get(key) === job) atomJobs.delete(key);
      },
      () => undefined,
    );
  }
}

/** "2p_x", "2px", "2p x", "3d_z^2", "3dz2" → "2px", "3dz2"; used to compare Tier A and Tier B labels. */
export function normalizeOrbitalLabel(label: string): string {
  return label.toLowerCase().replace(/[\s_^]/g, "");
}

export interface TierBMatch {
  readonly spin: Spin;
  readonly index: number;
  readonly label: string;
  readonly energy_hartree: number;
  readonly occupation: number;
}

/** Tier A labels whose Tier B match is a virtual (unoccupied) orbital: its shape is only indicative. */
export function virtualMatches(matches: ReadonlyMap<string, TierBMatch>): string[] {
  return [...matches].filter(([, m]) => m.occupation <= OCCUPIED).map(([label]) => label);
}

/**
 * For each Tier A label, the Tier B orbital with the same dominant character: occupied orbitals
 * first, then the lowest energy. The alpha channel is used (for open shells it holds the unpaired
 * electrons). Labels with no match (for example core orbitals replaced by an ECP) are left out.
 */
export function matchTierBOrbitals(tierALabels: readonly string[], channels: readonly OrbitalChannel[]): Map<string, TierBMatch> {
  const channel = channels.find((c) => c.spin === "alpha") ?? channels[0];
  const out = new Map<string, TierBMatch>();
  if (!channel) return out;
  const byLabel = new Map<string, TierBMatch[]>();
  channel.labels.forEach((label, index) => {
    const key = normalizeOrbitalLabel(label);
    const list = byLabel.get(key) ?? [];
    list.push({ spin: channel.spin, index, label, energy_hartree: channel.energies_hartree[index] ?? 0, occupation: channel.occupations[index] ?? 0 });
    byLabel.set(key, list);
  });
  for (const label of tierALabels) {
    const candidates = byLabel.get(normalizeOrbitalLabel(label));
    if (!candidates?.length) continue;
    const best = [...candidates].sort((a, b) => Number(b.occupation > OCCUPIED) - Number(a.occupation > OCCUPIED) || a.energy_hartree - b.energy_hartree)[0]!;
    out.set(label, best);
  }
  return out;
}

export interface TierBAtomState {
  readonly phase: "idle" | "running" | "done" | "error";
  readonly job: AtomJob | undefined;
  readonly error: string | undefined;
}

/**
 * The cached atom job for this element and method, started when `enabled`. The caller passes
 * enabled = false when the method does not cover the element, so no job is submitted for it.
 */
export function useTierBAtom(record: ElementRecord | undefined, method: string, enabled: boolean): TierBAtomState {
  const [state, setState] = useState<TierBAtomState>({ phase: "idle", job: undefined, error: undefined });
  useEffect(() => {
    if (!enabled || !record) {
      setState({ phase: "idle", job: undefined, error: undefined });
      return;
    }
    let current = true;
    setState({ phase: "running", job: undefined, error: undefined });
    atomJob(record, method).then(
      (job) => current && setState({ phase: "done", job, error: undefined }),
      (error: unknown) => current && setState({ phase: "error", job: undefined, error: String(error instanceof Error ? error.message : error) }),
    );
    return () => {
      current = false;
    };
  }, [record, method, enabled]);
  return state;
}

export interface TierBMeshes {
  readonly meshes: ReadonlyMap<string, ComputedOrbitalMesh>;
  readonly matches: ReadonlyMap<string, TierBMatch>;
  /** Visible Tier A labels with no Tier B counterpart. */
  readonly unmatched: readonly string[];
  /** Visible Tier A labels matched to a virtual (unoccupied) Tier B orbital. */
  readonly virtual: readonly string[];
  readonly pending: number;
  readonly error: string | undefined;
}

/** Meshes of the Tier B orbitals that match the visible Tier A labels. */
export function useTierBMeshes(job: AtomJob | undefined, labels: readonly string[], fraction: number): TierBMeshes {
  const [meshes, setMeshes] = useState(new Map<string, ComputedOrbitalMesh>());
  const [error, setError] = useState<string | undefined>();
  const result: ComputeResult | null | undefined = job?.status.result;
  const channels = result?.orbitals?.channels;
  const matches = channels ? matchTierBOrbitals(labels, channels) : new Map<string, TierBMatch>();
  const key = [...matches].map(([l, m]) => `${l}:${m.spin}${m.index}`).join(",");

  useEffect(() => {
    setMeshes(new Map());
    setError(undefined);
    if (!job || !channels) return;
    let current = true;
    for (const [label, m] of matchTierBOrbitals(labels, channels)) {
      computedOrbitalMesh(job.jobId, m.spin, m.index, fraction).then(
        (mesh) => current && setMeshes((prev) => new Map(prev).set(label, mesh)),
        (e: unknown) => {
          // The service keeps 50 results; an evicted (or restarted) job has to be run again.
          if (e instanceof ComputeError && e.status === 404) forgetAtomJob(job.jobId);
          if (current) setError(String(e instanceof Error ? e.message : e));
        },
      );
    }
    return () => {
      current = false;
    };
    // `key` captures the label → orbital matches; labels and channels are read through it.
  }, [job, key, fraction]);

  const unmatched = labels.filter((l) => !matches.has(l));
  return { meshes, matches, unmatched, virtual: virtualMatches(matches), pending: [...matches.keys()].filter((l) => !meshes.has(l)).length, error };
}
