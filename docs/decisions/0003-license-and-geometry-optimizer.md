# 0003 — Project license (MIT) and geometry optimizer (pyberny)

Date: 2026-11-07 · Status: accepted

## Context

SPEC §14 left two owner decisions open:

- #2: the license for the project's own code (recommendation: MIT).
- #8: geomeTRIC carries a "BSD 3-clause Non-AI License" clause (THIRD_PARTY.md §4); pyberny (MPL-2.0) was proposed instead.

On 2026-11-07 the owner asked Claude to proceed with the recommended options instead of asking for each decision.

## Decision

1. The project's own source code and documentation are licensed under **MIT** (`LICENSE`). Third-party datasets keep their own terms. This applies to the files in `tools/data-pipeline/sources/` and the values derived from them in `data/` (THIRD_PARTY.md §5). The repository stays private (SPEC §12).
2. Phase 4 uses **pyberny** for geometry optimization. geomeTRIC stays on hold and is not added as a dependency.

## Consequences

- `package.json` files and `services/compute/pyproject.toml` declare `MIT`.
- Before any public release, the data terms must still be reviewed. NIST ASD is "all rights reserved" and the repository stores a copy of the query output.
- pyberny's license (MPL-2.0) is file-level copyleft: it applies only if pyberny's own files are modified. It is used unmodified as an installed dependency.
