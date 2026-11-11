// Orbital grids from the compute service, meshed in a worker and cached per
// (job, spin, index, grid size, probability fraction).
import { computeClient } from "./client.js";
import type { GridMeshRequest, GridMeshResponse } from "./gridMesh.worker.js";
import type { OrbitalGrid, Spin } from "./types.js";

/** Points per axis requested from the service (ADR 0007 allows up to 72). */
export const ORBITAL_GRID_SIZE = 64;

/**
 * Surfaces enclose this share of Σ ψ² on the grid, as the Tier A default (ADR 0005). The service's
 * grid has a 4-bohr margin, so the share is of the probability on the grid (reported as `integral`).
 */
export const MO_FRACTION = 0.9;

export interface ComputedOrbitalMesh {
  readonly positive: { positions: Float32Array; normals: Float32Array };
  readonly negative: { positions: Float32Array; normals: Float32Array };
  /** |ψ| of the surfaces, bohr^-3/2. */
  readonly level: number;
  /** Σ ψ² ΔV over the grid as reported by the service (≈ 1 when the grid holds the orbital). */
  readonly integral: number;
  /** Bounds of both surfaces, Å. */
  readonly bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] } | undefined;
}

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, { resolve: (m: GridMeshResponse) => void; reject: (e: Error) => void }>();
const cache = new Map<string, Promise<ComputedOrbitalMesh>>();
const CACHE_LIMIT = 48;

function meshWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL("./gridMesh.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<GridMeshResponse>) => {
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      if (event.data.error) job.reject(new Error(event.data.error));
      else job.resolve(event.data);
    };
  }
  return worker;
}

function meshGrid(grid: OrbitalGrid, fraction: number): Promise<GridMeshResponse> {
  const id = nextId++;
  const request: GridMeshRequest = { id, size: grid.size, spacing: grid.spacing, origin: grid.origin, values: grid.values, fraction };
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    meshWorker().postMessage(request);
  });
}

/** Fetches the orbital's grid from the service and meshes it at `fraction`. */
export function computedOrbitalMesh(jobId: string, spin: Spin, index: number, fraction = MO_FRACTION): Promise<ComputedOrbitalMesh> {
  const key = `${jobId}/${spin}/${index}/${ORBITAL_GRID_SIZE}/${fraction}`;
  let mesh = cache.get(key);
  if (!mesh) {
    mesh = computeClient.orbitalGrid(jobId, { index, spin, size: ORBITAL_GRID_SIZE }).then(async (grid) => {
      const m = await meshGrid(grid, fraction);
      if (!m.positive || !m.negative || m.level === undefined) throw new Error("Empty mesh");
      return { positive: m.positive, negative: m.negative, level: m.level, integral: grid.integral, bounds: m.bounds };
    });
    mesh.catch(() => cache.delete(key));
    cache.set(key, mesh);
    // Oldest first: Map keeps insertion order.
    while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  }
  return mesh;
}
