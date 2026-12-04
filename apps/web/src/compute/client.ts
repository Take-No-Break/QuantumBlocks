// HTTP client for the local compute service (ADR 0007). The web app works without it: callers
// show computed features only while GET /health answers.
import { normalizeResult } from "./result.js";
import type { Health, JobRequest, JobStatus, MethodInfo, OrbitalGrid, OrbitalGridRequest, ProgressEvent, Vec3 } from "./types.js";

export const DEFAULT_COMPUTE_URL = "http://127.0.0.1:8765";

/** Base URL from VITE_COMPUTE_URL, without a trailing slash. */
export function computeBaseUrl(env: Readonly<Record<string, unknown>> = import.meta.env): string {
  const configured = typeof env.VITE_COMPUTE_URL === "string" ? env.VITE_COMPUTE_URL.trim() : "";
  return (configured || DEFAULT_COMPUTE_URL).replace(/\/+$/, "");
}

/**
 * False in a shared copy (`VITE_COMPUTE_URL=off`, see docs/SHARING.md): the app never contacts a
 * compute service, because the viewer's computer has none and the host's must not be exposed.
 */
export function computeEnabled(env: Readonly<Record<string, unknown>> = import.meta.env): boolean {
  return !(typeof env.VITE_COMPUTE_URL === "string" && env.VITE_COMPUTE_URL.trim().toLowerCase() === "off");
}

/** Optional http(s) link shown in a shared copy for people who want to run calculations themselves. */
export function projectUrl(env: Readonly<Record<string, unknown>> = import.meta.env): string | undefined {
  const value = typeof env.VITE_PROJECT_URL === "string" ? env.VITE_PROJECT_URL.trim() : "";
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export const COMPUTE_ENABLED = computeEnabled();

/** Command that starts the service; shown when it is offline. */
export const SERVE_COMMAND = "python -m quantumblocks_compute serve";

export class ComputeError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ComputeError";
  }
}

type Fetch = typeof fetch;

/** Decodes base64 little-endian float32 values (x fastest, per the ADR). */
export function decodeFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  if (binary.length % 4 !== 0) throw new ComputeError(`Grid data is ${binary.length} bytes, not a multiple of 4`);
  const view = new DataView(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) view.setUint8(i, binary.charCodeAt(i));
  const values = new Float32Array(binary.length / 4);
  for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(4 * i, true);
  return values;
}

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((v) => typeof v === "number" && Number.isFinite(v));
}

/** Validates and decodes an orbital-grid response. */
export function parseOrbitalGrid(body: unknown): OrbitalGrid {
  const b = body as Record<string, unknown> | null;
  if (!b || !isVec3(b.origin) || typeof b.spacing !== "number" || typeof b.size !== "number" || typeof b.values !== "string") {
    throw new ComputeError("Malformed orbital grid response");
  }
  const values = decodeFloat32(b.values);
  if (values.length !== b.size ** 3) throw new ComputeError(`Orbital grid holds ${values.length} values, expected ${b.size}³`);
  return { origin: b.origin, spacing: b.spacing, size: b.size, values, integral: typeof b.integral === "number" ? b.integral : Number.NaN };
}

/**
 * The message of an error response: FastAPI sends `{detail: "…"}` or, for validation errors,
 * `{detail: [{msg, loc}, …]}`.
 */
export function errorDetail(body: unknown): string | undefined {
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

/** Accepts `[...]` or `{methods: [...]}` (and an id → record map) from GET /methods. */
export function parseMethods(body: unknown): MethodInfo[] {
  const raw = Array.isArray(body) ? body : (body as { methods?: unknown } | null)?.methods;
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object"
      ? Object.entries(raw as Record<string, object>).map(([id, m]) => ({ id, ...m }))
      : [];
  return list
    .filter((m): m is Record<string, unknown> => !!m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string")
    .map((m) => {
      // Element coverage may come flat (`max_z`) or grouped (`elements: {max_z, supported_z}`).
      const elements = (m.elements && typeof m.elements === "object" ? m.elements : {}) as Record<string, unknown>;
      const maxZ = typeof m.max_z === "number" ? m.max_z : typeof elements.max_z === "number" ? elements.max_z : undefined;
      const supported = Array.isArray(m.supported_z) ? m.supported_z : Array.isArray(elements.supported_z) ? elements.supported_z : undefined;
      return {
        ...m,
        id: m.id as string,
        label: typeof m.label === "string" ? m.label : (m.id as string),
        tier: typeof m.tier === "string" ? m.tier : "B",
        citations: Array.isArray(m.citations) ? m.citations : [],
        available: m.available !== false,
        reason: typeof m.reason === "string" ? m.reason : null,
        ...(maxZ !== undefined ? { max_z: maxZ } : {}),
        ...(supported ? { supported_z: supported.filter((z): z is number => typeof z === "number") } : {}),
      };
    });
}

/**
 * Normalizes GET /jobs/{id}: `progress` is the event list (`events` is accepted as well), and the
 * result goes through normalizeResult so partial and placeholder results are safe to render.
 */
export function parseJobStatus(body: unknown): JobStatus {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b.state !== "string") throw new ComputeError("Malformed job status");
  const events = Array.isArray(b.progress) ? b.progress : Array.isArray(b.events) ? b.events : [];
  return {
    ...(b as object),
    id: String(b.id ?? ""),
    state: b.state,
    progress: events as ProgressEvent[],
    result: normalizeResult(b.result) ?? null,
    ...(typeof b.has_wavefunction === "boolean" ? { has_wavefunction: b.has_wavefunction } : {}),
  } as JobStatus;
}

export function isFinal(state: string): boolean {
  return state !== "queued" && state !== "running";
}

export class ComputeClient {
  constructor(
    readonly baseUrl: string = computeBaseUrl(),
    private readonly fetcher: Fetch = (...args) => fetch(...args),
    /** False in a shared copy: every request fails without touching the network. */
    readonly enabled: boolean = COMPUTE_ENABLED,
  ) {}

  private async request(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
    if (!this.enabled) throw new ComputeError("Calculations are not available in a shared copy");
    const { timeoutMs = 15000, ...rest } = init;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const outer = rest.signal;
    outer?.addEventListener("abort", () => controller.abort());
    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        ...rest,
        signal: controller.signal,
        ...(rest.body ? { headers: { "Content-Type": "application/json" } } : {}),
      });
      const text = await response.text();
      const body: unknown = text ? JSON.parse(text) : null;
      if (!response.ok) throw new ComputeError(errorDetail(body) ?? `HTTP ${response.status}`, response.status);
      return body;
    } catch (error) {
      if (error instanceof ComputeError) throw error;
      throw new ComputeError(controller.signal.aborted ? "Request timed out or was aborted" : String(error));
    } finally {
      clearTimeout(timer);
    }
  }

  health(signal?: AbortSignal): Promise<Health> {
    return this.request("/health", { timeoutMs: 3000, ...(signal ? { signal } : {}) }) as Promise<Health>;
  }

  async methods(): Promise<MethodInfo[]> {
    return parseMethods(await this.request("/methods"));
  }

  async submit(job: JobRequest): Promise<string> {
    const body = (await this.request("/jobs", { method: "POST", body: JSON.stringify(job) })) as { id?: unknown } | null;
    if (!body || (typeof body.id !== "string" && typeof body.id !== "number")) throw new ComputeError("Job submission returned no id");
    return String(body.id);
  }

  async status(id: string): Promise<JobStatus> {
    return parseJobStatus(await this.request(`/jobs/${encodeURIComponent(id)}`));
  }

  async cancel(id: string): Promise<void> {
    await this.request(`/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
  }

  async orbitalGrid(id: string, grid: OrbitalGridRequest): Promise<OrbitalGrid> {
    const body = await this.request(`/jobs/${encodeURIComponent(id)}/orbital-grid`, { method: "POST", body: JSON.stringify(grid), timeoutMs: 60000 });
    return parseOrbitalGrid(body);
  }
}

export const computeClient = new ComputeClient();
