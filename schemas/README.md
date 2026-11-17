# JSON Schemas

JSON Schema 2020-12 definitions of the generated data. The tests validate every file in `data/` against these schemas (`packages/core/src/element-data.test.ts`). The TypeScript types (including `ThermochemistryData`) are in `packages/core/src/element.ts`.

| Schema | Data |
|---|---|
| `element.schema.json` | `data/elements/NNN-Sym.json` |
| `element-index.schema.json` | `data/elements.json` |
| `thermochemistry.schema.json` | `data/thermochemistry.json` |
| `export.schema.json` | `<id>.json` of an export bundle (SPEC §4.7, ADR 0008), element or molecule (`kind`). `$defs/formulasFile` defines `formulas.json` (SPEC §6.4) and `$defs/glyphDefinition` the JSON in the glyph SVG `<metadata>`. Validated by `packages/core/src/export/*.test.ts`. |

The molecule part of `export.schema.json` holds the builder's molecule (atoms, bonds, accounting, geometry, table ledger) and, when present, the compute-service result (ADR 0007), which is copied unchanged and checked only for its always-present fields.
