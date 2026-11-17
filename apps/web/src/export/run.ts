// Browser side of an export: build the bundle in a worker and hand the files to the browser.
import type { Bundle } from "@quantumblocks/core";
import type { BundleJob, BundleResponse } from "./bundle.worker.js";
import type { DownloadFile } from "./plan.js";

/** Builds a bundle in a dedicated worker; aborting the signal terminates the worker. */
export function buildBundle(job: BundleJob, signal?: AbortSignal): Promise<Bundle> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./bundle.worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new DOMException("Export aborted", "AbortError"));
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<BundleResponse>) => {
      finish();
      if (event.data.bundle) resolve(event.data.bundle);
      else reject(new Error(event.data.error ?? "The bundle worker returned nothing"));
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || "The bundle worker failed"));
    };
    worker.postMessage(job);
  });
}

/** Pause between separate downloads, so browsers do not drop all but the first. */
const DOWNLOAD_GAP_MS = 250;

/** Resolves after `ms`; rejects with an AbortError as soon as the signal aborts. */
function gap(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Export aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Saves files through a temporary object URL and an `<a download>` click. Aborting the signal
 * stops the downloads still to come (rejects with an AbortError); a download the browser has
 * already started cannot be taken back.
 */
export async function saveFiles(files: readonly DownloadFile[], signal?: AbortSignal): Promise<void> {
  for (let i = 0; i < files.length; i++) {
    if (signal?.aborted) throw new DOMException("Export aborted", "AbortError");
    const file = files[i]!;
    const part: BlobPart = typeof file.data === "string" ? file.data : new Uint8Array(file.data);
    const url = URL.createObjectURL(new Blob([part], { type: file.mediaType }));
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.append(link);
    link.click();
    link.remove();
    // The download has started from the URL by the time the click returns; revoke a little later.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    if (i < files.length - 1) await gap(DOWNLOAD_GAP_MS, signal);
  }
}
