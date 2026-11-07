# 0001 — Monorepo and technology stack

- Status: accepted
- Date: 2026-11-07

## Context

QuantumBlocks has a browser app, shared physics code, a Python compute service, an MCP server and a data pipeline (docs/SPEC.md §8). Contributors are Claude, GPT / Codex and, later, a human collaborator. All parts must be versioned together because data schemas, formulas and their implementations must stay in sync.

## Decision

- One Git repository with npm workspaces (`apps/*`, `packages/*`). npm is used because it ships with Node.js; no extra package manager is required.
- TypeScript for the browser app and shared code; React + Vite for the app; three.js for 3D (added in Phase 2).
- Python for the compute service in `services/compute`, with its own `pyproject.toml` and virtual environment.
- Dependency versions are pinned exactly (`--save-exact`, `==` in Python).
- Every direct dependency must be listed in `docs/THIRD_PARTY.md`; `tools/check-licenses.mjs` enforces this and the license allowlist.

## Consequences

- One pull request can change a schema, its TypeScript and Python implementations, and their tests together.
- TypeScript 7 (the native compiler) is used from the start; if a tool turns out to be incompatible, pin TypeScript 5.x and record it here.
