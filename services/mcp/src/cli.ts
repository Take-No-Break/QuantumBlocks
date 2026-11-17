#!/usr/bin/env node
/**
 * QuantumBlocks command-line interface: the MCP tools as subcommands, for agents without MCP
 * (SPEC §4.8, ADR 0008). Output is JSON on stdout; exit code 0 on success, 1 when the tool
 * reports an error (JSON `{"error": {...}}` on stdout), 2 for a usage error.
 *
 *   node services/mcp/src/cli.ts --help
 */

import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { registerTsResolve } from "./ts-resolve.ts";

// ---------------------------------------------------------------- argument parsing (no core needed)

type FlagType = "string" | "int" | "number" | "bool" | "list";

interface FlagSpec {
  readonly type: FlagType;
  /** Where the value goes: a key of the tool arguments, or of the inline molecule. */
  readonly key: string;
  readonly target?: "args" | "molecule" | "tasks" | "saddle";
  readonly help: string;
  /** For bool flags: the value stored when the flag is present (default true). */
  readonly value?: boolean;
}

interface CommandSpec {
  readonly tool: string;
  readonly usage: string;
  readonly summary: string;
  readonly positionals: readonly { readonly key: string; readonly type: "string" | "int"; readonly required: boolean }[];
  readonly flags: Readonly<Record<string, FlagSpec>>;
  /** Molecule flags go to `molecule` (compute, export) or to the top level (build-molecule). */
  readonly moleculeFlags?: "top" | "nested";
}

const MOLECULE_FLAGS: Record<string, Omit<FlagSpec, "target">> = {
  template: { type: "string", key: "template", help: "Built-in template, e.g. H2O, CH4, NH3, CO2 (see build-molecule --help)" },
  atoms: { type: "string", key: "atoms", help: 'Atoms in order, comma-separated; a charge after a colon: "O,H,H" or "N:+1,H,H,H,H"' },
  bonds: { type: "string", key: "bonds", help: 'Bonds with 1-based indices: "1-2" single, "1=2" double, "1#2" triple, "1>2" dative (1 donates); comma-separated' },
  "propose-bonds": { type: "bool", key: "propose_bonds", help: "Let the builder propose bonds by typical valence" },
  charge: { type: "int", key: "charge", help: "Expected total charge (checked against the atom charges)" },
  multiplicity: { type: "int", key: "multiplicity", help: "Spin multiplicity 2S+1" },
  id: { type: "string", key: "id", help: "Molecule id (file name stem)" },
  title: { type: "string", key: "title", help: "Title" },
};

const COMMANDS: Readonly<Record<string, CommandSpec>> = {
  "list-elements": {
    tool: "list_elements",
    usage: "list-elements [--block p] [--period 2] [--group 16] [--category halogen] [--status evaluated] [--query oxy]",
    summary: "List elements (Z, symbol, names, block, category, configuration, status).",
    positionals: [],
    flags: {
      block: { type: "string", key: "block", help: "s, p, d or f" },
      period: { type: "int", key: "period", help: "Period 1–7" },
      group: { type: "int", key: "group", help: "Group 1–18" },
      category: { type: "string", key: "category", help: "Category, e.g. noble-gas" },
      status: { type: "string", key: "status", help: "evaluated, theoretical or predicted" },
      query: { type: "string", key: "query", help: "Match on symbol or name" },
    },
  },
  "get-element": {
    tool: "get_element",
    usage: "get-element <symbol> [--detail full|summary]",
    summary: "Element data as in the JSON bundle.",
    positionals: [{ key: "symbol", type: "string", required: true }],
    flags: { detail: { type: "string", key: "detail", help: "full (default) or summary" } },
  },
  "get-orbital": {
    tool: "get_orbital",
    usage: "get-orbital <symbol> <n> <l> <m> [--format json|cube|glb] [--grid-size 32]",
    summary: "One Tier A orbital: parameters and isosurface (json), cube text, or GLB as base64.",
    positionals: [
      { key: "symbol", type: "string", required: true },
      { key: "n", type: "int", required: true },
      { key: "l", type: "int", required: true },
      { key: "m", type: "int", required: true },
    ],
    flags: {
      format: { type: "string", key: "format", help: "json (default), cube or glb" },
      "grid-size": { type: "int", key: "grid_size", help: "Grid points per axis (json/glb default 56, cube default 32)" },
    },
  },
  "get-glyph": {
    tool: "get_glyph",
    usage: "get-glyph <symbol> [--mode valence|slots]",
    summary: "Glyph SVG and its definition.",
    positionals: [{ key: "symbol", type: "string", required: true }],
    flags: { mode: { type: "string", key: "mode", help: "valence (default) or slots" } },
  },
  "build-molecule": {
    tool: "build_molecule",
    usage: "build-molecule [--template H2O | --atoms O,H,H --bonds 1-2,1-3] [--multiplicity 1] [--id water]",
    summary: "Lewis accounting, VSEPR geometry and the table energy ledger of a molecule.",
    positionals: [],
    flags: {},
    moleculeFlags: "top",
  },
  compute: {
    tool: "compute",
    usage: "compute (--template H2O | --atoms … --bonds …) [--method b3lyp/def2-svp] [--no-optimize] [--frequencies] [--saddle guess|mode [--saddle-mode 0]] [--timeout 300] [--time-limit 600] [--job-id ID]",
    summary: "Tier B / C calculation on the compute service (QB_COMPUTE_URL); waits up to --timeout seconds.",
    positionals: [],
    flags: {
      method: { type: "string", key: "method", help: "Method id (default b3lyp/def2-svp)" },
      "no-optimize": { type: "bool", key: "optimize", target: "tasks", value: false, help: "Do not optimize the geometry" },
      optimize: { type: "bool", key: "optimize", target: "tasks", help: "Optimize the geometry (default)" },
      frequencies: { type: "bool", key: "frequencies", target: "tasks", help: "Compute harmonic frequencies (minimum or saddle point)" },
      saddle: { type: "string", key: "start", target: "saddle", help: 'Barrier search: "guess" (the molecule is a transition-state guess) or "mode" (optimize, then follow a vibrational mode uphill); returns barriers and the lifetime class' },
      "saddle-mode": { type: "int", key: "mode", target: "saddle", help: "With --saddle mode: the vibrational mode to follow, 0 = lowest" },
      timeout: { type: "number", key: "timeout_s", help: "Seconds to wait for the job (default 300)" },
      "time-limit": { type: "number", key: "time_limit_s", help: "Job time limit on the service in seconds (default 600)" },
      "job-id": { type: "string", key: "job_id", help: "Wait for an existing job instead of starting one (same molecule)" },
    },
    moleculeFlags: "nested",
  },
  export: {
    tool: "export",
    usage: "export [<element symbol>] [--template H2O | --atoms … --bonds …] [--job-id ID] [--formats json,svg] [--out DIR] [--zip] [--geometry builder|computed] [--orbitals 2p_x,2p_y]",
    summary: "Write a bundle into the output directory (default ./quantumblocks-exports); never overwrites.",
    positionals: [{ key: "target", type: "string", required: false }],
    flags: {
      kind: { type: "string", key: "kind", help: "element or molecule" },
      formats: { type: "list", key: "formats", help: "Comma-separated formats: json, glb, cube, svg, formulas, xyz, sdf, molden" },
      out: { type: "string", key: "output_dir", help: "Output directory" },
      "output-dir": { type: "string", key: "output_dir", help: "Same as --out" },
      zip: { type: "bool", key: "packaging", help: "Write <id>.zip instead of a directory" },
      geometry: { type: "string", key: "geometry", help: "builder or computed" },
      orbitals: { type: "list", key: "orbitals", help: "Element bundles: orbital labels for GLB and cube" },
      "job-id": { type: "string", key: "job_id", help: "Attach this finished compute job (from `compute`) to the molecule" },
    },
    moleculeFlags: "nested",
  },
};

export class UsageError extends Error {}

function flagsOf(spec: CommandSpec): Record<string, FlagSpec> {
  const flags: Record<string, FlagSpec> = { ...spec.flags };
  if (spec.moleculeFlags) {
    for (const [name, f] of Object.entries(MOLECULE_FLAGS)) flags[name] = { ...f, target: spec.moleculeFlags === "top" ? "args" : "molecule" };
  }
  return flags;
}

function parseAtoms(text: string): { symbol: string; charge?: number }[] {
  return text
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .map((token) => {
      const match = /^([A-Za-z]{1,3}|\d{1,3})(?::([+-]?\d+))?$/.exec(token);
      if (!match) throw new UsageError(`Bad atom "${token}" (use Symbol or Symbol:charge, e.g. N:+1).`);
      return match[2] !== undefined ? { symbol: match[1]!, charge: Number(match[2]) } : { symbol: match[1]! };
    });
}

function parseBonds(text: string): { atoms: [number, number]; order?: 1 | 2 | 3; dative?: boolean }[] {
  return text
    .split(",")
    .map((t) => t.trim())
    .filter((t) => t.length > 0)
    .map((token) => {
      const match = /^(\d+)([-=#>])(\d+)$/.exec(token);
      if (!match) throw new UsageError(`Bad bond "${token}" (use 1-2, 1=2, 1#2 or 1>2).`);
      const op = match[2]!;
      return {
        atoms: [Number(match[1]), Number(match[3])] as [number, number],
        ...(op === "=" ? { order: 2 as const } : op === "#" ? { order: 3 as const } : {}),
        ...(op === ">" ? { dative: true } : {}),
      };
    });
}

function convert(name: string, flag: FlagSpec, raw: string | true): unknown {
  if (flag.type === "bool") {
    if (raw !== true) throw new UsageError(`--${name} takes no value.`);
    if (flag.key === "packaging") return "zip";
    return flag.value ?? true;
  }
  if (raw === true) throw new UsageError(`--${name} needs a value.`);
  switch (flag.type) {
    case "int": {
      if (!/^[+-]?\d+$/.test(raw)) throw new UsageError(`--${name} must be an integer (got "${raw}").`);
      return Number(raw);
    }
    case "number": {
      const v = Number(raw);
      if (raw.trim() === "" || !Number.isFinite(v)) throw new UsageError(`--${name} must be a number (got "${raw}").`);
      return v;
    }
    case "list":
      return raw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    default:
      if (flag.key === "atoms") return parseAtoms(raw);
      if (flag.key === "bonds") return parseBonds(raw);
      return raw;
  }
}

function readArgsJson(text: string, source: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new UsageError(`${source} is not valid JSON: ${(error as Error).message}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new UsageError(`${source} must be a JSON object.`);
  return value as Record<string, unknown>;
}

/** Reads an --args-file (a path, or "-" for stdin); an unreadable source is a usage error. */
function readArgsSource(path: string, readStdin: () => string): string {
  if (path === "") throw new UsageError("--args-file needs a path (or - for stdin).");
  try {
    return path === "-" ? readStdin() : readFileSync(path, "utf8");
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    const reason = code === "ENOENT" ? "no such file" : code === "EISDIR" ? "it is a directory" : code === "EACCES" || code === "EPERM" ? "permission denied" : (error as Error).message;
    throw new UsageError(`Cannot read --args-file ${path === "-" ? "from stdin" : `"${path}"`}: ${reason}.`);
  }
}

export interface ParsedCommand {
  readonly command: string;
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly pretty: boolean;
}

/** Turns argv (after the script name) into a tool name and its arguments. */
export function parseCommandLine(argv: readonly string[], readStdin: () => string = () => readFileSync(0, "utf8")): ParsedCommand | { help: string } {
  const [first, ...rest] = argv;
  if (first === undefined || first === "--help" || first === "-h" || first === "help") {
    const topic = first === "help" ? rest[0] : undefined;
    if (topic !== undefined) return { help: commandHelp(normalizeCommand(topic)) };
    return { help: generalHelp() };
  }
  const command = normalizeCommand(first);
  const spec = COMMANDS[command]!;
  const flags = flagsOf(spec);
  const positionals: string[] = [];
  const top: Record<string, unknown> = {};
  const molecule: Record<string, unknown> = {};
  const tasks: Record<string, unknown> = {};
  const saddle: Record<string, unknown> = {};
  let base: Record<string, unknown> = {};
  let pretty = false;
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]!;
    if (token === "--help" || token === "-h") return { help: commandHelp(command) };
    if (!token.startsWith("--") || token === "--") {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const name = token.slice(2, eq === -1 ? undefined : eq);
    let raw: string | true = eq === -1 ? true : token.slice(eq + 1);
    if (name === "pretty") {
      pretty = true;
      continue;
    }
    if (name === "args" || name === "args-file") {
      if (raw === true) raw = rest[++i] ?? "";
      const text = name === "args" ? raw : readArgsSource(raw, readStdin);
      base = { ...base, ...readArgsJson(text, name === "args" ? "--args" : raw) };
      continue;
    }
    const flag = flags[name];
    if (!flag) throw new UsageError(`Unknown option --${name} for ${command}. See: ${command} --help`);
    if (raw === true && flag.type !== "bool") {
      const next = rest[i + 1];
      if (next === undefined) throw new UsageError(`--${name} needs a value.`);
      raw = next;
      i++;
    }
    const value = convert(name, flag, raw);
    const into = flag.target === "molecule" ? molecule : flag.target === "tasks" ? tasks : flag.target === "saddle" ? saddle : top;
    into[flag.key] = value;
  }
  if (positionals.length > spec.positionals.length) throw new UsageError(`Too many arguments for ${command}: ${positionals.slice(spec.positionals.length).join(" ")}. Usage: ${spec.usage}`);
  for (const [k, p] of spec.positionals.entries()) {
    const raw = positionals[k];
    if (raw === undefined) {
      if (p.required && base[p.key] === undefined) throw new UsageError(`Missing <${p.key}>. Usage: ${spec.usage}`);
      continue;
    }
    if (p.type === "int" && !/^[+-]?\d+$/.test(raw)) throw new UsageError(`<${p.key}> must be an integer (got "${raw}").`);
    top[p.key] = p.type === "int" ? Number(raw) : raw;
  }
  const args: Record<string, unknown> = { ...base, ...top };
  if (Object.keys(molecule).length > 0) args.molecule = { ...((base.molecule as Record<string, unknown> | undefined) ?? {}), ...molecule };
  if (Object.keys(tasks).length > 0) args.tasks = { ...((base.tasks as Record<string, unknown> | undefined) ?? {}), ...tasks };
  if (Object.keys(saddle).length > 0) args.saddle = { ...((base.saddle as Record<string, unknown> | undefined) ?? {}), ...saddle };
  return { command, tool: spec.tool, args, pretty };
}

function normalizeCommand(name: string): string {
  const command = name.replace(/_/g, "-");
  if (!(command in COMMANDS)) throw new UsageError(`Unknown command "${name}". Commands: ${Object.keys(COMMANDS).join(", ")}. See --help.`);
  return command;
}

function generalHelp(): string {
  const lines = [
    "QuantumBlocks CLI — the MCP tools as commands (SPEC §4.8, ADR 0008). Output: JSON on stdout.",
    "",
    "Usage: node services/mcp/src/cli.ts <command> [arguments] [options]",
    "",
    "Commands:",
    ...Object.entries(COMMANDS).map(([name, c]) => `  ${name.padEnd(15)} ${c.summary}`),
    "",
    "Options for every command:",
    "  --args <json>        Tool arguments as a JSON object, exactly as for the MCP tool (merged under the flags)",
    "  --args-file <path>   The same from a file (- for stdin)",
    "  --pretty             Indent the JSON output",
    "  --help               Help for a command: <command> --help",
    "",
    "Molecules are not kept between CLI runs: compute and export take the molecule inline",
    "(--template / --atoms / --bonds), and export can attach a finished job with --job-id.",
    "",
    "Environment: QB_COMPUTE_URL (default http://127.0.0.1:8765), QB_EXPORT_DIR (default ./quantumblocks-exports),",
    "QB_DATA_DIR (default: the repository's data/).",
    "Exit codes: 0 success, 1 tool error ({\"error\": {code, message}} on stdout), 2 usage error.",
    "",
    "Examples:",
    "  node services/mcp/src/cli.ts get-element O --detail summary",
    "  node services/mcp/src/cli.ts get-orbital O 2 1 1",
    "  node services/mcp/src/cli.ts build-molecule --template H2O",
    "  node services/mcp/src/cli.ts compute --template H2O --frequencies --timeout 600",
    "  node services/mcp/src/cli.ts export --template H2O --job-id <id from compute> --out exports",
    "  node services/mcp/src/cli.ts export O --formats json,svg,formulas",
  ];
  return lines.join("\n");
}

function commandHelp(command: string): string {
  const spec = COMMANDS[command]!;
  const flags = flagsOf(spec);
  const lines = [`${command}: ${spec.summary}`, "", `Usage: node services/mcp/src/cli.ts ${spec.usage}`, "", `Same as the MCP tool "${spec.tool}".`, ""];
  if (Object.keys(flags).length > 0) {
    lines.push("Options:");
    for (const [name, f] of Object.entries(flags)) lines.push(`  --${(name + (f.type === "bool" ? "" : " <value>")).padEnd(22)} ${f.help}`);
    lines.push("");
  }
  lines.push("  --args <json> / --args-file <path>   Tool arguments as JSON (see docs/AI_AGENTS.md)");
  return lines.join("\n");
}

// ---------------------------------------------------------------- main

async function main(argv: readonly string[]): Promise<number> {
  let parsed: ParsedCommand | { help: string };
  try {
    parsed = parseCommandLine(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n`);
      process.stdout.write(`${JSON.stringify({ error: { code: "usage", message: error.message } })}\n`);
      return 2;
    }
    throw error;
  }
  if ("help" in parsed) {
    process.stdout.write(`${parsed.help}\n`);
    return 0;
  }
  registerTsResolve();
  const { createContext, findTool, runTool } = await import("./tools.ts");
  const { errorJson } = await import("./errors.ts");
  const tool = findTool(parsed.tool)!;
  try {
    const result = await runTool(createContext(), tool, parsed.args);
    process.stdout.write(`${JSON.stringify(result, null, parsed.pretty ? 2 : undefined)}\n`);
    return 0;
  } catch (error) {
    const err = errorJson(error);
    process.stderr.write(`Error (${err.code}): ${err.message}\n`);
    process.stdout.write(`${JSON.stringify({ error: err }, null, parsed.pretty ? 2 : undefined)}\n`);
    return 1;
  }
}

// Run only as a script, not when imported by the tests.
function isMainModule(): boolean {
  const script = process.argv[1];
  if (!script) return false;
  try {
    return realpathSync(script) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
