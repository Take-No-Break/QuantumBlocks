# Generated data

Output of `tools/data-pipeline/` (`python -m quantumblocks_data build`). **Do not edit by hand.** CI runs `check` and fails if these files differ from what the pinned sources produce.

| File | Schema | Content |
|---|---|---|
| `elements.json` | `schemas/element-index.schema.json` | Compact list of all 118 elements, for the periodic table, with the representative nuclide and its binding energy per nucleon (method `representative-nuclide`) |
| `elements/NNN-Sym.json` | `schemas/element.schema.json` | Full record per element: configuration, term, electrons (n, l, ml, ms), orbitals with Z_eff, ionization energies, electron affinity (where derived), Pyykkö covalent radii, nuclides (NUBASE2020 properties; AME2020 atomic masses and binding energy per nucleon, measured and estimated) |
| `thermochemistry.json` | `schemas/thermochemistry.schema.json` | Energies at 0 K from NASA Glenn data: atomization energies of reference molecules, average bond energies, electron affinities, and the source values they come from |
| `manifest.json` | — | Citations, source hashes, status values, conventions, known gaps, statistics |

Every value names its source dataset or method. The values remain under the terms of their source datasets ([docs/THIRD_PARTY.md](../docs/THIRD_PARTY.md) §5), not under the project's MIT license.
