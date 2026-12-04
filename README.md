# QuantumBlocks

A browser-based quantum-chemistry calculator for exploring atoms and molecules:

- **Periodic table → 3D orbitals.** Pick any of the 118 elements and see its occupied orbitals as 3D shapes (s, p, d, f), with full electron, spin and isotope data.
- **Geometric glyphs.** The same atom drawn as concentric shells and a regular polygon whose corners are the valence electrons.
- **Molecule building blocks.** Combine atoms — including unstable combinations — and see where energy goes in, where it is released, and which electrons are left over.
- **AI-readable exports.** JSON, glTF, Gaussian cube, SVG and machine-readable formulas, plus an MCP server, so other AI systems can load the same models.

Status: **Phase 6 complete. All phases of SPEC §10 are delivered and approved by the GPT review ([docs/reviews/gpt-reviews-2026-11-18.md](docs/reviews/gpt-reviews-2026-11-18.md)).** Element mode shows the periodic table, Tier A 3D orbitals (and Tier B orbitals from the compute service), the glyph in both modes and the full element data with sources. Builder mode combines atoms into molecules with Lewis electron accounting, VSEPR shapes and an approximate energy ledger, and can send a molecule to the local compute service ([services/compute/](services/compute/), PySCF) for geometry optimization, molecular orbitals, frequencies, a computed energy ledger and a stability report. The service also offers scalar-relativistic Tier C methods (X2C, Dyall basis) for all 118 elements and can search a transition state to give reaction barriers and an Eyring lifetime class (order of magnitude, for that pathway only). Every element and molecule can be exported as an AI-readable bundle (JSON, glTF, cube, SVG, XYZ, SDF, Molden, formulas.json with MathJSON), and an MCP server and CLI ([services/mcp/](services/mcp/), [docs/AI_AGENTS.md](docs/AI_AGENTS.md)) give AI agents the same functions. The UI is in Japanese and English (switch in the toolbar), and a Credits screen lists every library, dataset and method from [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md). The datasets are in [data/](data/), built from pinned sources by [tools/data-pipeline/](tools/data-pipeline/) and validated against [schemas/](schemas/).

QuantumBlocks is a web app that runs on your own PC; it is not hosted on the internet. On Windows, double-click `start-quantumblocks.cmd`: it starts the web app and the compute service and opens http://localhost:5173 in the browser. By hand: `npm install`, then `npm run dev` and open http://localhost:5173. For the computed features, also start the compute service (setup in [services/compute/README.md](services/compute/README.md)): `python -m quantumblocks_compute serve` in `services/compute`. To let someone on another network look at it, run
`share-quantumblocks.cmd`: it shares a view-only copy (calculations off) through a temporary link
([docs/SHARING.md](docs/SHARING.md)).

| Document | Content |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Product specification, phases, acceptance criteria |
| [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md) | Every library, dataset and method used, with license and citation |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setup from a fresh clone, tests and the pull-request workflow |
| [AGENTS.md](AGENTS.md) | Conventions for AI agents (Codex / GPT) and contributors |
| [docs/AI_AGENTS.md](docs/AI_AGENTS.md) | For AI agents using QuantumBlocks: export bundles, the MCP server and the CLI |
| [research/](research/README.md) | Research workspace: studies done with QuantumBlocks by people and AI assistants (Claude, GPT), cross-checked |
| [CLAUDE.md](CLAUDE.md) | Conventions for Claude |

Usage: personal, non-commercial research. Code license: MIT ([LICENSE](LICENSE)); third-party data keeps its own terms. All third-party work is attributed in [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md).
