# QuantumBlocks for AI agents

This page is for AI agents (Claude, GPT/Codex and others) that **use** QuantumBlocks: to read an exported bundle, to call the MCP server, or to run the CLI. Contributors to the code follow [AGENTS.md](../AGENTS.md) instead. The design is recorded in [ADR 0008](decisions/0008-ai-interface.md); the requirements are SPEC §4.7 and §4.8.

There are three ways in:

| You have | Use |
|---|---|
| Only a bundle directory or ZIP | Read its `README.md` first (see [Bundles](#bundles)) |
| An MCP client (Claude Code, Codex, …) | The MCP server `services/mcp/src/index.ts` (see [MCP server](#mcp-server)) |
| A shell but no MCP | The CLI `services/mcp/src/cli.ts`, same functions, JSON on stdout (see [CLI](#cli)) |

## Ground rules: what the numbers mean

Every number carries a source (dataset) or a method label. Check it before you use the number.

| Tier / label | What it is | How exact |
|---|---|---|
| Element data (`data/elements`) | Configurations and term symbols from NIST ASD; isotopes from NUBASE2020; ionization energies, electron affinities and covalent radii with their sources | Evaluated data. The `configuration_status` says `evaluated`, `theoretical` (some heavy elements) or `predicted` (Z = 109–118, Madelung rule). |
| **Tier A** orbitals | Hydrogen-like functions with an effective nuclear charge Z_eff from Slater's rules (1930) | Exact only for hydrogen. For every other atom the angular shape (s, p, d, f lobes, nodes, signs) is exact in form; the radial size is an approximation. |
| Builder (Lewis / VSEPR / table ledger) | Lewis electron counting with Hund's rule per atom; VSEPR polyhedra; energy ledger from average bond energies (derived from NASA Glenn atomization energies, 0 K) | Models. VSEPR angles are the **ideal** polyhedron angles (H₂O: 109.47°, measured 104.5°). Average bond energies can be off by tens of kJ/mol for a specific bond. |
| **Tier B** (`compute`) | A quantum-chemical calculation by the local compute service (PySCF) with the method and basis named in the result (e.g. B3LYP/def2-SVP) | The accuracy of that method, not experimental accuracy. Minimum vs. saddle point is decided only when frequencies were computed at a stationary point. |

| **Tier C** (`compute` with `b3lyp-x2c/dyall-v2z` or `hf-x2c/dyall-v2z`) | Scalar-relativistic all-electron calculation (spin-free X2C-1e, Dyall v2z basis) for every element up to Z = 118 | Includes the scalar relativistic effects that matter from about the 6th period on (Au, Hg); does NOT include spin-orbit coupling. Results for Z ≥ 104 are predictions and say so in `messages`. |

Never present a Tier A, builder, Tier B or Tier C value as exact or experimental.

## Units and conventions

| Quantity | Unit |
|---|---|
| Orbital distances, cube files, Molden | bohr (a₀ = 0.529177210544 Å, CODATA 2022) |
| ψ / density | bohr^-3/2 / bohr^-3 |
| Molecule coordinates (JSON, XYZ, SDF, molecule GLB) | Å |
| Element GLB | 1 glTF unit = 1 bohr (not metres); molecule GLB: 1 unit = 1 Å. Axes are the physics x, y, z unchanged (viewers show +y up). |
| Orbital and SCF energies | hartree, also given in eV (1 Eh = 27.211386245981 eV) |
| Ionization energies, electron affinities | eV |
| Energy ledgers | kJ/mol; **positive = energy put in, negative = energy released** |
| Frequencies | cm⁻¹; imaginary modes are negative numbers |
| Glyph SVG | user units, centre (0, 0), **y down**; corner 0 at the top, clockwise |

- Real spherical harmonics **without** the Condon–Shortley phase: p_x, d_xz, … are positive on +x. For l = 1, m = 1 is p_x, m = −1 is p_y, m = 0 is p_z.
- Node counts of a hydrogen-like orbital: radial nodes n − l − 1, angular nodes l.
- Atom indices in molecule tools are **1-based**, in the order given.

## Bundles

A bundle is a directory `<id>/` (or a ZIP with that directory inside). Read `README.md` first: it lists every file, the units, the tier and the sources for that bundle.

| File | Element bundle | Molecule bundle |
|---|---|---|
| `README.md` | yes | yes |
| `<id>.json` | element record, summary, glyph layouts, Tier A orbitals with Z_eff and ⟨r⟩ | atoms, bonds, angles, accounting, VSEPR, table ledger, compute result |
| `<id>.glb` | Tier A isosurfaces (+/− phase as separate materials) | ball-and-stick model |
| `*.cube` | Tier A ψ per valence orbital | HOMO and LUMO (when computed) |
| `*.svg` | glyph, valence and slot modes | one slot glyph per atom |
| `formulas.json` | every formula as LaTeX and as a MathJSON tree, with parameters and test vectors | same |
| `<id>.xyz`, `<id>.sdf` | — | coordinates and Kekulé bonds |
| `<id>.molden` | — | all molecular orbitals (when computed) |

The JSON follows `schemas/export.schema.json` (`quantumblocks/export/1`). In `formulas.json`, `expr` uses a small MathJSON subset (numbers, symbols, `Add`, `Multiply`, `Power`, `Sum`/`Product` with `Limits`, `Which`, …; the symbols `i` and `e` are never used). Evaluate `expr` with a test vector's `inputs` and compare with `expected` (relative tolerance 1e-10) to check your own evaluation before you rely on it.

## MCP server

The server talks MCP over **stdio** only; nothing listens on the network. It needs Node ≥ 22.18 (TypeScript is run directly by Node's type stripping) and `npm install` in the repository.

```
node services/mcp/src/index.ts
```

### Tools

All tools are read-only except `export`. Every result has `structuredContent` (the JSON) and the same JSON as text. Failures are results with `isError: true` and `structuredContent.error = {code, message, details?}` (the text block then reads `Error (<code>): <message>`); the server keeps running. This includes arguments that do not match the input schema, which give the code `invalid-input`. Other codes include `unknown-element`, `unknown-molecule`, `duplicate-id`, `no-zeff`, `too-large`, `service-offline`, `compute-timeout`, `job-not-found`, `job-mismatch`, `not-computable` and `cancelled`.

| Tool | Input | Returns |
|---|---|---|
| `list_elements` | optional `block`, `period`, `group`, `category`, `status`, `query` | Z, symbol, names, block, category, configuration and status |
| `get_element` | `symbol`, `detail` (`full` default, or `summary`) | the element JSON as in the bundle |
| `get_orbital` | `symbol`, `n`, `l`, `m`, `format` (`json` default, `cube`, `glb`), `grid_size` | Tier A orbital: Z_eff, ⟨r⟩, nodes, ψ on the axes, isosurface level, mesh summary, formulas; or cube text; or GLB as base64 |
| `get_glyph` | `symbol`, `mode` (`valence` default, or `slots`) | SVG text and the glyph definition |
| `build_molecule` | `template` **or** `atoms` (`symbol`, `charge`) and `bonds` (`atoms: [i, j]` 1-based, `order` 1–3, `dative`), optional `propose_bonds`, `charge` (check only), `multiplicity`, `id`, `title` | `molecule_id`, accounting per atom, VSEPR shapes, model geometry (Å), table ledger, issues, caveats |
| `compute` | `molecule_id` (or inline `molecule`), `method` (default `b3lyp/def2-svp`), `tasks` (`optimize` default true, `frequencies` default false), `timeout_s` (wait, default 300), `time_limit_s` (job limit, default 600), `job_id` (resume), `saddle` (barrier search: `{"start": "guess"}` or `{"start": "mode", "mode": 0}`) | status, energy, computed geometry with bond lengths and angles, HOMO/LUMO, gap, frequencies, computed ledger, stability; with `saddle` also `barrier` |
| `export` | `target` (element symbol or molecule id) or `molecule_id`/`molecule`, `formats`, `output_dir`, `packaging` (`directory` or `zip`), `geometry` (`builder`/`computed`), `orbitals`, `job_id` | absolute paths of the written files |

Templates: H2, H2O, CO2, CH4, NH3, O2, N2, C6H6, C2H4, C2H2, CH2O, HCN, CO, HCl, BF3, H3NBF3, SF6, XeF4, NH4+, OH-, CH3, NO, NaCl.

**Molecules live in memory** for the lifetime of the server process. The `molecule_id` is the formula (made unique with `-2`, `-3`, …) unless you pass `id`. An `id` becomes a file name, so it uses only letters, digits and `. _ + -`, starts with a letter or digit, has at most 64 characters, does not end in a dot, and is not a Windows device name (`CON`, `PRN`, `AUX`, `NUL`, `COM0`–`COM9`, `LPT0`–`LPT9`, also with an extension such as `nul.x`).

**Compute** needs the compute service (see [services/compute/README.md](../services/compute/README.md)):

```
services/compute/.venv/Scripts/python -m quantumblocks_compute serve      (Windows)
services/compute/.venv/bin/python -m quantumblocks_compute serve          (Linux / WSL)
```

The server reaches it at `QB_COMPUTE_URL` (default `http://127.0.0.1:8765`). If it is not running, `compute` returns the error code `service-offline` with this command; every other tool works without it. A call waits at most `timeout_s`. If the job is still running then, the result says so (`finished: false`) and the job keeps running: call `compute` again with the same `molecule_id` and the `job_id` to keep waiting. Keep `timeout_s` below your MCP client's tool timeout. A cancelled call stops waiting; the job keeps running on the service.

The molecule keeps the result of the most recent job that **finished** (state `done`); `export` uses it. A job that is still running, or that failed, does not replace it: if you start a second calculation that has not finished yet, `export` still uses the earlier finished result and says so in `warnings`, and its `compute` field names the job it used. When two jobs of the same molecule run at the same time, the one that finishes (and is collected by a `compute` call) last wins. `build_molecule` results list both `computed` (the result export uses) and `latest_job`.

### Barrier search and lifetime class (ADR 0010)

`compute` with `saddle` searches a first-order saddle point (transition state) instead of a minimum:

- `{"start": "guess"}`: the molecule is a guess near the transition state (for example planar NH₃, or HCN with H bridging C and N).
- `{"start": "mode", "mode": k}`: the molecule is optimized to a minimum first, then vibrational mode k (0 = lowest) is followed uphill, in both directions if needed.

The result's `barrier` section has the search, the saddle point (`transition_state`, with its imaginary frequency), and the two minima reached downhill from it (`endpoints`, with the bonds found only on each side). For each side that is a converged minimum it gives ΔE‡, ΔE‡ + ZPE and ΔG‡ (298.15 K, RRHO) in kJ/mol and the Eyring half-life class. `verified` is true only when the saddle has exactly one imaginary mode and both sides end in minima (for `mode`, one of them must be the start minimum; then `from_start` and `lifetime` refer to it). The computed geometry of such a result is the saddle point. Read the lifetime as an order of magnitude for this pathway only: ±10 kJ/mol changes it by a factor of about 56 at 298.15 K, there is no tunnelling correction, and a decomposition channel that was not searched can be faster. The formulas are `lifetime.*` in formulas.json.

**Export** writes only inside `output_dir` (default `./quantumblocks-exports` relative to the server's working directory, or `QB_EXPORT_DIR`). It creates a new `<id>/` directory or `<id>.zip`; if the name exists, it uses `<id>-2`, `<id>-3`, … It never overwrites or deletes a file. For a molecule with a finished compute job, the Molden file and the HOMO/LUMO cubes are fetched from the service, within 45 s in total for all of them (each request also has its own limit of 120 s). If the service is gone, does not answer in time, or the 45 s are used up, the remaining files are skipped, the bundle is written without them and `warnings` says so. If the MCP call is cancelled (or the client gives up on it) before the files are written, the call ends with the code `cancelled` and nothing is written.

**Large outputs.** `get_orbital` returns cube text or GLB base64 inline only up to 3 MiB (a cube up to about `grid_size` 56; GLB depends on the orbital); a larger output is refused with the code `too-large`, and its message gives the `export` call that writes the file instead. Any result whose MCP message would exceed 8 MiB is refused the same way, because MCP stdio clients close the connection on messages above 10 MiB, which would lose the session's molecules. Below these limits, `get_element` for heavy elements and `get_orbital` with `cube` or `glb` can still exceed an MCP client's output limit (Claude Code: `MAX_MCP_OUTPUT_TOKENS`, 25,000 tokens by default). Use `detail: "summary"`, a smaller `grid_size`, or `export` to write files.

### Registering the server

**Claude Code.** The repository has a project-scoped `.mcp.json` at its root, which registers the server as `quantumblocks` when Claude Code runs in the repository (Claude Code asks once before it uses a project server). By hand:

```
claude mcp add quantumblocks --env QB_COMPUTE_URL=http://127.0.0.1:8765 -- node services/mcp/src/index.ts
```

**Codex CLI.**

```
codex mcp add quantumblocks --env QB_COMPUTE_URL=http://127.0.0.1:8765 -- node /absolute/path/to/QuantumBlocks/services/mcp/src/index.ts
```

Then raise the tool timeout for compute in `~/.codex/config.toml` (the default is 60 s). Give `QB_EXPORT_DIR` as an absolute path, so that exports land in the repository wherever Codex was started. On Windows, use single-quoted TOML strings for paths:

```toml
[mcp_servers.quantumblocks]
command = "node"
args = ['D:\QuantumBlocks\services\mcp\src\index.ts']
tool_timeout_sec = 600
startup_timeout_sec = 30

[mcp_servers.quantumblocks.env]
QB_COMPUTE_URL = "http://127.0.0.1:8765"
QB_EXPORT_DIR = 'D:\QuantumBlocks\quantumblocks-exports'
```

`codex mcp list` shows the server once it is registered.

**T3 Code** runs the Claude Code and Codex CLIs, so it uses the same registrations: `.mcp.json` for Claude when the thread runs in the repository folder, and `~/.codex/config.toml` for Codex.

For studies that use these tools, see [research/README.md](../research/README.md).

## CLI

The same functions as commands, for agents without MCP. Output is one JSON document on stdout; exit code 0 on success, 1 for a tool error (`{"error": {"code", "message"}}` on stdout), 2 for a usage error (`{"error": {"code": "usage", "message"}}` on stdout, for example an unknown option or an `--args-file` that cannot be read).

```
node services/mcp/src/cli.ts --help
node services/mcp/src/cli.ts <command> --help
```

| Command | Example |
|---|---|
| `list-elements` | `list-elements --block p --period 2` |
| `get-element` | `get-element O --detail summary` |
| `get-orbital` | `get-orbital O 2 1 1 --format cube --grid-size 32` |
| `get-glyph` | `get-glyph O --mode slots` |
| `build-molecule` | `build-molecule --atoms O,H,H --bonds 1-2,1-3` |
| `compute` | `compute --template H2O --frequencies --timeout 600`; barrier search: `compute --template NH3 --saddle mode --saddle-mode 0` |
| `export` | `export O --formats json,svg,formulas --out exports` |

- Atoms: `--atoms O,H,H`; a charge after a colon: `--atoms N:+1,H,H,H,H`.
- Bonds (1-based): `1-2` single, `1=2` double, `1#2` triple, `1>2` dative (atom 1 donates).
- Any tool argument can also be given as JSON, exactly as for the MCP tool: `--args '{"symbol": "O"}'` or `--args-file args.json` (`-` for stdin).
- The CLI keeps nothing between runs. `compute` and `export` take the molecule inline. To export a computed molecule, run `compute`, then `export` with the same molecule and `--job-id <job_id>`; the compute service keeps finished jobs in memory until it is restarted.

## Worked example: water

The numbers below are from a real run on 2026-11-11 (compute service with PySCF 2.15.0, B3LYP/def2-SVP).

1. Build it: `build_molecule {"template": "H2O"}` (CLI: `build-molecule --template H2O`). The accounting gives O two lone pairs and no unpaired electrons (multiplicity 1); VSEPR gives a `bent` shape with an ideal angle of 109.47° (builder model, not the real angle). The table ledger is negative in total: forming the bonds releases energy (table estimate).
2. Compute it: `compute {"molecule_id": "H2O", "tasks": {"optimize": true, "frequencies": true}, "timeout_s": 600}` (CLI: `compute --template H2O --frequencies --timeout 600`). Result (B3LYP/def2-SVP, Tier B):
   - total energy −76.3583 Eh;
   - optimized O–H 0.9667 Å and H–O–H 103.10° (experiment: 104.5°);
   - HOMO −0.2917 Eh = −7.94 eV, LUMO +1.22 eV, gap 9.16 eV;
   - 0 imaginary frequencies at a stationary point, so `stability.minimum` is `"minimum"`;
   - computed ledger: electronic −932.2 kJ/mol, zero-point +55.7, thermal −8.7, total −885.1 kJ/mol (negative = released).
3. Export it: `export {"molecule_id": "H2O"}` (CLI: `export --template H2O --job-id <job_id from step 2>`). The result lists the files under `quantumblocks-exports/H2O/`: README.md, H2O.json, H2O.glb, H2O-HOMO.cube, H2O-LUMO.cube, H2O-atom1…3.svg, formulas.json, H2O.xyz, H2O.sdf, H2O.molden.

For an element: `get_element {"symbol": "O", "detail": "summary"}` gives 2 unpaired electrons, 6 valence electrons (6 glyph corners in valence mode, 8 in slot mode), configuration `[He] 2s2 2p4`. `get_orbital {"symbol": "O", "n": 2, "l": 1, "m": 1}` gives 2p_x with Z_eff = 4.55 (Slater), ⟨r⟩ = 1.0989 bohr, 0 radial and 1 angular node, and ψ > 0 on +x.
