// A small pool of mesh workers with a cache keyed by (n, l, m, fraction, grid size).
import type { MeshRequest, MeshResponse } from "./mesh.worker.js";

export type UnitMesh = Omit<MeshResponse, "id" | "error">;

export const GRID_SIZE = 56;

const workers: Worker[] = [];
const pending = new Map<number, { resolve: (m: UnitMesh) => void; reject: (e: Error) => void }>();
const cache = new Map<string, Promise<UnitMesh>>();
let nextId = 0;

function worker(index: number): Worker {
  let w = workers[index];
  if (!w) {
    w = new Worker(new URL("./mesh.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (event: MessageEvent<MeshResponse>) => {
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      if (event.data.error) job.reject(new Error(event.data.error));
      else job.resolve(event.data);
    };
    workers[index] = w;
  }
  return w;
}

const poolSize = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));

/** Unit-charge (Z_eff = 1) mesh of the real orbital (n, l, m); positions in bohr. */
export function unitMesh(n: number, l: number, m: number, fraction: number): Promise<UnitMesh> {
  const key = `${n}/${l}/${m}/${fraction}/${GRID_SIZE}`;
  let mesh = cache.get(key);
  if (!mesh) {
    const id = nextId++;
    const request: MeshRequest = { id, n, l, m, fraction, size: GRID_SIZE };
    mesh = new Promise<UnitMesh>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker(id % poolSize).postMessage(request);
    });
    mesh.catch(() => cache.delete(key));
    cache.set(key, mesh);
  }
  return mesh;
}
