/**
 * MCP server factory (SPEC §4.8, ADR 0008): registers every tool of tools.ts on an McpServer.
 *
 * Every tool result carries `structuredContent` (the JSON object) and a text content block with the
 * same JSON, for clients that read only text. Failures, expected or not, come back as tool results
 * with `isError: true` and `structuredContent.error = {code, message, details?}`; a tool never
 * throws into the SDK, so one bad call cannot take the server down.
 *
 * Input validation is part of this: the SDK validates `inputSchema` before the handler runs and
 * would answer a bad argument with a text-only error. So the SDK gets a schema that publishes the
 * tool's JSON Schema in tools/list but accepts any arguments, and runTool validates them with the
 * zod schema, which gives the error code "invalid-input" like every other failure.
 *
 * A result whose JSON-RPC message would be too large for common stdio clients (they close the
 * connection above 10 MiB) is replaced by the error "too-large".
 */

import { readFileSync } from "node:fs";
import { McpServer, type StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { errorJson, ToolError } from "./errors.ts";
import { runTool, TOOLS, type AnyTool, type CallOptions, type Json, type ToolContext } from "./tools.ts";

export const SERVER_NAME = "quantumblocks";

export const SERVER_VERSION: string = (() => {
  try {
    return (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version?: string }).version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
})();

const INSTRUCTIONS =
  "QuantumBlocks: element data, Tier A orbitals (hydrogen-like, Slater Z_eff), glyphs, a molecule builder (Lewis accounting, VSEPR, table energy ledger), Tier B (and scalar-relativistic Tier C) calculations through the local compute service, and AI-readable export bundles. " +
  "Every number carries its source or method label; Tier A and builder values are models, not exact results. Units: orbitals in bohr, molecule coordinates in Å, energies in hartree/eV/kJ/mol as labelled. " +
  "Typical flow: build_molecule → compute (optional, needs the compute service) → export. See docs/AI_AGENTS.md.";

/**
 * Upper bound for the serialized tool result, in bytes. The MCP TypeScript client's stdio reader
 * closes the connection on a message above 10 MiB (STDIO_DEFAULT_MAX_BUFFER_SIZE); this leaves room
 * for the JSON-RPC envelope and the escaping of the text block inside it.
 */
export const MAX_RESULT_BYTES = 8 * 1024 * 1024;

export function toolResult(value: Json) {
  const text = JSON.stringify(value);
  // The message carries the JSON twice (text block and structuredContent); the text block is
  // escaped once more inside the JSON-RPC message, so it counts slightly above its length.
  const textBytes = Buffer.byteLength(JSON.stringify(text), "utf8");
  const bytes = textBytes + Buffer.byteLength(text, "utf8");
  if (bytes > MAX_RESULT_BYTES) {
    return errorResult(
      new ToolError(
        "too-large",
        `The result is ${(bytes / 1048576).toFixed(1)} MiB, above the ${MAX_RESULT_BYTES / 1048576} MiB limit for one MCP message. Ask for less (a smaller grid_size, detail "summary"), or write files with export.`,
        { bytes, limit_bytes: MAX_RESULT_BYTES },
      ),
    );
  }
  return { content: [{ type: "text" as const, text }], structuredContent: value };
}

export function errorResult(error: unknown) {
  const err = errorJson(error);
  return { isError: true, content: [{ type: "text" as const, text: `Error (${err.code}): ${err.message}` }], structuredContent: { error: err } };
}

/**
 * A Standard Schema that publishes `schema`'s JSON Schema (for tools/list) but accepts any value,
 * so that validation happens in runTool and failures get the uniform error shape.
 */
export function publishOnly(schema: AnyTool["inputSchema"]): StandardSchemaWithJSON<unknown, unknown> {
  const standard = schema["~standard"];
  return {
    "~standard": {
      version: 1,
      vendor: "quantumblocks",
      validate: (value: unknown) => ({ value }),
      jsonSchema: standard.jsonSchema,
    },
  };
}

function register(server: McpServer, ctx: ToolContext, tool: AnyTool): void {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: publishOnly(tool.inputSchema),
      annotations: {
        title: tool.title,
        readOnlyHint: tool.readOnly,
        destructiveHint: false,
        idempotentHint: tool.idempotent,
        openWorldHint: false,
      },
    },
    async (args: unknown, extra: { mcpReq?: { signal?: AbortSignal } }) => {
      try {
        const options: CallOptions = { signal: extra?.mcpReq?.signal };
        return toolResult(await runTool(ctx, tool, args, options));
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}

/** A server with all tools; `ctx` is shared, so molecules outlive a single protocol instance. */
export function createServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  for (const tool of TOOLS) register(server, ctx, tool);
  return server;
}
