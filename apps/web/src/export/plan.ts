// What an export contains and how its parts are fetched and packaged (SPEC §4.7, ADR 0008).
// Everything here is pure (or takes its fetch function as a parameter) so it can be tested
// without a browser; the bundle itself is built by packages/core in a worker (bundle.worker.ts).
import {
  ELEMENT_FORMATS,
  MOLECULE_FORMATS,
  writeZip,
  type Bundle,
  type BundleFormat,
  type ComputeResultInput,
} from "@quantumblocks/core";
import { errorDetail } from "../compute/client.js";
import type { ComputeResult, OrbitalRef } from "../compute/types.js";

export type ExportKind = "element" | "molecule";
export type Packaging = "zip" | "files";
export type GeometryChoice = "builder" | "computed";

/** Formats offered for each bundle kind, in the order shown. README.md is always included. */
export function formatsFor(kind: ExportKind): readonly BundleFormat[] {
  return kind === "element" ? ELEMENT_FORMATS : MOLECULE_FORMATS;
}

/** Molecule formats that only exist when a finished compute job is available. */
export const COMPUTE_ONLY_FORMATS: ReadonlySet<BundleFormat> = new Set(["cube", "molden"]);

/** The formats that can be chosen now: for a molecule, cube and Molden need a compute job. */
export function availableFormats(kind: ExportKind, hasComputeJob: boolean): readonly BundleFormat[] {
  const all = formatsFor(kind);
  return kind === "molecule" && !hasComputeJob ? all.filter((f) => !COMPUTE_ONLY_FORMATS.has(f)) : all;
}

/** The chosen formats that apply, in the canonical order. */
export function effectiveFormats(kind: ExportKind, chosen: ReadonlySet<BundleFormat>, hasComputeJob: boolean): BundleFormat[] {
  return availableFormats(kind, hasComputeJob).filter((f) => chosen.has(f));
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

/**
 * Bundle id for a molecule: the formula (e.g. "H2O"), reduced to the characters core accepts in
 * file names. A charge, when the molecule carries one, is appended as "+2" or "-1".
 */
export function moleculeBundleId(formula: string, charge = 0): string {
  const base = formula.replace(/[^A-Za-z0-9._+-]+/g, "").replace(/^[^A-Za-z0-9]+/, "").slice(0, 56);
  const suffix = charge === 0 ? "" : `${charge > 0 ? "+" : "-"}${Math.abs(charge)}`;
  const id = `${base || "molecule"}${suffix}`;
  return ID_PATTERN.test(id) ? id : "molecule";
}

/** File name of the downloaded archive: `<id>.zip`. */
export function zipFileName(id: string): string {
  return `${id}.zip`;
}

/** One file the browser saves. */
export interface DownloadFile {
  readonly name: string;
  readonly data: string | Uint8Array;
  readonly mediaType: string;
}

/** The ZIP holds the bundle as a directory `<id>/` (ADR 0008, bundle layout). */
export function bundleZip(bundle: Bundle): Uint8Array {
  return writeZip(bundle.files.map((f) => ({ name: `${bundle.id}/${f.name}`, content: f.content })));
}

/** What the browser saves: one `<id>.zip`, or every bundle file on its own. */
export function downloadFiles(bundle: Bundle, packaging: Packaging): DownloadFile[] {
  if (packaging === "zip") return [{ name: zipFileName(bundle.id), data: bundleZip(bundle), mediaType: "application/zip" }];
  return bundle.files.map((f) => ({ name: f.name, data: f.content, mediaType: f.mediaType }));
}

// ======================================================================= compute files

/** A finished compute job for the molecule being exported. */
export interface ComputeSource {
  readonly jobId: string;
  readonly result: ComputeResult;
}

export type ComputeFileRequest =
  | { readonly kind: "molden"; readonly method: "GET"; readonly path: string }
  | {
      readonly kind: "cube";
      readonly method: "POST";
      readonly path: string;
      /** "HOMO" or "LUMO"; becomes the file name part (`<id>-HOMO.cube`). */
      readonly orbital: string;
      readonly orbitalRef: OrbitalRef;
      readonly body: { readonly index: number; readonly spin: OrbitalRef["spin"]; readonly size: number };
    };

/** Grid points per axis of the molecular-orbital cube files (the element bundle uses 40 as well). */
export const MO_CUBE_SIZE = 40;

/**
 * Requests for the compute-service files of a molecule bundle (ADR 0007, export endpoints):
 * GET /jobs/{id}/molden and POST /jobs/{id}/cube for the HOMO and the LUMO.
 */
export function computeFileRequests(source: ComputeSource | undefined, formats: readonly BundleFormat[], size = MO_CUBE_SIZE): ComputeFileRequest[] {
  if (!source) return [];
  const job = `/jobs/${encodeURIComponent(source.jobId)}`;
  const requests: ComputeFileRequest[] = [];
  if (formats.includes("molden") && source.result.orbitals) requests.push({ kind: "molden", method: "GET", path: `${job}/molden` });
  if (formats.includes("cube")) {
    for (const [orbital, ref] of [
      ["HOMO", source.result.orbitals?.homo],
      ["LUMO", source.result.orbitals?.lumo],
    ] as const) {
      if (ref) requests.push({ kind: "cube", method: "POST", path: `${job}/cube`, orbital, orbitalRef: ref, body: { index: ref.index, spin: ref.spin, size } });
    }
  }
  return requests;
}

/** Name of the file a request produces, for messages: `<id>.molden`, `<id>-HOMO.cube`. */
export function requestFileName(id: string, request: ComputeFileRequest): string {
  return request.kind === "molden" ? `${id}.molden` : `${id}-${request.orbital}.cube`;
}

export type ComputeFileProblem =
  /** The service did not answer (or was known to be offline); nothing was fetched. */
  | { readonly kind: "offline" }
  /** The service answered with an error for one file. */
  | { readonly kind: "failed"; readonly request: ComputeFileRequest; readonly status: number | undefined; readonly detail: string };

export interface ComputeFiles {
  readonly molden: string | undefined;
  readonly cubes: { readonly orbital: string; readonly content: string; readonly description: string }[];
  readonly problems: readonly ComputeFileProblem[];
}

const HARTREE_IN_EV = 27.211386245981;

function cubeDescription(request: Extract<ComputeFileRequest, { kind: "cube" }>, methodLabel: string): string {
  const ref = request.orbitalRef;
  const eV = (ref.energy_hartree * HARTREE_IN_EV).toFixed(3);
  return (
    `Molecular orbital ${request.orbital} (${ref.spin} spin, 0-based index ${ref.index}, ε = ${ref.energy_hartree} hartree = ${eV} eV) ` +
    `from the compute service (${methodLabel}, Tier B); ${request.body.size}³ grid, bohr, ψ in bohr^-3/2.`
  );
}

type Fetch = typeof fetch;

/**
 * Fetches the Molden and cube files. When the service is known to be offline nothing is requested;
 * when the first request cannot reach it the rest are skipped. Either way the export goes on
 * without these files and the problem is reported.
 */
export async function fetchComputeFiles(
  requests: readonly ComputeFileRequest[],
  options: { readonly baseUrl: string; readonly online: boolean; readonly methodLabel: string; readonly fetcher?: Fetch; readonly signal?: AbortSignal; readonly timeoutMs?: number },
): Promise<ComputeFiles> {
  const files: { molden: string | undefined; cubes: ComputeFiles["cubes"]; problems: ComputeFileProblem[] } = { molden: undefined, cubes: [], problems: [] };
  if (requests.length === 0) return files;
  if (!options.online) return { ...files, problems: [{ kind: "offline" }] };
  const fetcher = options.fetcher ?? ((...args: Parameters<Fetch>) => fetch(...args));
  for (const request of requests) {
    // An abort that arrived before this request never fires the listener below.
    if (options.signal?.aborted) throw new DOMException("Export aborted", "AbortError");
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
    let response: Response;
    try {
      response = await fetcher(`${options.baseUrl}${request.path}`, {
        method: request.method,
        signal: controller.signal,
        ...(request.kind === "cube" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(request.body) } : {}),
      });
    } catch {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (options.signal?.aborted) throw new DOMException("Export aborted", "AbortError");
      // Unreachable service or timeout: the remaining requests would fail the same way.
      return { molden: files.molden, cubes: files.cubes, problems: [...files.problems, { kind: "offline" }] };
    }
    try {
      const text = await response.text();
      if (!response.ok) {
        let detail: string | undefined;
        try {
          detail = errorDetail(JSON.parse(text));
        } catch {
          detail = undefined;
        }
        files.problems.push({ kind: "failed", request, status: response.status, detail: detail ?? `HTTP ${response.status}` });
      } else if (request.kind === "molden") {
        files.molden = text;
      } else {
        files.cubes.push({ orbital: request.orbital, content: text, description: cubeDescription(request, options.methodLabel) });
      }
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }
  return files;
}

// ======================================================================= molecule compute result

/**
 * The compute result in the shape core's moleculeBundle reads, with its atoms in molecule order.
 * The builder submits atoms in molecule order (`atomIds`); a result for a different atom set is
 * not used (undefined), and a reordered one is put back into molecule order.
 */
export function alignedComputeResult(
  result: ComputeResult | undefined,
  requestAtomIds: readonly string[] | undefined,
  moleculeAtomIds: readonly string[],
): ComputeResultInput | undefined {
  if (!result || !requestAtomIds || requestAtomIds.length !== moleculeAtomIds.length) return undefined;
  const position = new Map(requestAtomIds.map((id, i) => [id, i]));
  if (position.size !== requestAtomIds.length || !moleculeAtomIds.every((id) => position.has(id))) return undefined;
  const atoms = result.geometry?.atoms;
  if (!atoms) return { ...result };
  if (atoms.length !== requestAtomIds.length) {
    // A geometry that cannot be mapped to the atoms is left out; the rest of the result stays.
    const { geometry: _dropped, ...rest } = result;
    return { ...rest };
  }
  return { ...result, geometry: { ...result.geometry!, atoms: moleculeAtomIds.map((id) => atoms[position.get(id)!]!) } };
}

/** Whether the computed coordinates can be exported (the result has one position per atom). */
export function hasComputedGeometry(result: ComputeResultInput | undefined): boolean {
  return (result?.geometry?.atoms.length ?? 0) > 0;
}
