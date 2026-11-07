# Generated data

Output of `tools/data-pipeline/` (`python -m quantumblocks_data build`). **Do not edit by hand.** CI runs `check` and fails if these files differ from what the pinned sources produce.

| File | Schema | Content |
|---|---|---|
| `elements.json` | `schemas/element-index.schema.json` | Compact list of all 118 elements, for the periodic table |
| `elements/NNN-Sym.json` | `schemas/element.schema.json` | Full record per element: configuration, term, electrons (n, l, ml, ms), orbitals with Z_eff, ionization energies, nuclides |
| `manifest.json` | — | Citations, source hashes, status values, conventions, known gaps, statistics |

Every value names its source dataset or method. The values remain under the terms of their source datasets ([docs/THIRD_PARTY.md](../docs/THIRD_PARTY.md) §5), not under the project's MIT license.
