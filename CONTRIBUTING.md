# Contributing to QuantumBlocks

This guide takes a new contributor from a fresh clone to a full test run. The rules every contributor and agent follows are in [AGENTS.md](AGENTS.md). The specification is [docs/SPEC.md](docs/SPEC.md).

## 1. Prerequisites

| Tool | Version | Needed for |
|---|---|---|
| Git | any recent | everything |
| Node.js | 22 or later (CI uses 24) | web app, shared TypeScript, MCP server |
| Python | 3.12 or later (CI uses 3.12 on Linux and 3.14 on Windows) | data pipeline, compute service |
| GitHub CLI (`gh`) | optional | pull requests |

The compute service runs natively on Windows, Linux and macOS (PySCF). Only the GFN2-xTB method (tblite) needs Linux or WSL2, and the tests that use it skip on other systems.

## 2. Web app, shared code and MCP server

From the repository root:

```bash
npm ci                 # exact versions from package-lock.json
npm run typecheck
npm test               # Vitest; tests that need the compute service skip when it is not running
npm run build
npm run licenses       # fails if a dependency is missing from docs/THIRD_PARTY.md
npm run dev            # http://localhost:5173
```

## 3. Compute service (Python)

Install with the constraints file, so that every transitive package has its pinned version.

Windows (PowerShell):

```powershell
cd services/compute
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]" -c constraints.txt
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m quantumblocks_compute serve      # http://127.0.0.1:8765
```

Linux / WSL2 (adds xTB):

```bash
cd services/compute
python3 -m venv .venv
.venv/bin/python -m pip install -e ".[dev,xtb]" -c constraints.txt
.venv/bin/python -m pytest
.venv/bin/python -m quantumblocks_compute serve
```

The full compute test suite takes about 10–15 minutes. It runs real quantum-chemistry calculations, including reference molecules, barrier searches and relativistic atoms. For a quick check while you work, run single files, for example `pytest tests/test_saddle.py tests/test_lifetime.py`. Details on threads, time limits and the API are in [services/compute/README.md](services/compute/README.md).

With the service running, `npm test` also runs the live tests of the MCP server against it.

## 4. Data pipeline

Only needed when you change `data/` or its sources (`data/` is generated, never hand-edited):

```bash
cd tools/data-pipeline
python -m venv .venv
.venv/Scripts/python -m pip install -e ".[dev]"     # Linux/macOS: .venv/bin/python
.venv/Scripts/python -m pytest
.venv/Scripts/python -m quantumblocks_data check    # fails if data/ differs from the pinned sources
```

## 5. Workflow

1. Create a feature branch from `main` (for example `phase-6c/tier-c-x2c` or `fix/short-name`). `main` must always build.
2. Read the ADRs in [docs/decisions/](docs/decisions/) that touch your area. Record a new architectural decision as the next numbered ADR.
3. Before you add a library, dataset, basis set or published value, add it to [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md) with its verified license and citation. GPL code is not allowed.
4. New physics comes with tests against reference data or mathematical properties. Fix reference values, their sources and tolerances in the test file before the first run. A TypeScript and a Python implementation of the same formula must agree on the shared test vectors (`packages/core/test-vectors/`).
5. Every number that the app shows or exports carries its source or method label, including the accuracy tier. Never present an approximation as exact.
6. UI text goes through i18n keys, in both `apps/web/src/locales/ja.json` and `en.json`; a test checks that the keys match. Code, comments, docs and commit messages are in English.
7. Run the checks of sections 2 and 3, then open a pull request against `main`. Its description says what changed, how it was checked, and what is not done. CI runs the same checks on Linux and Windows.
8. A pull request is merged when CI passes and the review is done (an independent review at phase ends; see SPEC §13).
   With the label `auto-merge`, a pull request that the owner opened from a branch of this repository is merged by the CI job "Auto-merge" as soon as every check passes (a merge commit; nothing is merged if new commits arrived during the run).

## 6. Owner data

Never delete or overwrite the owner's saved work. Tests use sample data only. Export writes only into its output directory and never overwrites a file.

## 7. AI agents

Agents follow the same rules: [AGENTS.md](AGENTS.md) for Codex / GPT, and [CLAUDE.md](CLAUDE.md) for Claude. To *use* QuantumBlocks from an agent (MCP server, CLI, export bundles), see [docs/AI_AGENTS.md](docs/AI_AGENTS.md).
