import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadFile } from "./plan.js";
import { saveFiles } from "./run.js";

const files: DownloadFile[] = ["a.json", "b.xyz", "c.sdf", "d.glb"].map((name) => ({ name, mediaType: "text/plain", data: name }));

/** Names of the files whose `<a download>` link was clicked, in order. */
let clicked: string[];

beforeEach(() => {
  vi.useFakeTimers();
  clicked = [];
  // The tests run in Node: stand in for the two browser APIs saveFiles touches.
  vi.stubGlobal("document", {
    createElement: () => {
      const link = { href: "", download: "", rel: "", style: {}, click: () => clicked.push(link.download), remove: () => undefined };
      return link;
    },
    body: { append: () => undefined },
  });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("saveFiles", () => {
  it("saves every file, one at a time", async () => {
    const saving = saveFiles(files, new AbortController().signal);
    expect(clicked).toEqual(["a.json"]);
    await vi.advanceTimersByTimeAsync(250);
    expect(clicked).toEqual(["a.json", "b.xyz"]);
    await vi.advanceTimersByTimeAsync(5_000);
    await saving;
    expect(clicked).toEqual(["a.json", "b.xyz", "c.sdf", "d.glb"]);
  });

  it("stops the downloads still to come when the signal aborts between two files", async () => {
    const controller = new AbortController();
    const saving = saveFiles(files, controller.signal);
    const outcome = expect(saving).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(250);
    expect(clicked).toEqual(["a.json", "b.xyz"]);
    controller.abort();
    await outcome;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(clicked).toEqual(["a.json", "b.xyz"]);
  });

  it("saves nothing when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(saveFiles(files, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(clicked).toEqual([]);
  });
});
