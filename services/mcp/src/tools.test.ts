// Unit tests of the shared tool implementations (in process; the compute service is faked).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseCube, parseGlb, readZip } from "@quantumblocks/core";
import { ComputeService, type Fetch } from "./compute-client.ts";
import { DataStore } from "./data.ts";
import { ToolError } from "./errors.ts";
import { MoleculeStore, portableNameProblem } from "./molecules.ts";
import { createContext, findTool, MAX_INLINE_PAYLOAD_BYTES, runTool, TOOLS, writeBundle, type CallOptions, type ToolContext } from "./tools.ts";

const scratch = mkdtempSync(join(tmpdir(), "qb-mcp-tools-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A compute service that is never reachable (connection refused). */
const offlineFetch: Fetch = async () => {
  throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
};

function context(fetcher: Fetch = offlineFetch, extra: Partial<ToolContext> = {}): ToolContext {
  return createContext({
    data: new DataStore(),
    molecules: new MoleculeStore(),
    compute: new ComputeService("http://127.0.0.1:9", fetcher, async () => {}),
    cwd: scratch,
    defaultExportDir: "exports",
    ...extra,
  });
}

async function call(ctx: ToolContext, name: string, args: unknown, options: CallOptions = {}) {
  return runTool(ctx, findTool(name)!, args, options);
}

async function callError(ctx: ToolContext, name: string, args: unknown, options: CallOptions = {}): Promise<ToolError> {
  try {
    await call(ctx, name, args, options);
  } catch (error) {
    expect(error).toBeInstanceOf(ToolError);
    return error as ToolError;
  }
  throw new Error(`${name} did not fail`);
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fake ADR 0007 result for the H2O template (placeholder numbers, not a calculation). */
function fakeH2OResult() {
  return {
    schema: "quantumblocks/compute-result/1",
    status: "ok",
    messages: [],
    method: { id: "hf/def2-svp", label: "HF/def2-SVP (fake)", tier: "B", citations: [] },
    program: {},
    input: { tasks: { optimize: true, frequencies: true } },
    geometry: {
      atoms: [
        { symbol: "O", position: [0, 0, 0.1] },
        { symbol: "H", position: [0, 0.75, -0.47] },
        { symbol: "H", position: [0, -0.75, -0.47] },
      ],
      optimized: true,
      converged: true,
    },
    scf: { energy_hartree: -76.0, converged: true, s2: 0, s2_ideal: 0, stable: true, stable_external: true, restricted: true },
    orbitals: { channels: [], homo: { spin: "alpha", index: 4, energy_hartree: -0.5 }, lumo: { spin: "alpha", index: 5, energy_hartree: 0.2 }, gap_eV: 19.05 },
    frequencies: { wavenumbers_cm1: [1700, 4000, 4100], imaginary_count: 0, near_zero_imaginary: [], zpe_hartree: 0.02, thermal_enthalpy_correction_hartree: 0.003 },
    ledger: { entries: [{ kind: "electronic", value_kJ: -900, detail: "" }], total_kJ: -900, closure_error_kJ: 0, atoms: [] },
    stability: { bound: true, survives_optimization: true, minimum: "minimum", imaginary_count: 0, gap_eV: 19.05, warnings: [] },
    timing_s: {},
  };
}

/** A fake compute service: the job is running for `runningPolls` polls, then done. */
function fakeService(runningPolls: number) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  let polls = 0;
  const fetcher: Fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ method, url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    if (method === "POST" && url.endsWith("/jobs")) return json({ id: "job-1" });
    if (method === "GET" && url.endsWith("/jobs/job-1")) {
      polls++;
      return polls <= runningPolls ? json({ id: "job-1", state: "running", progress: [{ stage: "scf" }] }) : json({ id: "job-1", state: "done", progress: [], result: fakeH2OResult() });
    }
    if (method === "GET" && url.endsWith("/jobs/job-1/molden")) return new Response("[Molden Format]\n[Atoms] AU\n", { status: 200 });
    if (method === "POST" && url.endsWith("/jobs/job-1/cube")) return new Response("fake cube\n", { status: 200 });
    if (url.includes("/jobs/unknown")) return json({ detail: "job unknown not found" }, 404);
    return json({ detail: "not found" }, 404);
  };
  return { fetcher, calls };
}

describe("registry", () => {
  it("has exactly the ADR 0008 tools, read-only except export", () => {
    expect(TOOLS.map((t) => t.name)).toEqual(["list_elements", "get_element", "get_orbital", "get_glyph", "build_molecule", "compute", "export"]);
    expect(TOOLS.filter((t) => !t.readOnly).map((t) => t.name)).toEqual(["export"]);
  });

  it("rejects invalid arguments with a readable invalid-input error", async () => {
    const error = await callError(context(), "get_orbital", { symbol: "O", n: 2, l: 1, m: 1, format: "png" });
    expect(error.code).toBe("invalid-input");
    expect(error.message).toContain("format");
  });
});

describe("element tools", () => {
  it("list_elements returns 118 elements and filters", async () => {
    const ctx = context();
    expect((await call(ctx, "list_elements", {})).count).toBe(118);
    const halogens = await call(ctx, "list_elements", { group: 17 });
    expect((halogens.elements as { symbol: string }[]).map((e) => e.symbol)).toEqual(["F", "Cl", "Br", "I", "At", "Ts"]);
    const oxygen = await call(ctx, "list_elements", { query: "oxygen" });
    expect(oxygen.elements).toMatchObject([{ Z: 8, symbol: "O", block: "p", configuration_status: "evaluated" }]);
  });

  it("get_element gives the bundle JSON with the acceptance facts for O", async () => {
    const ctx = context();
    const o = (await call(ctx, "get_element", { symbol: "o" })) as { schema: string; summary: Record<string, unknown> };
    expect(o.schema).toBe("quantumblocks/export/1");
    expect(o.summary).toMatchObject({ symbol: "O", unpaired_electrons: 2, valence_electrons: 6, glyph_corners: { valence: 6, slots: 8 } });
    const summary = await call(ctx, "get_element", { symbol: "8", detail: "summary" });
    expect(Object.keys(summary)).not.toContain("element");
    expect(summary.summary).toEqual(o.summary);
  });

  it("get_element reports an unknown symbol", async () => {
    expect((await callError(context(), "get_element", { symbol: "Xx" })).code).toBe("unknown-element");
  });

  it("get_orbital json: 2p_x of O is positive on +x with one angular node", async () => {
    const r = await call(context(), "get_orbital", { symbol: "O", n: 2, l: 1, m: 1 });
    expect(r).toMatchObject({ label: "2p_x", zeff: 4.55, radial_nodes: 0, angular_nodes: 1, occupancy: 2, tier: "A" });
    expect((r.psi_on_axes_at_mean_radius as Record<string, number>)["+x"]).toBeGreaterThan(0);
    // ⟨r⟩ = n²/Z_eff · (3/2 − l(l+1)/(2n²)) for a hydrogen-like orbital
    expect(r.mean_radius_bohr).toBeCloseTo((4 / 4.55) * (1.5 - 2 / 8), 12);
    expect((r.formulas as { id: string }[]).map((f) => f.id)).toContain("orbital.psi");
  });

  it("get_orbital cube and glb are well-formed", async () => {
    const ctx = context();
    const cube = await call(ctx, "get_orbital", { symbol: "O", n: 2, l: 1, m: 0, format: "cube", grid_size: 12 });
    const parsed = parseCube(cube.cube as string);
    expect(parsed.counts).toEqual([12, 12, 12]);
    const glb = await call(ctx, "get_orbital", { symbol: "O", n: 2, l: 1, m: 0, format: "glb", grid_size: 24 });
    const bytes = new Uint8Array(Buffer.from(glb.glb_base64 as string, "base64"));
    expect(bytes.byteLength).toBe(glb.glb_bytes);
    const parsedGlb = parseGlb(bytes);
    expect((parsedGlb.json as { asset: { version: string } }).asset.version).toBe("2.0");
  });

  it("get_orbital refuses an inline cube above the size limit and points to export", async () => {
    const ctx = context();
    // The largest grid the schema allows: the cube text would be about 6.9 MB.
    const error = await callError(ctx, "get_orbital", { symbol: "O", n: 2, l: 1, m: 0, format: "cube", grid_size: 80 });
    expect(error.code).toBe("too-large");
    expect(error.message).toContain("export");
    expect(error.message).toContain('"orbitals": ["2p_z"]');
    expect(error.details).toMatchObject({ format: "cube", grid_size: 80, limit_bytes: MAX_INLINE_PAYLOAD_BYTES });
    // A grid that fits is still returned inline, below the limit.
    const ok = await call(ctx, "get_orbital", { symbol: "O", n: 2, l: 1, m: 0, format: "cube", grid_size: 56 });
    expect(Buffer.byteLength(ok.cube as string)).toBeLessThanOrEqual(MAX_INLINE_PAYLOAD_BYTES);
  });

  it("get_orbital glb at the largest grid stays within the inline limit or is refused as too-large", async () => {
    const ctx = context();
    for (const args of [
      { symbol: "O", n: 2, l: 1, m: 0 },
      { symbol: "U", n: 5, l: 3, m: 0 },
    ]) {
      try {
        const r = await call(ctx, "get_orbital", { ...args, format: "glb", grid_size: 80 });
        expect((r.glb_base64 as string).length).toBeLessThanOrEqual(MAX_INLINE_PAYLOAD_BYTES);
      } catch (error) {
        expect((error as ToolError).code).toBe("too-large");
      }
    }
  });

  it("get_orbital refuses impossible quantum numbers and unoccupied subshells", async () => {
    const ctx = context();
    expect((await callError(ctx, "get_orbital", { symbol: "O", n: 2, l: 2, m: 0 })).code).toBe("invalid-input");
    expect((await callError(ctx, "get_orbital", { symbol: "O", n: 2, l: 1, m: 2 })).code).toBe("invalid-input");
    expect((await callError(ctx, "get_orbital", { symbol: "O", n: 3, l: 0, m: 0 })).code).toBe("no-zeff");
  });

  it("get_orbital allows an empty m of an occupied subshell (B 2p_y)", async () => {
    const r = await call(context(), "get_orbital", { symbol: "B", n: 2, l: 1, m: -1 });
    expect(r).toMatchObject({ label: "2p_y", occupancy: 0 });
  });

  it("get_glyph returns SVG with the definition in metadata", async () => {
    const r = await call(context(), "get_glyph", { symbol: "O", mode: "slots" });
    expect(r.svg).toMatch(/^<\?xml|^<svg/);
    expect(r.svg).toContain("<qb:glyph");
    expect((r.definition as { corners: unknown[] }).corners).toHaveLength(8);
  });
});

describe("build_molecule", () => {
  it("water from atoms and bonds: 2 lone pairs on O, bent, ledger releases energy", async () => {
    const ctx = context();
    const r = await call(ctx, "build_molecule", { atoms: [{ symbol: "O" }, { symbol: "H" }, { symbol: "H" }], bonds: [{ atoms: [1, 2] }, { atoms: [1, 3] }] });
    expect(r.molecule_id).toBe("H2O");
    expect((r.atoms as { lone_pairs: number }[])[0]!.lone_pairs).toBe(2);
    expect((r.vsepr as { shape: string }[])[0]!.shape).toBe("bent");
    expect((r.ledger_table as { total_kJ: number }).total_kJ).toBeLessThan(0);
    // A second build gets a fresh id; the first stays available.
    const again = await call(ctx, "build_molecule", { template: "H2O" });
    expect(again.molecule_id).toBe("H2O-2");
    expect(ctx.molecules.ids()).toEqual(new Set(["H2O", "H2O-2"]));
  });

  it("refuses malformed input but builds unusual structures", async () => {
    const ctx = context();
    expect((await callError(ctx, "build_molecule", { atoms: [{ symbol: "O" }], bonds: [{ atoms: [1, 2] }] })).code).toBe("invalid-input");
    expect((await callError(ctx, "build_molecule", { template: "nope" })).code).toBe("unknown-template");
    expect((await callError(ctx, "build_molecule", { template: "H2O", charge: 1 })).code).toBe("charge-mismatch");
    const odd = await call(ctx, "build_molecule", { atoms: [{ symbol: "H" }, { symbol: "H" }, { symbol: "H" }], bonds: [{ atoms: [1, 2] }, { atoms: [2, 3] }] });
    expect((odd.issues as unknown[]).length).toBeGreaterThan(0);
  });

  it("refuses molecule ids that are not portable file names (trailing dot, Windows device names)", async () => {
    const ctx = context();
    for (const id of ["h2.", "h2..", "NUL", "con", "Con.json", "aux.h2", "PRN", "COM1", "com9.x", "LPT1", "lpt0"]) {
      const error = await callError(ctx, "build_molecule", { template: "H2", id });
      expect(error.code, id).toBe("invalid-input");
    }
    for (const id of ["h2.x", "nul2", "console", "COM10", "lpt", "h2-1.0"]) {
      expect((await call(ctx, "build_molecule", { template: "H2", id })).molecule_id, id).toBe(id);
    }
  });

  it("portableNameProblem names the reason", () => {
    expect(portableNameProblem("h2.")).toContain("dot");
    expect(portableNameProblem("h2 ")).toContain("space");
    expect(portableNameProblem("nul.txt")).toContain("reserved");
    expect(portableNameProblem("H2O")).toBeUndefined();
  });
});

describe("compute (fake service)", () => {
  it("reports an offline service clearly", async () => {
    const error = await callError(context(), "compute", { molecule: { template: "H2O" } });
    expect(error.code).toBe("service-offline");
    expect(error.message).toContain("quantumblocks_compute serve");
  });

  it("submits the builder geometry, polls with backoff and summarizes the result", async () => {
    const service = fakeService(3);
    const ctx = context(service.fetcher);
    const r = await call(ctx, "compute", { molecule: { template: "H2O" }, method: "hf/def2-svp", tasks: { optimize: true, frequencies: true } });
    expect(r).toMatchObject({ molecule_id: "H2O", job_id: "job-1", state: "done", finished: true });
    const submitted = service.calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(submitted).toMatchObject({ kind: "molecule", method: "hf/def2-svp", tasks: { optimize: true, frequencies: true, ledger: true }, atom_multiplicities: { O: 3, H: 2 } });
    expect((submitted.molecule as { atoms: unknown[] }).atoms).toHaveLength(3);
    expect(service.calls.filter((c) => c.url.endsWith("/jobs/job-1"))).toHaveLength(4);
    const result = r.result as { homo: { energy_eV: number }; geometry: { angles: { angle_deg: number }[] }; stability: { minimum: string } };
    expect(result.homo.energy_eV).toBeCloseTo(-0.5 * 27.211386245981, 10);
    expect(result.geometry.angles).toHaveLength(1);
    expect(result.stability.minimum).toBe("minimum");
    expect(ctx.molecules.get("H2O").compute?.state).toBe("done");
  });

  it("returns a running job when the wait ends, and resumes with job_id", async () => {
    const service = fakeService(1000);
    const ctx = context(service.fetcher);
    const first = await call(ctx, "compute", { molecule: { template: "H2O" }, timeout_s: 0 });
    expect(first).toMatchObject({ finished: false, state: "running", job_id: "job-1", result: null });
    expect(first.message).toContain('"job_id": "job-1"');
    const done = fakeService(0);
    const ctx2 = context(done.fetcher, { molecules: ctx.molecules });
    const second = await call(ctx2, "compute", { molecule_id: "H2O", job_id: "job-1" });
    expect(second).toMatchObject({ finished: true, state: "done" });
    expect(done.calls.some((c) => c.method === "POST" && c.url.endsWith("/jobs"))).toBe(false);
  });

  it("refuses a job whose atoms do not match the molecule", async () => {
    const ctx = context(fakeService(0).fetcher);
    const nh3 = await call(ctx, "build_molecule", { template: "NH3" });
    expect((await callError(ctx, "compute", { molecule_id: nh3.molecule_id, job_id: "job-1" })).code).toBe("job-mismatch");
  });

  it("refuses a job with the same atoms but another charge or multiplicity (GPT review of Phase 5)", async () => {
    const charged: Fetch = async (input) =>
      String(input).endsWith("/jobs/job-1")
        ? json({ id: "job-1", state: "done", progress: [], result: { ...fakeH2OResult(), input: { molecule: { charge: 1, multiplicity: 2 } } } })
        : json({ detail: "not found" }, 404);
    const ctx = context(charged);
    const error = await callError(ctx, "compute", { molecule: { template: "H2O" }, job_id: "job-1" });
    expect(error.code).toBe("job-mismatch");
    expect(error.message).toMatch(/charge 1 and multiplicity 2/);
    const same: Fetch = async (input) =>
      String(input).endsWith("/jobs/job-1")
        ? json({ id: "job-1", state: "done", progress: [], result: { ...fakeH2OResult(), input: { molecule: { charge: 0, multiplicity: 1 } } } })
        : json({ detail: "not found" }, 404);
    expect(await call(context(same), "compute", { molecule: { template: "H2O" }, job_id: "job-1" })).toMatchObject({ finished: true, state: "done" });
  });

  it("maps HTTP 404 to job-not-found", async () => {
    const ctx = context(fakeService(0).fetcher);
    expect((await callError(ctx, "compute", { molecule: { template: "H2O" }, job_id: "unknown" })).code).toBe("job-not-found");
  });

  it("a compute call that returns before its job finishes keeps the earlier finished result for export", async () => {
    // job-1 finishes at once; job-2 (submitted second) never leaves "running".
    let submitted = 0;
    const fetcher: Fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "POST" && url.endsWith("/jobs")) return json({ id: `job-${++submitted}` });
      if (url.endsWith("/jobs/job-1")) return json({ id: "job-1", state: "done", progress: [], result: fakeH2OResult() });
      if (url.endsWith("/jobs/job-2")) return json({ id: "job-2", state: "running", progress: [{ stage: "scf" }] });
      if (url.endsWith("/jobs/job-1/molden")) return new Response("[Molden Format]\n", { status: 200 });
      if (url.endsWith("/jobs/job-1/cube")) return new Response("fake cube\n", { status: 200 });
      return json({ detail: "not found" }, 404);
    };
    const ctx = context(fetcher);
    const first = await call(ctx, "compute", { molecule: { template: "H2O" }, method: "hf/def2-svp" });
    expect(first).toMatchObject({ job_id: "job-1", finished: true, state: "done" });
    const second = await call(ctx, "compute", { molecule_id: "H2O", method: "b3lyp/def2-tzvp", timeout_s: 0 });
    expect(second).toMatchObject({ job_id: "job-2", finished: false, state: "running" });
    expect(second.message).toContain("earlier finished job job-1");
    const m = ctx.molecules.get("H2O");
    expect(m.compute).toMatchObject({ job_id: "job-1", state: "done" });
    expect(m.latestJob).toMatchObject({ job_id: "job-2", state: "running", finished: false });

    const r = await call(ctx, "export", { molecule_id: "H2O", output_dir: join(scratch, "kept") });
    expect(r.compute).toMatchObject({ job_id: "job-1", method: "hf/def2-svp", state: "done" });
    expect((r.warnings as string[]).join(" ")).toContain("job-2");
    expect(readdirSync(r.path as string)).toEqual(expect.arrayContaining(["H2O.molden", "H2O-HOMO.cube", "H2O-LUMO.cube"]));
    expect(readFileSync(join(r.path as string, "H2O.json"), "utf8")).toContain("HF/def2-SVP (fake)");
  });

  it("refuses a molecule with a parity problem before contacting the service", async () => {
    const service = fakeService(0);
    const ctx = context(service.fetcher);
    const error = await callError(ctx, "compute", { molecule: { template: "H2O", multiplicity: 2 } });
    expect(error.code).toBe("not-computable");
    expect(service.calls).toHaveLength(0);
  });
});

describe("export", () => {
  it("writes an element bundle and never overwrites (numbered suffix)", async () => {
    const ctx = context();
    const out = join(scratch, "elements");
    const a = await call(ctx, "export", { target: "O", formats: ["json", "svg"], output_dir: out });
    const b = await call(ctx, "export", { target: "O", formats: ["json", "svg"], output_dir: out });
    expect(a.path).toBe(join(out, "O"));
    expect(b.path).toBe(join(out, "O-2"));
    expect(readdirSync(a.path as string).sort()).toEqual(["O-slots.svg", "O-valence.svg", "O.json", "README.md"]);
    const files = a.files as { path: string; bytes: number }[];
    for (const f of files) expect(f.path.startsWith(join(out, "O"))).toBe(true);
    const data = JSON.parse(readFileSync(join(out, "O", "O.json"), "utf8")) as { summary: { unpaired_electrons: number } };
    expect(data.summary.unpaired_electrons).toBe(2);
  });

  it("writes a ZIP next to an existing one with a suffix, leaving the existing file untouched", async () => {
    const ctx = context();
    const out = join(scratch, "zips");
    await call(ctx, "export", { target: "H", formats: ["json"], output_dir: out, packaging: "zip" });
    writeFileSync(join(out, "H.zip"), "owner data");
    const second = await call(ctx, "export", { target: "H", formats: ["json"], output_dir: out, packaging: "zip" });
    expect(second.path).toBe(join(out, "H-2.zip"));
    expect(readFileSync(join(out, "H.zip"), "utf8")).toBe("owner data");
    const entries = readZip(new Uint8Array(readFileSync(second.path as string))).map((e) => e.name);
    expect(entries).toEqual(["H/README.md", "H/H.json"]);
  });

  it("resolves the default output directory against cwd", async () => {
    const r = await call(context(), "export", { target: "He", formats: ["json"] });
    expect(r.path).toBe(join(scratch, "exports", "He"));
  });

  it("exports a molecule without compute and skips compute-only formats with a warning", async () => {
    const ctx = context();
    await call(ctx, "build_molecule", { template: "H2O" });
    const r = await call(ctx, "export", { target: "H2O", formats: ["json", "xyz", "sdf", "molden"], output_dir: join(scratch, "mol") });
    expect(r.kind).toBe("molecule");
    expect(readdirSync(r.path as string).sort()).toEqual(["H2O.json", "H2O.sdf", "H2O.xyz", "README.md"]);
    expect((r.warnings as string[]).join(" ")).toContain("molden");
  });

  it("exports a computed molecule with Molden and cube files from the service", async () => {
    const ctx = context(fakeService(0).fetcher);
    await call(ctx, "compute", { molecule: { template: "H2O" } });
    const r = await call(ctx, "export", { molecule_id: "H2O", output_dir: join(scratch, "computed") });
    const names = readdirSync(r.path as string).sort();
    expect(names).toContain("H2O.molden");
    expect(names).toContain("H2O-HOMO.cube");
    expect(names).toContain("H2O-LUMO.cube");
    const data = JSON.parse(readFileSync(join(r.path as string, "H2O.json"), "utf8")) as Record<string, unknown>;
    expect(JSON.stringify(data)).toContain("HF/def2-SVP (fake)");
  });

  it("asks for kind when a target is both an element and a molecule id", async () => {
    const ctx = context();
    await call(ctx, "build_molecule", { atoms: [{ symbol: "H" }], id: "H" });
    expect((await callError(ctx, "export", { target: "H", output_dir: join(scratch, "amb") })).code).toBe("ambiguous-target");
    const r = await call(ctx, "export", { target: "H", kind: "element", formats: ["json"], output_dir: join(scratch, "amb") });
    expect(r.kind).toBe("element");
  });

  it("rejects mixed or missing targets", async () => {
    const ctx = context();
    expect((await callError(ctx, "export", {})).code).toBe("invalid-input");
    expect((await callError(ctx, "export", { target: "O", molecule: { template: "H2O" } })).code).toBe("invalid-input");
    expect((await callError(ctx, "export", { molecule_id: "nothing" })).code).toBe("unknown-molecule");
  });
});

/**
 * A real HTTP compute service on 127.0.0.1 whose job is done, but whose Molden and cube endpoints
 * never answer (a hung service).
 */
async function hangingService(): Promise<{ url: string; hung: () => number; close: () => Promise<void> }> {
  let hung = 0;
  const server: Server = createServer((req, res) => {
    const url = req.url ?? "";
    req.resume();
    if (req.method === "POST" && url === "/jobs") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: "job-1" }));
    } else if (req.method === "GET" && url === "/jobs/job-1") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: "job-1", state: "done", progress: [], result: fakeH2OResult() }));
    } else {
      // /molden and /cube: never respond.
      hung++;
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    hung: () => hung,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("export with a hung compute service (real HTTP)", () => {
  it("bounds the time spent on compute-service files and stops after the first timeout", async () => {
    const service = await hangingService();
    try {
      const ctx = context(undefined, { compute: new ComputeService(service.url, undefined, async () => {}), exportFetchBudgetMs: 1500 });
      await call(ctx, "compute", { molecule: { template: "H2O" }, method: "hf/def2-svp" });
      const start = Date.now();
      const r = await call(ctx, "export", { molecule_id: "H2O", output_dir: join(scratch, "hung") });
      expect(Date.now() - start).toBeLessThan(5000);
      expect(service.hung()).toBe(1);
      const warnings = (r.warnings as string[]).join(" ");
      expect(warnings).toContain("did not answer");
      expect(warnings).toContain("skipped HOMO cube, LUMO cube");
      const names = readdirSync(r.path as string).sort();
      expect(names).toContain("H2O.json");
      expect(names).not.toContain("H2O.molden");
      expect(names.some((n) => n.endsWith(".cube"))).toBe(false);
    } finally {
      await service.close();
    }
  });

  it("honours cancellation: the call ends promptly and writes nothing", async () => {
    const service = await hangingService();
    try {
      const ctx = context(undefined, { compute: new ComputeService(service.url, undefined, async () => {}) });
      await call(ctx, "compute", { molecule: { template: "H2O" }, method: "hf/def2-svp" });
      const out = join(scratch, "cancelled");
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 300);
      const start = Date.now();
      const error = await callError(ctx, "export", { molecule_id: "H2O", output_dir: out }, { signal: controller.signal });
      expect(error.code).toBe("cancelled");
      expect(Date.now() - start).toBeLessThan(3000);
      expect(service.hung()).toBe(1);
      expect(existsSync(out)).toBe(false);
    } finally {
      await service.close();
    }
  });

  it("does not write a bundle when the call is already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const out = join(scratch, "cancelled-early");
    const error = await callError(context(), "export", { target: "O", formats: ["json"], output_dir: out }, { signal: controller.signal });
    expect(error.code).toBe("cancelled");
    expect(existsSync(out)).toBe(false);
  });

  it("a cancelled export writes nothing, also when the cancel arrives during writing (GPT review of Phase 5)", async () => {
    const bundle = {
      id: "cancel-me",
      files: [
        { name: "README.md", content: "a", mediaType: "text/markdown" },
        { name: "data.json", content: "{}", mediaType: "application/json" },
        { name: "more.txt", content: "b", mediaType: "text/plain" },
      ],
    } as unknown as Parameters<typeof writeBundle>[0];
    const before = join(scratch, "cancel-before");
    const aborted = AbortSignal.abort();
    await expect(writeBundle(bundle, before, "directory", aborted)).rejects.toMatchObject({ code: "cancelled" });
    expect(existsSync(join(before, "cancel-me"))).toBe(false);
    await expect(writeBundle(bundle, before, "zip", aborted)).rejects.toMatchObject({ code: "cancelled" });
    expect(existsSync(join(before, "cancel-me.zip"))).toBe(false);
    // A signal that turns aborted after a few checks: the cancel lands while files are written.
    for (const checksBeforeAbort of [2, 3, 4]) {
      let reads = 0;
      const late = { get aborted() { return ++reads > checksBeforeAbort; } } as unknown as AbortSignal;
      const out = join(scratch, `cancel-late-${checksBeforeAbort}`);
      await expect(writeBundle(bundle, out, "directory", late)).rejects.toMatchObject({ code: "cancelled" });
      expect(existsSync(join(out, "cancel-me")), String(checksBeforeAbort)).toBe(false);
    }
  });

  it("a cancel during a name-collision retry writes no ZIP under the next name (GPT review of Phase 5, round 2)", async () => {
    const bundle = { id: "taken", files: [{ name: "README.md", content: "a", mediaType: "text/markdown" }] } as unknown as Parameters<typeof writeBundle>[0];
    const out = join(scratch, "zip-collision");
    await writeBundle(bundle, out, "zip"); // taken.zip now exists
    // Checks: before mkdir, after mkdir, before the ZIP write, before attempt 1 (taken.zip, EEXIST);
    // the cancel lands before attempt 2.
    let reads = 0;
    const late = { get aborted() { return ++reads > 4; } } as unknown as AbortSignal;
    await expect(writeBundle(bundle, out, "zip", late)).rejects.toMatchObject({ code: "cancelled" });
    expect(existsSync(join(out, "taken-2.zip"))).toBe(false);
    mkdirSync(join(out, "taken"), { recursive: true }); // directory name taken as well
    let dirReads = 0;
    const lateDir = { get aborted() { return ++dirReads > 3; } } as unknown as AbortSignal;
    await expect(writeBundle(bundle, out, "directory", lateDir)).rejects.toMatchObject({ code: "cancelled" });
    expect(existsSync(join(out, "taken-2"))).toBe(false);
  });
});

describe("writeBundle", () => {
  it("refuses a bundle id that is not a portable name, before creating anything", async () => {
    const out = join(scratch, "unsafe");
    for (const id of ["h2.", "NUL", "con.x"]) {
      const bundle = { id, files: [{ name: "README.md", content: "x", mediaType: "text/markdown" }] } as unknown as Parameters<typeof writeBundle>[0];
      await expect(writeBundle(bundle, out, "directory"), id).rejects.toMatchObject({ code: "invalid-input" });
    }
    expect(existsSync(out)).toBe(false);
  });
});
