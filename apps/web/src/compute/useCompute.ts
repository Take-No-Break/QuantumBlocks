// Runs one compute job at a time: submit, poll GET /jobs/{id} every second while it is queued or
// running, cancel with DELETE /jobs/{id}.
import { useCallback, useEffect, useRef, useState } from "react";
import { computeClient, ComputeClient, ComputeError, isFinal } from "./client.js";
import type { ComputeResult, JobRequest, JobStatus, ProgressEvent } from "./types.js";

export const POLL_INTERVAL_MS = 1000;

export class JobAbortedError extends Error {
  constructor() {
    super("Job aborted");
    this.name = "JobAbortedError";
  }
}

/**
 * Submits a job and polls it until it reaches a final state. Aborting the signal cancels the job on
 * the service (best effort) and rejects with JobAbortedError.
 */
export async function runJob(
  request: JobRequest,
  options: { signal?: AbortSignal; onUpdate?: (status: JobStatus) => void; onSubmitted?: (id: string) => void; client?: ComputeClient } = {},
): Promise<JobStatus> {
  const client = options.client ?? computeClient;
  const { signal } = options;
  const id = await client.submit(request);
  options.onSubmitted?.(id);
  const abort = () => void client.cancel(id).catch(() => undefined);
  if (signal?.aborted) {
    abort();
    throw new JobAbortedError();
  }
  signal?.addEventListener("abort", abort, { once: true });
  try {
    for (;;) {
      const status = await client.status(id);
      if (signal?.aborted) throw new JobAbortedError();
      options.onUpdate?.(status);
      if (isFinal(status.state)) return status;
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          clearTimeout(timer);
          reject(new JobAbortedError());
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, POLL_INTERVAL_MS);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  } finally {
    signal?.removeEventListener("abort", abort);
  }
}

export type RunPhase = "idle" | "submitting" | "queued" | "running" | "finished" | "error";

export interface ComputeRun<Context = unknown> {
  readonly phase: RunPhase;
  readonly jobId: string | undefined;
  readonly request: JobRequest | undefined;
  /** Caller data kept with the run (for the builder: atom ids in request order). */
  readonly context: Context | undefined;
  readonly events: readonly ProgressEvent[];
  /** Final job state from the service ("done", "failed", "cancelled", …). */
  readonly finalState: string | undefined;
  readonly result: ComputeResult | undefined;
  /** The service holds a wavefunction for this job (orbital surfaces can be requested). */
  readonly hasWavefunction: boolean | undefined;
  readonly error: string | undefined;
  readonly startedAt: number | undefined;
  readonly finishedAt: number | undefined;
  /** A cancel request is in flight. */
  readonly cancelling: boolean;
}

const idle: ComputeRun<never> = {
  phase: "idle",
  jobId: undefined,
  request: undefined,
  context: undefined,
  events: [],
  finalState: undefined,
  result: undefined,
  hasWavefunction: undefined,
  error: undefined,
  startedAt: undefined,
  finishedAt: undefined,
  cancelling: false,
};

export function useCompute<Context = unknown>() {
  const [run, setRun] = useState<ComputeRun<Context>>(idle);
  const controller = useRef<AbortController | undefined>(undefined);
  const jobId = useRef<string | undefined>(undefined);

  // Unmounting the owner cancels a running job so it does not hold a worker on the service.
  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback((request: JobRequest, context?: Context) => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    jobId.current = undefined;
    setRun({ ...idle, phase: "submitting", request, context, startedAt: Date.now() });
    runJob(request, {
      signal: c.signal,
      onSubmitted: (id) => {
        jobId.current = id;
        setRun((r) => ({ ...r, jobId: id, phase: "queued" }));
      },
      onUpdate: (status) =>
        setRun((r) => ({
          ...r,
          phase: isFinal(status.state) ? "finished" : status.state === "running" ? "running" : "queued",
          events: status.progress,
        })),
    }).then(
      (status) => {
        if (controller.current !== c) return;
        setRun((r) => ({
          ...r,
          phase: "finished",
          finalState: status.state,
          result: status.result ?? undefined,
          hasWavefunction: status.has_wavefunction,
          error: status.error ?? undefined,
          finishedAt: Date.now(),
          cancelling: false,
        }));
      },
      (error: unknown) => {
        if (controller.current !== c) return;
        const aborted = error instanceof JobAbortedError;
        setRun((r) => ({
          ...r,
          phase: aborted ? "finished" : "error",
          finalState: aborted ? "cancelled" : r.finalState,
          error: aborted ? undefined : String(error instanceof Error ? error.message : error),
          finishedAt: Date.now(),
          cancelling: false,
        }));
      },
    );
  }, []);

  /** Asks the service to cancel; the poll reports the final state. Before submission, aborts locally. */
  const cancel = useCallback(() => {
    const id = jobId.current;
    if (!id) {
      controller.current?.abort();
      return;
    }
    setRun((r) => ({ ...r, cancelling: true }));
    computeClient.cancel(id).catch((error: unknown) => {
      // 409: the job finished before the cancel arrived; the poll reports its final state.
      if (error instanceof ComputeError && error.status === 409) {
        setRun((r) => ({ ...r, cancelling: false }));
        return;
      }
      // The service did not answer: stop polling and report the run as cancelled locally.
      setRun((r) => ({ ...r, error: String(error instanceof Error ? error.message : error) }));
      controller.current?.abort();
    });
  }, []);

  const reset = useCallback(() => {
    controller.current?.abort();
    controller.current = undefined;
    jobId.current = undefined;
    setRun(idle);
  }, []);

  return { run, start, cancel, reset };
}

/** Seconds since `since`, updated every second while `active`. */
export function useElapsed(since: number | undefined, until: number | undefined, active: boolean): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  if (since === undefined) return undefined;
  return Math.max(0, ((until ?? now) - since) / 1000);
}

/** Progress stages the service reports (jobs.py, runner.py); others are shown as sent. */
export const KNOWN_STAGES = ["started", "scf", "atoms", "optimize", "saddle", "hessian", "frequencies", "orbitals"] as const;

export interface LatestProgress {
  /** Stage of the latest event. */
  stage?: string;
  /** Step of the latest event within its stage (an SCF cycle during "scf" and "atoms"). */
  step?: number;
  /** Latest geometry-optimization step. */
  optimizeStep?: number;
  /** Latest energy reported, hartree. */
  energy?: number;
}

/**
 * The latest values reported by the progress events. The service sends `{stage, step,
 * energy_hartree, message}`; `cycle` / `scf_cycle` / `energy` are accepted as aliases.
 */
export function latestProgress(events: readonly ProgressEvent[]): LatestProgress {
  const out: LatestProgress = {};
  for (const e of events) {
    if (typeof e.stage === "string") out.stage = e.stage;
    const step = e.step ?? e.scf_cycle ?? e.cycle;
    if (typeof step === "number") out.step = step;
    else delete out.step;
    if (e.stage === "optimize" && typeof e.step === "number") out.optimizeStep = e.step;
    const energy = e.energy_hartree ?? e.energy;
    if (typeof energy === "number" && Number.isFinite(energy)) out.energy = energy;
  }
  return out;
}
