# Research workspace

This folder is where people and AI assistants use QuantumBlocks to study questions about atoms and molecules. Each study keeps its question, method, numbers and conclusion together, so another person or another AI can check it.

QuantumBlocks gives every assistant the same tools through its MCP server:
- element data with sources;
- Tier A orbitals;
- the molecule builder;
- Tier B / C calculations;
- export bundles.

Claude (Claude Code) and GPT (Codex CLI) both use these tools, directly or inside T3 Code. The tools are described in [docs/AI_AGENTS.md](../docs/AI_AGENTS.md).

## Start

1. **Calculations need the compute service.** Double-click `start-quantumblocks.cmd`, which also opens the app. Or run `services/compute/.venv/Scripts/python -m quantumblocks_compute serve`. Element data, orbitals, the builder and exports work without it.
2. **Open the repository folder `D:\QuantumBlocks` in T3 Code** (or in a terminal), and start a Claude or Codex thread there.
   - **Claude Code** reads the project's `.mcp.json`. The first time, it asks you to approve the `quantumblocks` server.
   - **Codex** reads `~/.codex/config.toml`. The `quantumblocks` server must be registered there once; see "Registering the server" in [docs/AI_AGENTS.md](../docs/AI_AGENTS.md).
   - Check: ask the assistant to "list the QuantumBlocks tools". You should see `list_elements`, `get_element`, `get_orbital`, `get_glyph`, `build_molecule`, `compute` and `export`.
3. **Copy `TEMPLATE.md` to a new study folder** and fill it in as the work goes. Name the folder `research/YYYY-MM-DD-short-topic/`.

## Rules for every study

These extend the scientific-honesty rule in [AGENTS.md](../AGENTS.md).

- **Every number carries its origin:**
  - a dataset source (`ciaaw`, `nist-asd`, `nubase2020`, …);
  - a method label (Tier A model, builder model, `b3lyp/def2-svp`, …);
  - or an outside reference with its citation.
- **Never present a model or an approximation as exact.**
- **Keep three kinds of statement apart:**
  - what was **computed or looked up**;
  - what was **derived** from those numbers by hand or by a script (show the formula and inputs);
  - what is **interpretation**.
- **Record how to reproduce:**
  - the tool calls (tool, arguments);
  - the method and basis;
  - the `job_id` of calculations;
  - any script, saved in the study folder.
- **Cross-check before calling a result established.** A second assistant (or person) repeats the key numbers independently from the inputs, without seeing the first answer's numbers, and the study records both. A disagreement stays in the study until it is resolved; it is not edited away.
- **Bundles and files.**
  - Export bundles into the study folder: `export` with `output_dir` set to `research/<study>/bundles`.
  - Small files (JSON, README, XYZ, SDF, SVG, Molden) are kept in Git.
  - Large ones (`*.cube`, `*.glb`, `*.zip`) are ignored. They can be exported again from the recorded calls.
- **Outside values** (constants, literature numbers) are cited in the study. They are not added to `data/`, which is generated only from the registered pinned sources ([docs/THIRD_PARTY.md](../docs/THIRD_PARTY.md)).

## Studies

| Study | Question | Status |
|---|---|---|
| [2026-11-24-atomic-weight-scale](2026-11-24-atomic-weight-scale/README.md) | Why does a "hydrogen = 1" scale differ from the carbon-12 scale by about 0.8 %? | cross-checked (Claude, GPT) |
| [2026-11-24-binding-energy-per-nucleon](2026-11-24-binding-energy-per-nucleon/README.md) | How tightly is each nucleus bound, per nucleon, across the periodic table? | cross-checked (Claude, GPT) |
