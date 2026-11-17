/**
 * HTTP client for the local compute service (ADR 0007). Used by the `compute` and `export` tools.
 *
 * Every failure becomes a ToolError with a stable code, so the tools can report it clearly:
 * - service-offline: nothing answers at the URL (with the command that starts the service);
 * - job-not-found (404), job-conflict (409), invalid-request (422), compute-error (other HTTP errors);
 * - compute-timeout: one HTTP request took too long;
 * - cancelled: the caller's abort signal fired (the MCP request was cancelled or timed out).
 */

import { ToolError } from "./errors.ts";

export const DEFAULT_COMPUTE_URL = "http://127.0.0.1:8765";
export const SERVE_COMMAND = "services/compute/.venv/Scripts/python -m quantumblocks_compute serve   (Linux/WSL: services/compute/.venv/bin/python …)";

export type Fetch = typeof fetch;

export function computeUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.QB_COMPUTE_URL?.trim();
  return (configured || DEFAULT_COMPUTE_URL).replace(/\/+$/, "");
}

export interface JobStatusBody {
  readonly id: string;
  readonly state: string;
  readonly progress?: readonly Record<string, unknown>[];
  readonly result?: Record<string, unknown> | null;
  readonly error?: string | null;
  readonly [key: string]: unknown;
}

export interface WaitOutcome {
  readonly finished: boolean;
  readonly status: JobStatusBody;
  readonly waited_s: number;
  readonly polls: number;
}

export interface FileRequestOptions {
  readonly timeoutMs?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}

export function isActive(state: string): boolean {
  return state === "queued" || state === "running";
}

/** FastAPI error bodies: `{detail: "…"}` or `{detail: [{msg, loc}, …]}`. */
function errorDetail(body: unknown): string | undefined {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const parts = detail
      .map((d) => {
        const item = d as { msg?: unknown; loc?: unknown } | null;
        if (typeof item?.msg !== "string") return undefined;
        const loc = Array.isArray(item.loc) ? item.loc.filter((x) => x !== "body").join(".") : "";
        return loc ? `${loc}: ${item.msg}` : item.msg;
      })
      .filter((x): x is string => x !== undefined);
    if (parts.length > 0) return parts.join("; ");
  }
  return undefined;
}

export class ComputeService {
  readonly baseUrl: string;
  private readonly fetcher: Fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    baseUrl: string = computeUrlFromEnv(),
    fetcher: Fetch = (...args) => fetch(...args),
    sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    this.baseUrl = baseUrl;
    this.fetcher = fetcher;
    this.sleep = sleep;
  }

  private offline(error: unknown): ToolError {
    const cause = (error as { cause?: { code?: string } } | null)?.cause?.code;
    return new ToolError(
      "service-offline",
      `The QuantumBlocks compute service is not reachable at ${this.baseUrl}${cause ? ` (${cause})` : ""}. Start it with: ${SERVE_COMMAND}. Set QB_COMPUTE_URL if it runs elsewhere. Tier A tools (elements, orbitals, glyphs, build_molecule, export without compute) work without it.`,
      { url: this.baseUrl },
    );
  }

  private cancelled(path: string): ToolError {
    return new ToolError("cancelled", `The request was cancelled while waiting for the compute service (${path}).`);
  }

  /**
   * One HTTP request with its own timeout. `signal` (the MCP call's abort signal) cancels it as
   * well; a cancelled request fails with the code "cancelled", a timed-out one with "compute-timeout".
   */
  private async request(path: string, options: { method?: string; body?: unknown; timeoutMs?: number; text?: boolean; signal?: AbortSignal | undefined } = {}): Promise<unknown> {
    if (options.signal?.aborted) throw this.cancelled(path);
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? 15000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
    const failure = (error: unknown): ToolError => {
      if (options.signal?.aborted) return this.cancelled(path);
      if (controller.signal.aborted) return new ToolError("compute-timeout", `The compute service did not answer ${path} within ${timeoutMs / 1000} s.`);
      return this.offline(error);
    };
    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        method: options.method ?? "GET",
        signal,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body), headers: { "Content-Type": "application/json" } } : {}),
      });
    } catch (error) {
      clearTimeout(timer);
      throw failure(error);
    }
    try {
      const text = await response.text();
      if (!response.ok) {
        let body: unknown = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = null;
        }
        const message = errorDetail(body) ?? (text.slice(0, 300) || `HTTP ${response.status}`);
        const code = response.status === 404 ? "job-not-found" : response.status === 409 ? "job-conflict" : response.status === 422 ? "invalid-request" : "compute-error";
        throw new ToolError(code, `Compute service ${options.method ?? "GET"} ${path} → HTTP ${response.status}: ${message}`, { status: response.status });
      }
      if (options.text) return text;
      try {
        return text ? JSON.parse(text) : null;
      } catch {
        throw new ToolError("compute-error", `Compute service ${path} returned invalid JSON.`);
      }
    } catch (error) {
      if (error instanceof ToolError) throw error;
      throw failure(error);
    } finally {
      clearTimeout(timer);
    }
  }

  async health(): Promise<Record<string, unknown>> {
    return (await this.request("/health", { timeoutMs: 5000 })) as Record<string, unknown>;
  }

  async methods(): Promise<unknown> {
    return this.request("/methods");
  }

  async submit(job: unknown, signal?: AbortSignal): Promise<string> {
    const body = (await this.request("/jobs", { method: "POST", body: job, signal })) as { id?: unknown } | null;
    if (!body || (typeof body.id !== "string" && typeof body.id !== "number")) throw new ToolError("compute-error", "Job submission returned no id.");
    return String(body.id);
  }

  async status(id: string, signal?: AbortSignal): Promise<JobStatusBody> {
    const body = (await this.request(`/jobs/${encodeURIComponent(id)}`, { signal })) as JobStatusBody | null;
    if (!body || typeof body.state !== "string") throw new ToolError("compute-error", `Malformed status for job ${id}.`);
    return body;
  }

  async cancel(id: string): Promise<void> {
    await this.request(`/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  /** Default time limit of one file request (cube, Molden); export passes a smaller remaining budget. */
  static readonly FILE_TIMEOUT_MS = 120000;

  async cube(id: string, body: { index: number; spin: string; size: number }, options: FileRequestOptions = {}): Promise<string> {
    return (await this.request(`/jobs/${encodeURIComponent(id)}/cube`, {
      method: "POST",
      body,
      timeoutMs: options.timeoutMs ?? ComputeService.FILE_TIMEOUT_MS,
      text: true,
      signal: options.signal,
    })) as string;
  }

  async molden(id: string, options: FileRequestOptions = {}): Promise<string> {
    return (await this.request(`/jobs/${encodeURIComponent(id)}/molden`, { timeoutMs: options.timeoutMs ?? ComputeService.FILE_TIMEOUT_MS, text: true, signal: options.signal })) as string;
  }

  /**
   * Polls GET /jobs/{id} with backoff (0.5 s, ×1.5, at most 5 s) until the job is final or
   * `waitMs` has passed. A timed-out wait leaves the job running on the service.
   */
  async waitFor(id: string, waitMs: number, signal?: AbortSignal): Promise<WaitOutcome> {
    const start = Date.now();
    let delay = 500;
    let polls = 0;
    for (;;) {
      const status = await this.status(id, signal);
      polls++;
      const elapsed = Date.now() - start;
      if (!isActive(status.state)) return { finished: true, status, waited_s: elapsed / 1000, polls };
      const remaining = waitMs - elapsed;
      // A cancelled MCP request stops the wait; the job itself keeps running on the service.
      if (remaining <= 0 || signal?.aborted) return { finished: false, status, waited_s: elapsed / 1000, polls };
      await this.sleep(Math.min(delay, remaining));
      // A cancelled call ends here (the job keeps running), before another status request.
      if (signal?.aborted) return { finished: false, status, waited_s: (Date.now() - start) / 1000, polls };
      delay = Math.min(delay * 1.5, 5000);
    }
  }
}
