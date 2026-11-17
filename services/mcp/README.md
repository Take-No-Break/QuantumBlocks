# @quantumblocks/mcp — MCP server and CLI

Model Context Protocol server and command-line interface that expose QuantumBlocks to AI agents (SPEC §4.8, [ADR 0008](../../docs/decisions/0008-ai-interface.md)). How to *use* it as an agent, with units, tiers and a worked example: [docs/AI_AGENTS.md](../../docs/AI_AGENTS.md).

## Run

Requires Node ≥ 22.18 (Node runs the TypeScript sources directly with type stripping; there is no build step) and `npm install` at the repository root.

```
node services/mcp/src/index.ts          # MCP server on stdio
node services/mcp/src/cli.ts --help     # CLI, JSON on stdout
```

| Variable | Default | Meaning |
|---|---|---|
| `QB_COMPUTE_URL` | `http://127.0.0.1:8765` | Compute service (ADR 0007) used by `compute` and by `export` of computed molecules |
| `QB_EXPORT_DIR` | `quantumblocks-exports` | Default export directory, relative to the working directory |
| `QB_DATA_DIR` | the repository's `data/` | Generated datasets (resolved relative to this package, not to the working directory) |

Registration for Claude Code (project `.mcp.json` at the repository root, or `claude mcp add quantumblocks -- node services/mcp/src/index.ts`) and for Codex (`codex mcp add …`, with `tool_timeout_sec` raised for compute) is described in docs/AI_AGENTS.md.

## Tools

`list_elements`, `get_element`, `get_orbital`, `get_glyph`, `build_molecule`, `compute`, `export`. All are read-only except `export`, which writes only inside its output directory, adds a numbered suffix instead of overwriting, and never deletes. Input schemas are zod v4 objects; results carry `structuredContent` plus the same JSON as text; failures are `isError` results with `structuredContent.error = {code, message, details?}`, never a crash. That includes schema validation: the SDK is given a schema that only publishes the JSON Schema (`publishOnly` in `server.ts`), and `runTool` validates with zod, so a bad argument gives `invalid-input` like every other error.

Limits that protect the stdio session: `get_orbital` refuses cube or GLB output above 3 MiB with `too-large` (pointing to `export`), and any result whose message would exceed 8 MiB is refused the same way (the MCP TypeScript client closes the connection above 10 MiB). stdout carries only protocol messages; `index.ts` routes `console.log`/`info`/`debug` to stderr.

`export` of a computed molecule fetches the Molden file and the HOMO/LUMO cubes within an overall budget of 45 s (`exportFetchBudgetMs` in the tool context), stops after the first timeout or connection failure, and honours the MCP call's abort signal: a cancelled export writes nothing. The molecule keeps the most recent *finished* compute result for export; a newer job that is still running or failed is reported (`latest_job`, export `warnings`) but does not replace it.

## Layout

| File | Content |
|---|---|
| `src/index.ts` | stdio entry point (`serveStdio`) |
| `src/cli.ts` | CLI entry point and argument parser |
| `src/server.ts` | `McpServer` factory: registers the tools, result and error wrapping |
| `src/tools.ts` | The tool schemas and implementations, shared by server and CLI |
| `src/molecules.ts` | Builder adapters (same core functions as the web builder) and the in-memory molecule store |
| `src/compute-client.ts` | HTTP client for the compute service: submit, poll with backoff (0.5 s × 1.5, at most 5 s), Molden and cube files, clear `service-offline` errors |
| `src/data.ts` | Read-only access to `data/` |
| `src/ts-resolve.ts` | Resolve hook so plain Node can load `@quantumblocks/core` (its `./x.js` specifiers point at `.ts` files) |

## Tests

```
npx vitest run --root services/mcp        (or: npm test --workspace @quantumblocks/mcp)
npm run typecheck --workspace @quantumblocks/mcp
```

- `tools.test.ts`: the tools in process, with a fake compute service (offline, polling, resume, mismatched job, HTTP errors, a pending job that must not replace a finished result), a real HTTP service that never answers the file requests (export time budget and cancellation), size limits, portable molecule ids, and real file writes in a temporary directory (suffixes, no overwrite).
- `server.test.ts`: spawns the server over stdio with the SDK client and calls every tool, including error results, schema-validation errors and the largest allowed `grid_size`; a raw stdio client checks that every stdout line is a JSON-RPC message below the client's 10 MiB limit.
- `cli.test.ts`: the argument parser and every command as a real process (including an unreadable `--args-file`).
- The live compute tests (HF/def2-SVP water with optimization and frequencies, then a full export with Molden and cubes) run only when the compute service answers at `QB_COMPUTE_URL`; otherwise they are skipped.
