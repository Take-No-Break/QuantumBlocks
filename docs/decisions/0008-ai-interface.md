# 0008 — AI interface: export bundles, formulas.json, MCP server and CLI

Date: 2026-11-11 · Status: accepted (implementation contract for Phase 5)

## Context

Phase 5 (SPEC §10) makes every model readable by other AI systems. Its parts are:

- export bundles (SPEC §4.7);
- `formulas.json` with MathJSON trees and test vectors (SPEC §6.4);
- an MCP server and a CLI with the same functions (SPEC §4.8);
- agent documentation.

Acceptance has two parts:

- Claude and GPT, given only an exported bundle, answer a fixed question set correctly.
- The formula test vectors reproduce in both TypeScript and Python.

Research, with independent verification, was done on 2026-11-11. It covered the MCP SDK, the format specifications and MathJSON. The notes are in the session scratchpad and are summarized here.

## Decisions

### Where the code lives

| Part | Location | Language |
|---|---|---|
| Exporters (JSON, GLB, cube, SVG, XYZ, SDF, formulas.json, bundle README, ZIP) | `packages/core/src/export/` | TypeScript, no new dependency |
| MathJSON evaluator, TypeScript | `packages/core/src/mathjson.ts` | TypeScript |
| MathJSON evaluator, Python, and the cross-implementation test | `services/compute/src/quantumblocks_compute/mathjson.py` | Python, standard library |
| Molden and Tier B cube for computed jobs | `services/compute` endpoints | Python (PySCF writers) |
| MCP server and CLI | `services/mcp` (npm workspace `@quantumblocks/mcp`) | TypeScript, run by Node with type stripping |
| Export buttons | `apps/web` | TypeScript |

### Bundle layout

A bundle is a directory, or a ZIP file with stored entries (no compression, own writer) for browser downloads, named `<id>/`.

| File | Element bundle | Molecule bundle | Content |
|---|---|---|---|
| `README.md` | yes | yes | For AI readers: what each file is, units, conventions, sources and the approximation tier. Written to be read first. When a compute result is included, the sources also list the Tier B method citations from `compute.result.method.citations` (with their verification notes). |
| `<id>.json` | yes | yes | The full data. Element: the `data/elements` record plus glyph layouts (both modes) and the list of Tier A orbitals with Z_eff and ⟨r⟩. Molecule: atoms and bonds, the electron accounting, VSEPR centres and geometry, the table ledger, and the compute result if one exists. Includes `provenance` and citations (dataset sources, and the Tier B method citations when a compute result is included). Schema `quantumblocks/export/1` (`schemas/export.schema.json`). |
| `<id>.glb` | yes | yes | glTF 2.0 binary. Element: Tier A isosurface meshes of the shown or valence orbitals (+ and − phase as separate primitives and materials). Molecule: atoms as spheres and bonds as cylinders, both as meshes. The full data JSON is in `asset.extras` and in `extras` of each node. A file holds only the meshes and materials that its nodes use (no glTF Validator `UNUSED_OBJECT`). |
| `<id>-<orbital>.cube` | yes (Tier A, one per valence orbital) | yes (MOs, when computed: HOMO and LUMO by default) | Gaussian cube. Header and atom lines in the fixed-column layout `I5,3F12.6` and `I5,4F12.6` with no separators (the same as the compute service's cubes), so that readers that cut by column and readers that split on white space both read them. Distances in bohr; ψ values; x outermost, z innermost; 6 values per line, `%13.5E`. |
| `<id>.svg` | yes (both glyph modes, `-valence.svg` and `-slots.svg`) | yes (one per atom, `-atom<k>.svg`) | SVG 1.1. The glyph definition (formula ids, parameters and corner list) is JSON inside `<metadata>`, in a CDATA section, in a project namespace element `<qb:glyph xmlns:qb="https://quantumblocks.local/ns/glyph/1">`. |
| `formulas.json` | yes | yes | See below. |
| `<id>.xyz` | — | yes | Atom count, a comment line (title, method, units Å), then `Symbol x y z` in Å. |
| `<id>.sdf` | — | yes | MDL V2000. Bonds are Kekulé (1, 2 or 3): types 4–8 are query-only in V2000. A dative bond is written as single, with the formal charges in `M  CHG`. The formal charges come from the accounting (−15…+15). Data items cover formula, charge, multiplicity and source. Ends with `M  END` and `$$$$`. |
| `<id>.molden` | — | yes, when computed | PySCF `molden` writer through the compute service. |

**Coordinates and units.**
- Builder geometry (VSEPR, Tier A estimate) or the computed geometry (Tier B), as chosen, for the JSON, XYZ, SDF and GLB files. The JSON says which.
- Cube and Molden files come from the compute service and always carry the geometry of the compute job (optimized or the input geometry). When the builder geometry is chosen, the README, the file notes and `conventions.cube_molden_geometry` in the JSON say that these files use a different geometry from the XYZ, SDF and GLB files.
- Å in XYZ, SDF and JSON; bohr in cube and Molden, as those formats require.

**Labelling.** Every number in a bundle carries its source or method label, as in the UI. Approximation notes are copied into `README.md`.

### formulas.json (SPEC §6.4, with one extension)

- **Formulas included:**
  - `orbital.radial` (R_nl)
  - `orbital.laguerre` (generalized Laguerre polynomial)
  - `orbital.angular` (real spherical harmonic, written as an explicit associated-Legendre sum without the Condon–Shortley phase)
  - `orbital.psi`
  - `orbital.mean_radius`
  - `orbital.isosurface`
  - `glyph.corner_x`, `glyph.corner_y`
  - `glyph.probability_radius`
  - `glyph.shell_radius`
  - `zeff.slater` (definition text only)
- **Fields per formula:** `id`, `name`, `description`, `latex`, `expr`, `variables` (symbol, meaning, unit), `parameters` (the concrete values for this bundle), `reference_implementation` (TS and Python paths), and `test_vectors` (inputs, expected output, tolerance).
- **Extension:** an optional `definition` text field for quantities that are not closed forms. The 90 % isosurface level is one: its `expr` is the density |ψ|², and the definition explains the level. SPEC §6.4 is updated to match.
- **The `expr` subset** is a project-defined structural subset of MathJSON. It is not the Compute Engine's "canonical" form, which is not stable across versions.
  - Numbers are finite JSON numbers. Symbols match `^[a-zA-Z_][a-zA-Z0-9_]*$`. **The names `i` and `e` are never used** (Compute Engine reads them as the imaginary unit and Euler's number). Every other name that matches the pattern is an ordinary variable, including names that JavaScript objects inherit (`constructor`, `toString`, `__proto__`, …); an evaluator must not resolve them to anything else.
  - Constant symbols: `Pi` (π) and `True` (the default condition of `Which`). They are symbols, not operators: `"Pi"` is π, and `["Pi"]` is rejected as an unknown operator. Neither can be a variable or a `Sum`/`Product` index.
  - Operators: `Add`, `Subtract`, `Negate`, `Multiply`, `Divide`, `Power`, `Sqrt`, `Exp`, `Sin`, `Cos`, `Abs`, `Floor`, `Factorial`, `Binomial`, `Sum` and `Product` with `["Limits", var, lo, hi]`, `Which`, `Equal`, `Greater` and `GreaterEqual`.
  - The result of an evaluation is a finite number; anything else (unknown operator or symbol, a value outside a function's domain, a non-finite result) is an error.
  - **Integer powers of variables** are written as `["Product", x, ["Limits", "q", 1, n]]`, so that x⁰ = 1 also in Compute Engine (it evaluates 0⁰ as indeterminate).
- **Evaluators.** The TypeScript and Python evaluators implement exactly this subset.
- **Cross-implementation test.** Both evaluators reproduce every test vector of the generated `formulas.json` to a relative 1e-10. The test vectors for the orbital formulas are the shared Tier A vectors.

### Fixed AI question set (acceptance)

Stored with expected answers in `tests/ai-acceptance/questions.json`.

**Element bundle for O:**
1. Number of unpaired electrons.
2. Number of valence electrons and the glyph corner count in valence mode.
3. Ground-state configuration and term symbol.
4. Number of radial and angular nodes of 2p, and the sign of ψ(2p_x) on +x.
5. Mean radius ⟨r⟩ of 2p in bohr with the given Z_eff.
6. Whether the most abundant isotope is stable, and its abundance.

**Molecule bundle for H₂O (with a computed result):**
7. Lone pairs on O.
8. H–O–H angle: ideal VSEPR and computed.
9. Which ledger entries release energy, and the total.
10. HOMO energy in eV.
11. Is the structure a minimum or a saddle point?
12. Number of unpaired electrons.

**Grading.** A fresh agent receives only the bundle directory and the questions, with no repository access. Answers are graded automatically against the expected values with tolerances.

**Who runs it.**
- Claude: Phase 5 runs it with fresh Claude agents.
- GPT: the Codex CLI with the owner's ChatGPT sign-in, in an isolated sandbox without network access (12/12 on 2026-11-18).

### MCP server (`services/mcp`)

- **SDK.** `@modelcontextprotocol/server` 2.4.0, the v2 stable line (Apache-2.0; parts of it are MIT under the licensing transition). Tests use `@modelcontextprotocol/client` 2.4.0, and the schemas use `zod` 4.6.7.
- **Why v2.** The v1 package `@modelcontextprotocol/sdk` is in maintenance until about January 2027.
- **Install.** Dependencies are installed with `npm install --before=2026-10-28T23:59:59Z`, and the lockfile is committed. The licenses of code bundled into the v2 `dist` files (ajv, ajv-formats, @cfworker/json-schema, fast-uri, …) are recorded by hand in `docs/THIRD_PARTY.md`, because license-checker cannot see them.
- **Transport.** stdio only, so nothing listens on the network.

**Tools.** All are read-only except `export`. The names follow SPEC §4.8.

| Tool | Input | Output |
|---|---|---|
| `list_elements` | optional filter | Z, symbol, names, block, category, configuration, status |
| `get_element` | symbol | the element record (as in the JSON bundle) |
| `get_orbital` | symbol, n, l, m, format `json` \| `cube` \| `glb` | Tier A orbital: formula parameters plus the mesh summary; cube text; or GLB as base64 |
| `get_glyph` | symbol, mode `valence` \| `slots` | SVG text and the glyph definition |
| `build_molecule` | atoms (symbols, optional charges), bonds (pairs and orders, optional dative), multiplicity | molecule id, accounting, VSEPR shapes, table ledger (kept in memory for the session) |
| `compute` | molecule id, method, tasks | runs a job on the compute service (`QB_COMPUTE_URL`, default `http://127.0.0.1:8765`) and waits up to its time limit; returns a summary (status, energy, geometry, HOMO and LUMO, ledger, stability) and stores the full result with the molecule |
| `export` | element symbol or molecule id, formats, output directory | writes the bundle; returns the file paths |

**Writes by `export`.**
- Only inside the output directory (default `./quantumblocks-exports`).
- It refuses to overwrite: a numbered suffix is added instead.
- It never deletes anything.
- Fetching the Molden and cube files from the compute service has an overall time budget of 45 s. If it runs out, or the service cannot be reached, the bundle is written without those files and the result says so in `warnings`.
- A cancelled export writes nothing. Cancellation is checked after every asynchronous step up to the commit point (the single ZIP write, or the last file of a directory bundle). If it arrives while a directory bundle is being written, the files and the directory created by that call are removed again; files that existed before are never touched.

**Errors.** Every failure is a tool result with `isError` and `{error: {code, message}}`; the server never crashes. Codes include:
- `invalid-input`: the arguments do not match the schema. The server validates them itself, so this shape also holds for schema errors.
- `too-large`: a cube or GLB result above 3 MiB is refused inline (an MCP client closes the connection on messages over 10 MiB). The message gives the matching `export` call. Element cube files from `export` use their own fixed grid of 40 points per axis.
- `cancelled`: the call was cancelled.
- `service-offline`: the compute service cannot be reached.

**Registration.** The README gives the commands for Claude Code (`claude mcp add … -- node services/mcp/src/index.ts`) and Codex (`codex mcp add …`, with `tool_timeout_sec` raised for compute).

### CLI

`node services/mcp/src/cli.ts <command>` offers the same functions as the MCP tools, as subcommands. Output is JSON on stdout. This serves agents without MCP.

### Agent documentation

`docs/AI_AGENTS.md` explains, for AI agents:

- how to use the bundles, the MCP server and the CLI;
- units and conventions;
- tiers and approximations;
- a worked example.

It is linked from README.md and AGENTS.md.

## Consequences

- **New npm dependencies**, in `services/mcp` only: `@modelcontextprotocol/server`, `@modelcontextprotocol/client` (dev) and `zod`. The root `workspaces` gains `services/mcp`, and `tools/check-licenses.mjs` scans it.
- **Spec change.** The `definition` field extends SPEC §6.4.
- **GPT half done (2026-11-18).** Given only the O and H2O bundles, GPT answered 12/12 correctly (`docs/reviews/gpt-reviews-2026-11-18.md`).
