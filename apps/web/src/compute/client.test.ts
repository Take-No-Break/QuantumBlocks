// Compute-service client: grid decoding, response parsing and request plumbing (ADR 0007).
import { describe, expect, it } from "vitest";
import { ComputeClient, ComputeError, computeBaseUrl, computeEnabled, decodeFloat32, projectUrl, errorDetail, parseJobStatus, parseMethods, parseOrbitalGrid } from "./client.js";

/** base64 of little-endian float32 values, as the service encodes them (numpy "<f4"). */
function encode(values: readonly number[]): string {
  const view = new DataView(new ArrayBuffer(4 * values.length));
  values.forEach((v, i) => view.setFloat32(4 * i, v, true));
  let binary = "";
  for (let i = 0; i < view.byteLength; i++) binary += String.fromCharCode(view.getUint8(i));
  return btoa(binary);
}

describe("orbital grid decoding", () => {
  it("decodes little-endian float32 values from base64", () => {
    // Fixed vector: bytes of 1.0f, -2.5f, 0.0f little-endian.
    expect([...decodeFloat32("AACAPwAAIMAAAAAA")]).toEqual([1, -2.5, 0]);
    const values = [0.125, -3.5e-7, 42, -0.0009765625, 1e-30];
    expect([...decodeFloat32(encode(values))]).toEqual([...Float32Array.from(values)]);
  });

  it("rejects data that is not a whole number of float32 values", () => {
    expect(() => decodeFloat32(btoa("abcde"))).toThrow(ComputeError);
  });

  it("parses a grid response and checks the value count against size³", () => {
    const values = Array.from({ length: 27 }, (_, i) => i / 10);
    const grid = parseOrbitalGrid({ origin: [-1, 0.5, 2], spacing: 0.25, size: 3, values: encode(values), integral: 0.998 });
    expect(grid.origin).toEqual([-1, 0.5, 2]);
    expect(grid.spacing).toBe(0.25);
    expect(grid.values).toHaveLength(27);
    expect(grid.values[13]).toBeCloseTo(1.3, 6);
    expect(grid.integral).toBe(0.998);
    expect(() => parseOrbitalGrid({ origin: [0, 0, 0], spacing: 0.25, size: 4, values: encode(values), integral: 1 })).toThrow(/expected 4³/);
    expect(() => parseOrbitalGrid({ origin: [0, 0], spacing: 0.25, size: 3, values: encode(values) })).toThrow(ComputeError);
  });
});

describe("response parsing", () => {
  it("reads the method catalog as the service sends it", () => {
    const methods = parseMethods([
      {
        id: "b3lyp/def2-svp",
        label: "B3LYP/def2-SVP",
        tier: "B",
        description: "B3LYP",
        citations: [{ citation: "Becke 1993" }],
        validation: "Bond lengths ±0.03 Å",
        available: true,
        elements: { max_z: 86, supported_z: [1, 6, 7, 8] },
      },
      { id: "gfn2-xtb", label: "GFN2-xTB", tier: "B′", available: false, elements: { max_z: 86 } },
      { label: "no id" },
    ]);
    expect(methods.map((m) => m.id)).toEqual(["b3lyp/def2-svp", "gfn2-xtb"]);
    expect(methods[0]).toMatchObject({ max_z: 86, supported_z: [1, 6, 7, 8], available: true, validation: "Bond lengths ±0.03 Å" });
    expect(methods[1]).toMatchObject({ available: false, max_z: 86, citations: [] });
    expect(methods[1]!.supported_z).toBeUndefined();
    expect(parseMethods({ methods: { "hf/def2-svp": { label: "HF" } } })).toMatchObject([{ id: "hf/def2-svp", label: "HF", tier: "B", available: true }]);
  });

  it("reads the job status with its progress events", () => {
    const status = parseJobStatus({ id: "abc", state: "running", events: [{ stage: "scf", step: 3, energy_hartree: -76.1 }], result: null });
    expect(status.state).toBe("running");
    expect(status.progress).toEqual([{ stage: "scf", step: 3, energy_hartree: -76.1 }]);
    expect(() => parseJobStatus({ id: "abc" })).toThrow(ComputeError);
  });

  it("carries has_wavefunction, which decides whether orbital surfaces can be requested", () => {
    expect(parseJobStatus({ id: "x", state: "done", progress: [], result: null, has_wavefunction: false }).has_wavefunction).toBe(false);
    expect(parseJobStatus({ id: "x", state: "done", progress: [], result: null, has_wavefunction: true }).has_wavefunction).toBe(true);
    expect(parseJobStatus({ id: "x", state: "done", progress: [], result: null }).has_wavefunction).toBeUndefined();
  });

  it("turns FastAPI error bodies into messages", () => {
    expect(errorDetail({ detail: "no job x" })).toBe("no job x");
    expect(errorDetail({ detail: [{ loc: ["body", "molecule", "multiplicity"], msg: "impossible" }, { loc: ["body"], msg: "bad" }] })).toBe(
      "molecule.multiplicity: impossible; bad",
    );
    expect(errorDetail({})).toBeUndefined();
  });

  it("takes the base URL from VITE_COMPUTE_URL", () => {
    expect(computeBaseUrl({})).toBe("http://127.0.0.1:8765");
    expect(computeBaseUrl({ VITE_COMPUTE_URL: " http://localhost:9000/ " })).toBe("http://localhost:9000");
  });

  it("disables the compute service only for VITE_COMPUTE_URL=off (shared copy)", () => {
    expect(computeEnabled({})).toBe(true);
    expect(computeEnabled({ VITE_COMPUTE_URL: "http://127.0.0.1:8765" })).toBe(true);
    expect(computeEnabled({ VITE_COMPUTE_URL: " OFF " })).toBe(false);
  });

  it("accepts only an http(s) project link", () => {
    expect(projectUrl({})).toBeUndefined();
    expect(projectUrl({ VITE_PROJECT_URL: " https://github.com/example/repo " })).toBe("https://github.com/example/repo");
    expect(projectUrl({ VITE_PROJECT_URL: "javascript:alert(1)" })).toBeUndefined();
    expect(projectUrl({ VITE_PROJECT_URL: "https://a b" })).toBeUndefined();
    expect(projectUrl({ VITE_PROJECT_URL: "https://#" })).toBeUndefined();
    expect(projectUrl({ VITE_PROJECT_URL: "ftp://example.com" })).toBeUndefined();
  });

  it("never touches the network when disabled (shared copy)", async () => {
    let calls = 0;
    const client = new ComputeClient("http://127.0.0.1:8765", (() => {
      calls++;
      return Promise.reject(new Error("must not be called"));
    }) as typeof fetch, false);
    await expect(client.health()).rejects.toThrow(/shared copy/);
    await expect(client.methods()).rejects.toThrow(/shared copy/);
    await expect(client.submit({} as never)).rejects.toThrow(/shared copy/);
    await expect(client.status("1")).rejects.toThrow(/shared copy/);
    await expect(client.cancel("1")).rejects.toThrow(/shared copy/);
    await expect(client.orbitalGrid("1", { index: 0, spin: 0, size: 8 } as never)).rejects.toThrow(/shared copy/);
    expect(calls).toBe(0);
  });
});

describe("ComputeClient", () => {
  function fakeFetch(routes: Record<string, { status?: number; body: unknown }>) {
    const calls: { url: string; method: string; body: unknown }[] = [];
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      const route = routes[`${method} ${url}`];
      if (!route) return new Response(JSON.stringify({ detail: "not found" }), { status: 404 });
      return new Response(JSON.stringify(route.body), { status: route.status ?? 200 });
    }) as typeof fetch;
    return { fetcher, calls };
  }

  it("submits, polls, cancels and fetches grids against the ADR endpoints", async () => {
    const base = "http://test";
    const { fetcher, calls } = fakeFetch({
      "POST http://test/jobs": { status: 202, body: { id: "j1" } },
      "GET http://test/jobs/j1": { body: { id: "j1", state: "done", events: [], result: { status: "ok" } } },
      "DELETE http://test/jobs/j1": { status: 409, body: { detail: "job j1 has already finished (done)" } },
      "POST http://test/jobs/j1/orbital-grid": { body: { origin: [0, 0, 0], spacing: 1, size: 2, values: encode([1, 2, 3, 4, 5, 6, 7, 8]), integral: 1 } },
    });
    const client = new ComputeClient(base, fetcher);
    const request = {
      kind: "atom" as const,
      molecule: { atoms: [{ symbol: "O", position: [0, 0, 0] as const }], charge: 0, multiplicity: 3 },
      method: "b3lyp/def2-svp",
      tasks: { optimize: false, frequencies: false, ledger: false },
      atom_multiplicities: { O: 3 },
      time_limit_s: 600,
    };
    expect(await client.submit(request)).toBe("j1");
    expect(calls[0]!.body).toEqual(request);
    expect((await client.status("j1")).state).toBe("done");
    await expect(client.cancel("j1")).rejects.toMatchObject({ status: 409, message: "job j1 has already finished (done)" });
    const grid = await client.orbitalGrid("j1", { index: 4, spin: "alpha", size: 2 });
    expect(calls.at(-1)!.body).toEqual({ index: 4, spin: "alpha", size: 2 });
    expect([...grid.values]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    await expect(client.status("missing")).rejects.toMatchObject({ status: 404 });
  });

  it("reports an unreachable service as a ComputeError", async () => {
    const client = new ComputeClient("http://test", (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch);
    await expect(client.health()).rejects.toBeInstanceOf(ComputeError);
  });
});
