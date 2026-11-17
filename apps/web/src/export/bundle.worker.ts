// Builds export bundles off the main thread (SPEC §9: the UI never blocks): the isosurface meshes of
// an element bundle take a noticeable time.
import { elementBundle, moleculeBundle, type Bundle, type ElementBundleOptions, type ElementRecord, type MoleculeBundleInput, type MoleculeBundleOptions } from "@quantumblocks/core";

export type BundleJob =
  | { readonly kind: "element"; readonly element: ElementRecord; readonly options: ElementBundleOptions }
  | { readonly kind: "molecule"; readonly input: MoleculeBundleInput; readonly options: MoleculeBundleOptions };

export interface BundleResponse {
  readonly bundle?: Bundle;
  readonly error?: string;
}

export function runBundleJob(job: BundleJob): Bundle {
  return job.kind === "element" ? elementBundle(job.element, job.options) : moleculeBundle(job.input, job.options);
}

self.onmessage = (event: MessageEvent<BundleJob>) => {
  try {
    const bundle = runBundleJob(event.data);
    // Each buffer once: two files may share one, and a duplicate in the transfer list throws.
    const buffers = [...new Set(bundle.files.flatMap((f) => (typeof f.content === "string" ? [] : [f.content.buffer as ArrayBuffer])))];
    (self as unknown as Worker).postMessage({ bundle } satisfies BundleResponse, buffers);
  } catch (error) {
    (self as unknown as Worker).postMessage({ error: error instanceof Error ? error.message : String(error) } satisfies BundleResponse);
  }
};
