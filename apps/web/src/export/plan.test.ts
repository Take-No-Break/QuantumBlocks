import { elementBundle, moleculeBundle, readZip, type Bundle } from "@quantumblocks/core";
import { describe, expect, it, vi } from "vitest";
// Node-only helpers of the core export tests: element records and molecules built as the app builds them.
import { bySymbol, moleculeInput, SAMPLE_H2O_RESULT, sources } from "../../../../packages/core/src/export/test-fixtures.js";
import type { ComputeResult } from "../compute/types.js";
import {
  alignedComputeResult,
  availableFormats,
  bundleZip,
  computeFileRequests,
  downloadFiles,
  effectiveFormats,
  fetchComputeFiles,
  formatsFor,
  hasComputedGeometry,
  moleculeBundleId,
  requestFileName,
  zipFileName,
  type ComputeSource,
} from "./plan.js";

const result = SAMPLE_H2O_RESULT as unknown as ComputeResult;
const source: ComputeSource = { jobId: "job 7", result };
const BASE = "http://127.0.0.1:8765";

function textResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain" } });
}

/** A fake compute service: records the requests and answers each path with the given handler. */
function fakeService(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe("formats", () => {
  it("offers the ADR 0008 formats for each kind, all chosen by default", () => {
    expect(formatsFor("element")).toEqual(["json", "glb", "cube", "svg", "formulas"]);
    expect(formatsFor("molecule")).toEqual(["json", "glb", "cube", "svg", "formulas", "xyz", "sdf", "molden"]);
  });

  it("offers cube and Molden for a molecule only with a compute job", () => {
    expect(availableFormats("molecule", false)).toEqual(["json", "glb", "svg", "formulas", "xyz", "sdf"]);
    expect(availableFormats("molecule", true)).toEqual(formatsFor("molecule"));
    // Element cube files are Tier A and need no service.
    expect(availableFormats("element", false)).toEqual(formatsFor("element"));
  });

  it("keeps the chosen formats in canonical order and drops unavailable ones", () => {
    const chosen = new Set(["molden", "xyz", "json", "cube"] as const);
    expect(effectiveFormats("molecule", chosen, true)).toEqual(["json", "cube", "xyz", "molden"]);
    expect(effectiveFormats("molecule", chosen, false)).toEqual(["json", "xyz"]);
    expect(effectiveFormats("element", new Set(), false)).toEqual([]);
  });
});

describe("bundle id and file names", () => {
  it("uses the formula, with the charge appended", () => {
    expect(moleculeBundleId("H2O")).toBe("H2O");
    expect(moleculeBundleId("H4N", 1)).toBe("H4N+1");
    expect(moleculeBundleId("O", -2)).toBe("O-2");
  });

  it("falls back to a safe name", () => {
    expect(moleculeBundleId("")).toBe("molecule");
    expect(moleculeBundleId("…")).toBe("molecule");
    expect(moleculeBundleId("C₆H₆")).toBe("CH");
    expect(moleculeBundleId("X".repeat(100))).toMatch(/^X{56}$/);
  });

  it("names the archive <id>.zip", () => {
    expect(zipFileName("O")).toBe("O.zip");
    expect(zipFileName("H2O")).toBe("H2O.zip");
  });
});

describe("compute file requests", () => {
  it("asks for the Molden file and the HOMO and LUMO cubes", () => {
    const requests = computeFileRequests(source, ["json", "cube", "molden"]);
    expect(requests).toEqual([
      { kind: "molden", method: "GET", path: "/jobs/job%207/molden" },
      {
        kind: "cube",
        method: "POST",
        path: "/jobs/job%207/cube",
        orbital: "HOMO",
        orbitalRef: { spin: "alpha", index: 4, energy_hartree: -0.2589 },
        body: { index: 4, spin: "alpha", size: 40 },
      },
      {
        kind: "cube",
        method: "POST",
        path: "/jobs/job%207/cube",
        orbital: "LUMO",
        orbitalRef: { spin: "alpha", index: 5, energy_hartree: 0.0113 },
        body: { index: 5, spin: "alpha", size: 40 },
      },
    ]);
    expect(requests.map((r) => requestFileName("H2O", r))).toEqual(["H2O.molden", "H2O-HOMO.cube", "H2O-LUMO.cube"]);
  });

  it("asks only for the chosen formats", () => {
    expect(computeFileRequests(source, ["json", "xyz"])).toEqual([]);
    expect(computeFileRequests(source, ["molden"]).map((r) => r.kind)).toEqual(["molden"]);
    expect(computeFileRequests(source, ["cube"], 24).map((r) => (r.kind === "cube" ? r.body.size : 0))).toEqual([24, 24]);
  });

  it("asks for nothing without a job, and for no cube without HOMO/LUMO", () => {
    expect(computeFileRequests(undefined, ["cube", "molden"])).toEqual([]);
    const noLumo = { jobId: "1", result: { ...result, orbitals: { ...result.orbitals!, lumo: null } } };
    expect(computeFileRequests(noLumo, ["cube"]).map((r) => (r.kind === "cube" ? r.orbital : r.kind))).toEqual(["HOMO"]);
    const noOrbitals = { jobId: "1", result: { ...result, orbitals: undefined } } as unknown as ComputeSource;
    expect(computeFileRequests(noOrbitals, ["cube", "molden"])).toEqual([]);
  });
});

describe("fetchComputeFiles", () => {
  const requests = computeFileRequests(source, ["cube", "molden"]);

  it("sends GET for Molden and POST with a JSON body for each cube", async () => {
    const { fetcher, calls } = fakeService((url, init) =>
      textResponse(url.endsWith("/molden") ? "[Molden Format]\n" : `cube ${String(init.body)}\n`),
    );
    const files = await fetchComputeFiles(requests, { baseUrl: BASE, online: true, methodLabel: "B3LYP/def2-SVP", fetcher });
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ["GET", `${BASE}/jobs/job%207/molden`],
      ["POST", `${BASE}/jobs/job%207/cube`],
      ["POST", `${BASE}/jobs/job%207/cube`],
    ]);
    expect(calls[0]!.init.body).toBeUndefined();
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ index: 4, spin: "alpha", size: 40 });
    expect(calls[1]!.init.headers).toEqual({ "Content-Type": "application/json" });
    expect(files.molden).toBe("[Molden Format]\n");
    expect(files.cubes.map((c) => c.orbital)).toEqual(["HOMO", "LUMO"]);
    expect(files.cubes[0]!.content).toBe('cube {"index":4,"spin":"alpha","size":40}\n');
    expect(files.cubes[0]!.description).toContain("HOMO (alpha spin, 0-based index 4, ε = -0.2589 hartree = -7.045 eV)");
    expect(files.cubes[0]!.description).toContain("B3LYP/def2-SVP");
    expect(files.problems).toEqual([]);
  });

  it("requests nothing while the service is offline and reports it", async () => {
    const { fetcher } = fakeService(() => textResponse(""));
    const files = await fetchComputeFiles(requests, { baseUrl: BASE, online: false, methodLabel: "m", fetcher });
    expect(fetcher).not.toHaveBeenCalled();
    expect(files).toEqual({ molden: undefined, cubes: [], problems: [{ kind: "offline" }] });
  });

  it("stops at the first unreachable request and reports the service offline", async () => {
    const { fetcher } = fakeService(() => {
      throw new TypeError("Failed to fetch");
    });
    const files = await fetchComputeFiles(requests, { baseUrl: BASE, online: true, methodLabel: "m", fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(files.problems).toEqual([{ kind: "offline" }]);
  });

  it("keeps the files it got when a later request cannot reach the service", async () => {
    let n = 0;
    const { fetcher } = fakeService(() => {
      if (n++ === 0) return textResponse("[Molden Format]\n");
      throw new TypeError("Failed to fetch");
    });
    const files = await fetchComputeFiles(requests, { baseUrl: BASE, online: true, methodLabel: "m", fetcher });
    expect(files.molden).toBe("[Molden Format]\n");
    expect(files.cubes).toEqual([]);
    expect(files.problems).toEqual([{ kind: "offline" }]);
  });

  it("reports an HTTP error per file with the service's detail and goes on", async () => {
    const { fetcher } = fakeService((url) =>
      url.endsWith("/molden")
        ? new Response(JSON.stringify({ detail: "job has no stored wavefunction" }), { status: 409 })
        : textResponse("cube\n"),
    );
    const files = await fetchComputeFiles(requests, { baseUrl: BASE, online: true, methodLabel: "m", fetcher });
    expect(files.molden).toBeUndefined();
    expect(files.cubes).toHaveLength(2);
    expect(files.problems).toEqual([{ kind: "failed", request: requests[0], status: 409, detail: "job has no stored wavefunction" }]);
  });

  it("uses the HTTP status when the error body is not JSON", async () => {
    const { fetcher } = fakeService(() => textResponse("Internal Server Error", 500));
    const files = await fetchComputeFiles([requests[1]!], { baseUrl: BASE, online: true, methodLabel: "m", fetcher });
    expect(files.problems).toEqual([{ kind: "failed", request: requests[1], status: 500, detail: "HTTP 500" }]);
  });

  it("rejects when the caller aborts", async () => {
    const controller = new AbortController();
    const { fetcher } = fakeService((_url, init) => {
      controller.abort();
      if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return textResponse("");
    });
    await expect(fetchComputeFiles(requests, { baseUrl: BASE, online: true, methodLabel: "m", fetcher, signal: controller.signal })).rejects.toThrow(
      "Export aborted",
    );
  });

  it("sends nothing when the caller aborted before the first request", async () => {
    const controller = new AbortController();
    controller.abort();
    const { fetcher, calls } = fakeService(() => textResponse("late"));
    await expect(fetchComputeFiles(requests, { baseUrl: BASE, online: true, methodLabel: "m", fetcher, signal: controller.signal })).rejects.toThrow(
      "Export aborted",
    );
    expect(calls).toHaveLength(0);
  });

  it("aborts the request in flight when the caller aborts", async () => {
    const controller = new AbortController();
    const seen: AbortSignal[] = [];
    // Like fetch: pending until the request signal aborts, then rejects.
    const fetcher = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        seen.push(init!.signal!);
        init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      })) as typeof fetch;
    const pending = fetchComputeFiles(requests, { baseUrl: BASE, online: true, methodLabel: "m", fetcher, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow("Export aborted");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.aborted).toBe(true);
  });

  it("does nothing without requests", async () => {
    const { fetcher } = fakeService(() => textResponse(""));
    expect(await fetchComputeFiles([], { baseUrl: BASE, online: false, methodLabel: "m", fetcher })).toEqual({ molden: undefined, cubes: [], problems: [] });
  });
});

describe("alignedComputeResult", () => {
  const ids = ["a1", "a2", "a3"];

  it("keeps a result whose atoms are in molecule order", () => {
    const aligned = alignedComputeResult(result, ids, ids);
    expect(aligned?.geometry?.atoms.map((a) => a.symbol)).toEqual(["O", "H", "H"]);
    expect(hasComputedGeometry(aligned)).toBe(true);
  });

  it("puts a reordered result back into molecule order", () => {
    const aligned = alignedComputeResult(result, ["a2", "a1", "a3"], ["a1", "a2", "a3"]);
    expect(aligned?.geometry?.atoms.map((a) => a.position)).toEqual([
      [0, 0.7571, -0.4776],
      [0, 0, 0.1194],
      [0, -0.7571, -0.4776],
    ]);
  });

  it("drops a result for other atoms", () => {
    expect(alignedComputeResult(result, ["a1", "a2"], ids)).toBeUndefined();
    expect(alignedComputeResult(result, ["a1", "a2", "x"], ids)).toBeUndefined();
    expect(alignedComputeResult(result, ["a1", "a1", "a2"], ids)).toBeUndefined();
    expect(alignedComputeResult(result, undefined, ids)).toBeUndefined();
    expect(alignedComputeResult(undefined, ids, ids)).toBeUndefined();
  });

  it("drops only a geometry that does not fit the atoms", () => {
    const short = { ...result, geometry: { ...result.geometry!, atoms: result.geometry!.atoms.slice(0, 2) } };
    const aligned = alignedComputeResult(short, ids, ids);
    expect(aligned?.geometry).toBeUndefined();
    expect(aligned?.scf?.energy_hartree).toBe(-76.32);
    expect(hasComputedGeometry(aligned)).toBe(false);
  });
});

describe("download files", () => {
  const bundle: Bundle = {
    id: "H2O",
    files: [
      { name: "README.md", content: "# H2O\n", mediaType: "text/markdown; charset=utf-8" },
      { name: "H2O.glb", content: new Uint8Array([103, 108, 84, 70]), mediaType: "model/gltf-binary" },
    ],
  };

  it("saves one <id>.zip holding the bundle directory <id>/", () => {
    const [zip, ...rest] = downloadFiles(bundle, "zip");
    expect(rest).toEqual([]);
    expect(zip!.name).toBe("H2O.zip");
    expect(zip!.mediaType).toBe("application/zip");
    const entries = readZip(zip!.data as Uint8Array);
    expect(entries.map((e) => e.name)).toEqual(["H2O/README.md", "H2O/H2O.glb"]);
    expect(new TextDecoder().decode(entries[0]!.data)).toBe("# H2O\n");
    expect([...entries[1]!.data]).toEqual([103, 108, 84, 70]);
  });

  it("saves every file on its own", () => {
    expect(downloadFiles(bundle, "files")).toEqual([
      { name: "README.md", data: "# H2O\n", mediaType: "text/markdown; charset=utf-8" },
      { name: "H2O.glb", data: bundle.files[1]!.content, mediaType: "model/gltf-binary" },
    ]);
  });
});

describe("bundles as the dialogs build them", () => {
  it("element: O with the chosen formats and the shown orbitals", () => {
    const bundle = elementBundle(bySymbol.get("O")!, { formats: ["json", "cube", "svg"], orbitals: ["2p_x"], gridSize: 24, cubeSize: 8, sources });
    expect(bundle.files.map((f) => f.name)).toEqual(["README.md", "O.json", "O-2px.cube", "O-valence.svg", "O-slots.svg"]);
    const names = readZip(bundleZip(bundle)).map((e) => e.name);
    expect(names).toEqual(bundle.files.map((f) => `O/${f.name}`));
  });

  it("molecule: H2O with the fetched Molden and HOMO/LUMO cube files", async () => {
    const formats = effectiveFormats("molecule", new Set(formatsFor("molecule")), true);
    const { fetcher } = fakeService((url) => textResponse(url.endsWith("/molden") ? "[Molden Format]\n" : " cube\n comment\n"));
    const files = await fetchComputeFiles(computeFileRequests(source, formats), { baseUrl: BASE, online: true, methodLabel: "B3LYP/def2-SVP", fetcher });
    const input = moleculeInput("H2O");
    const compute = alignedComputeResult(
      result,
      input.molecule.atoms.map((a) => a.id),
      input.molecule.atoms.map((a) => a.id),
    );
    const bundle = moleculeBundle(
      { ...input, id: "H2O", compute: compute!, geometrySource: "computed", cubes: files.cubes, molden: files.molden! },
      { formats, sources },
    );
    const names = bundle.files.map((f) => f.name);
    expect(names).toContain("H2O.molden");
    expect(names).toContain("H2O-HOMO.cube");
    expect(names).toContain("H2O-LUMO.cube");
    expect(names).toContain("H2O.xyz");
    expect(names).toContain("H2O.sdf");
    expect(bundle.files.find((f) => f.name === "H2O.molden")!.content).toBe("[Molden Format]\n");
    const readme = bundle.files.find((f) => f.name === "README.md")!.content as string;
    expect(readme).toContain("H2O-HOMO.cube");
  });

  it("molecule without the service: no Molden or cube files, everything else", async () => {
    const formats = effectiveFormats("molecule", new Set(formatsFor("molecule")), true);
    const files = await fetchComputeFiles(computeFileRequests(source, formats), { baseUrl: BASE, online: false, methodLabel: "m" });
    const input = moleculeInput("H2O");
    const bundle = moleculeBundle({ ...input, id: "H2O", geometrySource: "builder" }, { formats, sources });
    const names = bundle.files.map((f) => f.name);
    expect(files.problems).toEqual([{ kind: "offline" }]);
    expect(names.some((n) => n.endsWith(".molden") || n.endsWith(".cube"))).toBe(false);
    expect(names).toEqual(expect.arrayContaining(["README.md", "H2O.json", "H2O.glb", "formulas.json", "H2O.xyz", "H2O.sdf"]));
  });
});

