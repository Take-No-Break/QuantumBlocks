// End-to-end: spawn the MCP server over stdio with the SDK client and call every tool.
//
// The compute parts run against a live compute service at QB_COMPUTE_URL (default
// http://127.0.0.1:8765) and are skipped when it does not answer /health. A second server is
// started with an unreachable compute URL to check the service-offline error.
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, LATEST_PROTOCOL_VERSION, STDIO_DEFAULT_MAX_BUFFER_SIZE } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseCube, parseGlb } from "@quantumblocks/core";

const SERVER = fileURLToPath(new URL("./index.ts", import.meta.url));
const COMPUTE_URL = (process.env.QB_COMPUTE_URL?.trim() || "http://127.0.0.1:8765").replace(/\/+$/, "");
const scratch = mkdtempSync(join(tmpdir(), "qb-mcp-server-"));

async function serviceUp(): Promise<boolean> {
  try {
    const r = await fetch(`${COMPUTE_URL}/health`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch {
    return false;
  }
}
const LIVE = await serviceUp();

type Result = { isError?: boolean; structuredContent?: Record<string, unknown>; content: { type: string; text?: string }[] };

async function connect(env: Record<string, string>): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    cwd: scratch,
    env: { ...(process.env as Record<string, string>), ...env },
    stderr: "pipe",
  });
  const client = new Client({ name: "quantumblocks-test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

let client: Client;
let offline: Client;

beforeAll(async () => {
  client = await connect({ QB_COMPUTE_URL: COMPUTE_URL, QB_EXPORT_DIR: "exports" });
  offline = await connect({ QB_COMPUTE_URL: "http://127.0.0.1:9" });
});

afterAll(async () => {
  await client?.close();
  await offline?.close();
  rmSync(scratch, { recursive: true, force: true });
});

async function call(c: Client, name: string, args: Record<string, unknown>, timeout = 60000): Promise<Result> {
  return (await c.callTool({ name, arguments: args }, { timeout })) as Result;
}

function ok(r: Result): Record<string, unknown> {
  expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
  expect(r.structuredContent).toBeDefined();
  // The text block carries the same JSON for clients that read only text.
  expect(JSON.parse(r.content[0]!.text!)).toEqual(r.structuredContent);
  return r.structuredContent!;
}

function failed(r: Result): { code: string; message: string } {
  expect(r.isError).toBe(true);
  return (r.structuredContent as { error: { code: string; message: string } }).error;
}

describe("MCP server over stdio", () => {
  it("identifies itself and lists the seven tools with annotations and zod-derived schemas", async () => {
    expect(client.getServerVersion()?.name).toBe("quantumblocks");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["build_molecule", "compute", "export", "get_element", "get_glyph", "get_orbital", "list_elements"]);
    for (const t of tools) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(t.name !== "export");
      expect(t.annotations?.destructiveHint, t.name).toBe(false);
      expect(t.inputSchema.type).toBe("object");
      expect(t.description?.length ?? 0).toBeGreaterThan(40);
    }
    const orbital = tools.find((t) => t.name === "get_orbital")!;
    expect(orbital.inputSchema.required).toEqual(["symbol", "n", "l", "m"]);
  });

  it("list_elements", async () => {
    const r = ok(await call(client, "list_elements", { block: "p", period: 2 }));
    expect((r.elements as { symbol: string }[]).map((e) => e.symbol)).toEqual(["B", "C", "N", "O", "F", "Ne"]);
  });

  it("get_element", async () => {
    const r = ok(await call(client, "get_element", { symbol: "O" }));
    expect(r.summary).toMatchObject({ unpaired_electrons: 2, term_symbol: expect.stringContaining("P") });
  });

  it("get_orbital in all three formats", async () => {
    const j = ok(await call(client, "get_orbital", { symbol: "O", n: 2, l: 1, m: 1 }));
    expect(j).toMatchObject({ label: "2p_x", radial_nodes: 0, angular_nodes: 1 });
    const c = ok(await call(client, "get_orbital", { symbol: "O", n: 2, l: 1, m: 1, format: "cube", grid_size: 10 }));
    expect(parseCube(c.cube as string).counts).toEqual([10, 10, 10]);
    const g = ok(await call(client, "get_orbital", { symbol: "O", n: 2, l: 1, m: 1, format: "glb", grid_size: 20 }));
    expect(parseGlb(new Uint8Array(Buffer.from(g.glb_base64 as string, "base64"))).json).toBeDefined();
  });

  it("get_glyph", async () => {
    const r = ok(await call(client, "get_glyph", { symbol: "O" }));
    expect((r.definition as { corners: unknown[] }).corners).toHaveLength(6);
    expect(r.svg).toContain("</svg>");
  });

  it("build_molecule keeps the molecule for the session", async () => {
    const r = ok(await call(client, "build_molecule", { template: "H2O", id: "water" }));
    expect(r.molecule_id).toBe("water");
    const dup = failed(await call(client, "build_molecule", { template: "H2O", id: "water" }));
    expect(dup.code).toBe("duplicate-id");
  });

  it("export of an element writes inside QB_EXPORT_DIR (relative to the server's cwd)", async () => {
    const r = ok(await call(client, "export", { target: "O", formats: ["json", "svg", "formulas", "cube"], orbitals: ["2p_x"] }));
    expect(r.path).toBe(join(scratch, "exports", "O"));
    expect(readdirSync(r.path as string).sort()).toEqual(["O-2px.cube", "O-slots.svg", "O-valence.svg", "O.json", "README.md", "formulas.json"]);
  });

  it("returns error results instead of crashing, and keeps serving", async () => {
    expect(failed(await call(client, "get_element", { symbol: "Qq" })).code).toBe("unknown-element");
    const bad = failed(await call(client, "get_orbital", { symbol: "O", n: 9, l: 0, m: 0 }));
    expect(bad.code).toBe("invalid-input");
    expect(failed(await call(client, "export", { molecule_id: "missing" })).code).toBe("unknown-molecule");
    ok(await call(client, "list_elements", { group: 18 }));
  });

  it("schema validation failures use the same error shape {error: {code, message}}", async () => {
    for (const [name, args, field] of [
      ["list_elements", { block: "g" }, "block"],
      ["get_element", {}, "symbol"],
      ["compute", { molecule_id: "water", timeout_s: -1 }, "timeout_s"],
      ["get_orbital", { symbol: "O", n: 2, l: 1, m: 0, format: "png" }, "format"],
    ] as const) {
      const r = await call(client, name, args);
      const e = failed(r);
      expect(e.code, name).toBe("invalid-input");
      expect(e.message, name).toContain(field);
      expect(r.content[0]!.text, name).toContain("invalid-input");
    }
    ok(await call(client, "list_elements", { block: "s", period: 1 }));
  });

  it("get_orbital at the largest allowed grid_size returns too-large instead of dropping the connection", async () => {
    // Before the limit, a cube at grid 80 gave a 13.8 MB JSON-RPC line and the client closed the
    // connection (its stdio buffer limit is STDIO_DEFAULT_MAX_BUFFER_SIZE = 10 MiB).
    const cube = failed(await call(client, "get_orbital", { symbol: "O", n: 2, l: 1, m: 0, format: "cube", grid_size: 80 }));
    expect(cube.code).toBe("too-large");
    expect(cube.message).toContain("export");
    for (const args of [
      { symbol: "O", n: 2, l: 1, m: 0 },
      { symbol: "U", n: 5, l: 3, m: 0 },
    ]) {
      const glb = await call(client, "get_orbital", { ...args, format: "glb", grid_size: 80 });
      if (glb.isError) expect(failed(glb).code).toBe("too-large");
      else expect(ok(glb).format).toBe("glb");
    }
    // The largest cube that fits still comes back inline, and the session is intact.
    const fits = ok(await call(client, "get_orbital", { symbol: "O", n: 2, l: 1, m: 0, format: "cube", grid_size: 56 }));
    expect(parseCube(fits.cube as string).counts).toEqual([56, 56, 56]);
    expect(ok(await call(client, "build_molecule", { template: "H2", id: "after-large" })).molecule_id).toBe("after-large");
  });

  it("compute reports an offline service with the start command", async () => {
    const e = failed(await call(offline, "compute", { molecule: { template: "H2O" } }));
    expect(e.code).toBe("service-offline");
    expect(e.message).toContain("quantumblocks_compute serve");
  });

  it("export of a molecule works without the compute service", async () => {
    const r = ok(await call(offline, "export", { molecule: { template: "CH4" }, output_dir: join(scratch, "offline") }));
    expect(readdirSync(r.path as string)).toContain("CH4.sdf");
  });
});

describe.skipIf(!LIVE)(`live compute service at ${COMPUTE_URL}`, () => {
  it("computes water (HF/def2-SVP, optimize + frequencies) and exports the Tier B bundle", async () => {
    const r = ok(await call(client, "compute", { molecule_id: "water", method: "hf/def2-svp", tasks: { optimize: true, frequencies: true }, timeout_s: 600 }, 660000));
    expect(r).toMatchObject({ finished: true, state: "done" });
    const result = r.result as {
      status: string;
      homo: { energy_eV: number };
      geometry: { optimized: boolean; angles: { angle_deg: number }[] };
      stability: { minimum: string };
      energy: { total_hartree: number };
    };
    expect(result.status).toBe("ok");
    expect(result.geometry.optimized).toBe(true);
    // HF/def2-SVP water: H–O–H ≈ 104–107°, a minimum, HOMO well below zero.
    expect(result.geometry.angles[0]!.angle_deg).toBeGreaterThan(100);
    expect(result.geometry.angles[0]!.angle_deg).toBeLessThan(110);
    expect(result.stability.minimum).toBe("minimum");
    expect(result.homo.energy_eV).toBeLessThan(-5);
    expect(result.energy.total_hartree).toBeLessThan(-75);

    const e = ok(await call(client, "export", { molecule_id: "water", output_dir: join(scratch, "live") }, 300000));
    const names = readdirSync(e.path as string).sort();
    expect(names).toEqual(expect.arrayContaining(["README.md", "water.json", "water.glb", "water.xyz", "water.sdf", "water.molden", "water-HOMO.cube", "water-LUMO.cube", "formulas.json"]));
    expect(e.warnings).toEqual([]);
    expect(readFileSync(join(e.path as string, "water.molden"), "utf8")).toContain("[Molden Format]");
    expect(parseCube(readFileSync(join(e.path as string, "water-HOMO.cube"), "utf8")).counts).toEqual([40, 40, 40]);
  });

  it("a zero timeout returns the running job, and job_id resumes it", async () => {
    ok(await call(client, "build_molecule", { template: "H2", id: "h2" }));
    const first = ok(await call(client, "compute", { molecule_id: "h2", method: "hf/def2-svp", tasks: { optimize: false, frequencies: false }, timeout_s: 0 }));
    expect(typeof first.job_id).toBe("string");
    const second = ok(await call(client, "compute", { molecule_id: "h2", job_id: first.job_id, timeout_s: 300 }, 360000));
    expect(second).toMatchObject({ finished: true, state: "done", job_id: first.job_id });
  });
});

describe("raw stdio", () => {
  it("writes only JSON-RPC lines to stdout, each below the client's buffer limit, at the largest grid sizes", async () => {
    const child = spawn(process.execPath, [SERVER], { cwd: scratch, env: { ...process.env, QB_COMPUTE_URL: "http://127.0.0.1:9" }, stdio: ["pipe", "pipe", "pipe"] });
    try {
      let buffer = "";
      const lines: string[] = [];
      const waiters = new Map<number, (message: Record<string, unknown>) => void>();
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        for (let nl = buffer.indexOf("\n"); nl !== -1; nl = buffer.indexOf("\n")) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          lines.push(line);
          try {
            const message = JSON.parse(line) as Record<string, unknown>;
            if (typeof message.id === "number") waiters.get(message.id)?.(message);
          } catch {
            // Checked below: every line must parse.
          }
        }
      });
      child.stderr.resume();
      const request = (id: number, method: string, params: Record<string, unknown>) =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`no answer to ${method} #${id}`)), 60000);
          waiters.set(id, (m) => {
            clearTimeout(timer);
            resolve(m);
          });
          child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
        });

      const init = await request(1, "initialize", { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "raw-test", version: "0.0.0" } });
      expect(init.result).toBeDefined();
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      const calls = [
        { format: "cube", grid_size: 80, symbol: "O", n: 2, l: 1, m: 0 },
        { format: "glb", grid_size: 80, symbol: "U", n: 5, l: 3, m: 0 },
        { format: "cube", grid_size: 56, symbol: "O", n: 2, l: 1, m: 0 },
      ];
      for (const [k, args] of calls.entries()) {
        const answer = await request(10 + k, "tools/call", { name: "get_orbital", arguments: args });
        expect(answer.result, JSON.stringify(args)).toBeDefined();
      }
      expect(buffer).toBe("");
      expect(lines.length).toBeGreaterThanOrEqual(4);
      for (const line of lines) {
        expect(Buffer.byteLength(line, "utf8")).toBeLessThan(STDIO_DEFAULT_MAX_BUFFER_SIZE);
        expect((JSON.parse(line) as { jsonrpc: string }).jsonrpc).toBe("2.0");
      }
    } finally {
      const exited = child.exitCode !== null ? Promise.resolve() : new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill();
      await exited;
    }
  });
});
