# JSON Schemas

JSON Schema 2020-12 definitions of the generated data. The tests validate every file in `data/` against these schemas (`packages/core/src/element-data.test.ts`). The TypeScript types (including `ThermochemistryData`) are in `packages/core/src/element.ts`.

| Schema | Data |
|---|---|
| `element.schema.json` | `data/elements/NNN-Sym.json` |
| `element-index.schema.json` | `data/elements.json` |
| `thermochemistry.schema.json` | `data/thermochemistry.json` |

`molecule.json` and `formulas.json` schemas follow in Phases 3–5 (SPEC §6.4, §7).
