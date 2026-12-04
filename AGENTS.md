# Agent and Contributor Guide

This file is read by Codex / GPT and by human contributors. Claude reads `CLAUDE.md`, which points here.

## Project

QuantumBlocks — browser-based quantum-chemistry calculator. The source of truth for scope and requirements is [docs/SPEC.md](docs/SPEC.md). If code and spec disagree, raise it; do not silently change either.

Setup and the pull-request workflow are in [CONTRIBUTING.md](CONTRIBUTING.md).

To *use* QuantumBlocks as an AI agent (export bundles, MCP server, CLI), read [docs/AI_AGENTS.md](docs/AI_AGENTS.md). Research studies done with these tools live in [research/](research/README.md), with their own rules for sources, reproduction and cross-checks.

## Rules

1. **Scientific honesty.** Every displayed or exported number carries a source (dataset) or a method label (tier, method, basis set). Never present an approximation as exact. Mark predicted values as predicted.
2. **No unregistered dependencies.** Before adding any library, dataset, basis set or published value, add it to [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md) with verified license terms and citation. GPL code is not allowed.
3. **Data is generated, not hand-edited.** Files in `data/` are produced by `tools/data-pipeline/` from pinned source versions.
4. **Tests prove physics.** New physics code comes with tests against reference data or mathematical properties (normalization, node counts, symmetry). TypeScript and Python implementations of the same formula must agree on shared test vectors.
5. **Language.** Code, comments, docs, commit messages and PR descriptions in English. UI strings only through i18n keys (`ja` first, `en` later).
6. **Owner data.** Never delete or overwrite the owner's saved work; tests use sample data.

## Workflow

- Feature branches and pull requests; `main` stays buildable.
- Each phase in SPEC §10 ends with passing tests, an independent review, and owner sign-off.
- Record architectural decisions as short ADRs in `docs/decisions/NNNN-title.md`.

## Roles

- Claude: developer (initial phases).
- GPT / Codex: independent reviewer at phase ends and before pull requests.
- T-san: the owner's workspace application that runs Claude, Codex / GPT and the GitHub CLI together (SPEC §13); it follows these rules like any agent.

## Layout (planned)

```
apps/web/            browser app
packages/core/       shared TypeScript (schemas, Tier A physics, glyphs)
services/compute/    Python compute service (PySCF native on Windows; tblite/xTB needs Linux or WSL2)
services/mcp/        MCP server
tools/data-pipeline/ dataset generation
data/                generated datasets
schemas/             JSON Schemas
docs/                spec, register, decisions
```
