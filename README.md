# QuantumBlocks

A browser-based quantum-chemistry calculator for exploring atoms and molecules:

- **Periodic table → 3D orbitals.** Pick any of the 118 elements and see its occupied orbitals as 3D shapes (s, p, d, f), with full electron, spin and isotope data.
- **Geometric glyphs.** The same atom drawn as concentric shells and a regular polygon whose corners are the valence electrons.
- **Molecule building blocks.** Combine atoms — including unstable combinations — and see where energy goes in, where it is released, and which electrons are left over.
- **AI-readable exports.** JSON, glTF, Gaussian cube, SVG and machine-readable formulas, plus an MCP server, so other AI systems can load the same models.

Status: **Phase 4 (compute service).** Element mode shows the periodic table, Tier A 3D orbitals (and Tier B orbitals computed by the service), the glyph in both modes and the full element data with sources. Builder mode combines atoms into molecules with Lewis electron accounting, VSEPR shapes and an approximate energy ledger, and can send a molecule to the local compute service ([services/compute/](services/compute/), PySCF): geometry optimization, molecular orbitals with an energy-level diagram, vibrational frequencies, a computed energy ledger and a stability report. The UI is in Japanese. The datasets are in [data/](data/), built from pinned sources by [tools/data-pipeline/](tools/data-pipeline/) and validated against [schemas/](schemas/).

Run it locally: `npm install`, then `npm run dev` and open http://localhost:5173. For the computed features, also start the compute service (setup in [services/compute/README.md](services/compute/README.md)): `python -m quantumblocks_compute serve` in `services/compute`.

| Document | Content |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Product specification, phases, acceptance criteria |
| [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md) | Every library, dataset and method used, with license and citation |
| [AGENTS.md](AGENTS.md) | Conventions for AI agents (Codex / GPT) and contributors |
| [CLAUDE.md](CLAUDE.md) | Conventions for Claude |

Usage: personal, non-commercial research. Code license: MIT ([LICENSE](LICENSE)); third-party data keeps its own terms. All third-party work is attributed in [docs/THIRD_PARTY.md](docs/THIRD_PARTY.md).
