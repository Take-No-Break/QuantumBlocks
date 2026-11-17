// CLI: argument parsing (in process) and every subcommand as a real Node process.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { parseCommandLine, UsageError } from "./cli.ts";

const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const COMPUTE_URL = (process.env.QB_COMPUTE_URL?.trim() || "http://127.0.0.1:8765").replace(/\/+$/, "");
const scratch = mkdtempSync(join(tmpdir(), "qb-mcp-cli-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function serviceUp(): Promise<boolean> {
  try {
    return (await fetch(`${COMPUTE_URL}/health`, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
}
const LIVE = await serviceUp();

function run(args: readonly string[], env: Record<string, string> = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: scratch, encoding: "utf8", env: { ...process.env, ...env }, timeout: 600000 });
  let json: Record<string, unknown> | undefined;
  try {
    json = JSON.parse(r.stdout) as Record<string, unknown>;
  } catch {
    json = undefined;
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

describe("parseCommandLine", () => {
  it("maps positionals and flags to the tool arguments", () => {
    expect(parseCommandLine(["get-orbital", "O", "2", "1", "-1", "--format", "cube", "--grid-size=20"])).toEqual({
      command: "get-orbital",
      tool: "get_orbital",
      args: { symbol: "O", n: 2, l: 1, m: -1, format: "cube", grid_size: 20 },
      pretty: false,
    });
  });

  it("builds an inline molecule from --atoms/--bonds and tasks from switches", () => {
    const p = parseCommandLine(["compute", "--atoms", "N:+1,H,H,H,H", "--bonds", "1-2,1-3,1-4,1-5", "--no-optimize", "--frequencies", "--timeout", "30"]);
    expect(p).toMatchObject({
      tool: "compute",
      args: {
        molecule: { atoms: [{ symbol: "N", charge: 1 }, { symbol: "H" }, { symbol: "H" }, { symbol: "H" }, { symbol: "H" }], bonds: [{ atoms: [1, 2] }, { atoms: [1, 3] }, { atoms: [1, 4] }, { atoms: [1, 5] }] },
        tasks: { optimize: false, frequencies: true },
        timeout_s: 30,
      },
    });
    expect(parseCommandLine(["compute", "--template", "NH3", "--saddle", "mode", "--saddle-mode", "0"])).toMatchObject({
      args: { molecule: { template: "NH3" }, saddle: { start: "mode", mode: 0 } },
    });
    const bonds = parseCommandLine(["build-molecule", "--atoms", "C,O", "--bonds", "1#2"]);
    expect(bonds).toMatchObject({ args: { atoms: [{ symbol: "C" }, { symbol: "O" }], bonds: [{ atoms: [1, 2], order: 3 }] } });
    expect(parseCommandLine(["build_molecule", "--atoms", "N,B", "--bonds", "1>2"])).toMatchObject({ args: { bonds: [{ atoms: [1, 2], dative: true }] } });
  });

  it("export flags: formats list, zip packaging, output directory", () => {
    expect(parseCommandLine(["export", "O", "--formats", "json,svg", "--zip", "--out", "x"])).toMatchObject({
      args: { target: "O", formats: ["json", "svg"], packaging: "zip", output_dir: "x" },
    });
  });

  it("merges --args JSON and --args-file (flags win)", () => {
    const file = join(scratch, "args.json");
    writeFileSync(file, JSON.stringify({ symbol: "Fe", detail: "summary" }));
    expect(parseCommandLine(["get-element", "--args-file", file])).toMatchObject({ args: { symbol: "Fe", detail: "summary" } });
    expect(parseCommandLine(["get-element", "--args", '{"symbol":"Fe"}', "--detail", "full"])).toMatchObject({ args: { symbol: "Fe", detail: "full" } });
    expect(parseCommandLine(["get-element", "--args-file", "-"], () => '{"symbol":"Cu"}')).toMatchObject({ args: { symbol: "Cu" } });
  });

  it("an unreadable --args-file is a usage error", () => {
    expect(() => parseCommandLine(["get-element", "--args-file", join(scratch, "nope.json")])).toThrow(/Cannot read --args-file .*no such file/);
    expect(() => parseCommandLine(["get-element", "--args-file", scratch])).toThrow(UsageError);
    expect(() => parseCommandLine(["get-element", "--args-file", "-"], () => {
      throw new Error("stdin closed");
    })).toThrow(UsageError);
    expect(() => parseCommandLine(["get-element", "--args-file"])).toThrow(UsageError);
  });

  it("returns help and rejects bad usage", () => {
    expect(parseCommandLine([])).toHaveProperty("help");
    expect(parseCommandLine(["export", "--help"])).toHaveProperty("help");
    expect(parseCommandLine(["help", "compute"])).toHaveProperty("help");
    for (const argv of [["nope"], ["get-element"], ["get-element", "O", "--bogus", "1"], ["get-orbital", "O", "2", "x", "0"], ["build-molecule", "--bonds", "1~2"], ["get-element", "--args", "[1]"]]) {
      expect(() => parseCommandLine(argv), argv.join(" ")).toThrow(UsageError);
    }
  });
});

describe("CLI process", () => {
  it("--help prints usage on stdout", () => {
    const r = run(["--help"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("Commands:");
    for (const c of ["list-elements", "get-element", "get-orbital", "get-glyph", "build-molecule", "compute", "export"]) expect(r.stdout).toContain(c);
  });

  it("list-elements, get-element, get-orbital, get-glyph, build-molecule print JSON", () => {
    expect(run(["list-elements", "--block", "s", "--period", "1"]).json).toMatchObject({ count: 2, elements: [{ symbol: "H" }, { symbol: "He" }] });
    expect(run(["get-element", "O", "--detail", "summary"]).json).toMatchObject({ summary: { unpaired_electrons: 2 } });
    expect(run(["get-orbital", "O", "2", "1", "1"]).json).toMatchObject({ label: "2p_x" });
    expect(run(["get-glyph", "O", "--mode", "slots"]).json).toMatchObject({ mode: "slots" });
    const water = run(["build-molecule", "--template", "H2O", "--pretty"]);
    expect(water.stdout).toContain('\n  "molecule_id": "H2O"');
    expect(water.json).toMatchObject({ formula: "H2O", unpaired_electrons: 0 });
  });

  it("tool errors give exit code 1 and an error object; usage errors exit 2", () => {
    const e = run(["get-element", "Qq"]);
    expect(e.status).toBe(1);
    expect(e.json).toMatchObject({ error: { code: "unknown-element" } });
    const u = run(["get-orbital", "O"]);
    expect(u.status).toBe(2);
    expect(u.json).toMatchObject({ error: { code: "usage" } });
  });

  it("a missing --args-file exits 2 with a JSON usage error and no stack trace", () => {
    const r = run(["list-elements", "--args-file", "nope.json"]);
    expect(r.status).toBe(2);
    expect(r.json).toMatchObject({ error: { code: "usage", message: expect.stringContaining("nope.json") } });
    expect(r.stderr).not.toMatch(/\n\s+at /);
  });

  it("export writes into the output directory and never overwrites", () => {
    const a = run(["export", "O", "--formats", "json,svg", "--out", "out"]);
    const b = run(["export", "O", "--formats", "json,svg", "--out", "out"]);
    expect(a.status).toBe(0);
    expect(a.json!.path).toBe(join(scratch, "out", "O"));
    expect(b.json!.path).toBe(join(scratch, "out", "O-2"));
    const z = run(["export", "--template", "H2O", "--zip"], { QB_EXPORT_DIR: "zips" });
    expect(z.json!.path).toBe(join(scratch, "zips", "H2O.zip"));
    expect(readdirSync(join(scratch, "zips"))).toEqual(["H2O.zip"]);
  });

  it("compute reports an offline service with exit code 1", () => {
    const r = run(["compute", "--template", "H2O"], { QB_COMPUTE_URL: "http://127.0.0.1:9" });
    expect(r.status).toBe(1);
    expect(r.json).toMatchObject({ error: { code: "service-offline" } });
  });

  it.skipIf(!LIVE)("compute then export --job-id attaches the finished job (live service)", () => {
    const c = run(["compute", "--template", "H2", "--method", "hf/def2-svp", "--no-optimize", "--timeout", "300"], { QB_COMPUTE_URL: COMPUTE_URL });
    expect(c.status, c.stderr).toBe(0);
    expect(c.json).toMatchObject({ finished: true, state: "done" });
    const e = run(["export", "--template", "H2", "--job-id", c.json!.job_id as string, "--formats", "json,molden", "--out", "live"], { QB_COMPUTE_URL: COMPUTE_URL });
    expect(e.status, e.stderr).toBe(0);
    expect(readdirSync(e.json!.path as string).sort()).toEqual(["H2.json", "H2.molden", "README.md"]);
  });
});
