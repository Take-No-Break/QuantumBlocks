#!/usr/bin/env node
/**
 * QuantumBlocks MCP server over stdio (SPEC §4.8, ADR 0008).
 *
 *   node services/mcp/src/index.ts
 *
 * stdout carries only the protocol; diagnostics go to stderr. Nothing listens on the network.
 * Environment: QB_COMPUTE_URL (default http://127.0.0.1:8765), QB_EXPORT_DIR (default
 * ./quantumblocks-exports), QB_DATA_DIR (default: the repository's data/ directory).
 */

import { registerTsResolve } from "./ts-resolve.ts";

// stdout is the protocol channel: one stray line breaks the client's JSON-RPC parsing. Route the
// console methods that print to stdout to stderr, for this code and every library it loads.
for (const method of ["log", "info", "debug", "dir", "table"] as const) {
  console[method] = (...args: unknown[]) => console.error(...args);
}

// Must run before @quantumblocks/core is loaded (see ts-resolve.ts), hence the dynamic imports.
registerTsResolve();

const { serveStdio } = await import("@modelcontextprotocol/server/stdio");
const { createServer, SERVER_VERSION } = await import("./server.ts");
const { createContext } = await import("./tools.ts");

const ctx = createContext();

// A failure outside a tool call is logged, never fatal: the session's molecules stay available.
process.on("uncaughtException", (error) => console.error("quantumblocks-mcp: uncaught exception:", error));
process.on("unhandledRejection", (reason) => console.error("quantumblocks-mcp: unhandled rejection:", reason));

const handle = serveStdio(() => createServer(ctx), { onerror: (error) => console.error("quantumblocks-mcp:", error.message) });

const shutdown = () => {
  void handle.close().finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.error(`quantumblocks-mcp ${SERVER_VERSION} on stdio (compute service: ${ctx.compute.baseUrl}, data: ${ctx.data.dir})`);
