// Access to the generated datasets in data/ (never edited by hand; see tools/data-pipeline).
import type { ElementIndex, ElementRecord } from "@quantumblocks/core";
import indexJson from "../../../data/elements.json";
import manifestJson from "../../../data/manifest.json";

export interface Citation {
  readonly name: string;
  readonly citation: string;
  readonly doi: string | null;
  readonly terms?: string;
  readonly used_for?: string;
}

export interface Manifest {
  readonly generated_by: string;
  readonly datasets: Readonly<Record<string, Citation>>;
  readonly methods: Readonly<Record<string, Citation>>;
  readonly status_values: Readonly<Record<string, string>>;
  readonly known_gaps: readonly string[];
}

export const elementIndex = indexJson as unknown as ElementIndex;
export const manifest = manifestJson as unknown as Manifest;

// One lazily loaded chunk per element file.
const elementFiles = import.meta.glob<ElementRecord>("../../../data/elements/*.json", { import: "default" });

const cache = new Map<number, Promise<ElementRecord>>();

export function loadElement(z: number): Promise<ElementRecord> {
  let pending = cache.get(z);
  if (!pending) {
    const entry = elementIndex.elements.find((e) => e.Z === z);
    const loader = entry && elementFiles[`../../../data/${entry.file}`];
    if (!loader) return Promise.reject(new Error(`No data file for Z = ${z}`));
    pending = loader();
    cache.set(z, pending);
    // A failed load (network, redeployed chunk) must not stay cached, so a later call can retry.
    pending.catch(() => cache.delete(z));
  }
  return pending;
}

export function citationFor(id: string): Citation | undefined {
  return manifest.datasets[id] ?? manifest.methods[id];
}
