# 0004 — Element data: sources, status labels and conventions

Date: 2026-11-07 · Status: accepted

## Context

Phase 1 builds the 118-element dataset (SPEC §7, §10). Several choices are conventions rather than facts. Each one is recorded here and in `data/manifest.json`, so that every consumer — UI, export or AI agent — sees the same definitions.

## Decisions

**Pinned sources.**
- Every source file is stored in `tools/data-pipeline/sources/`, with its URL, retrieval date and sha256 in `sources.json`.
- `build` refuses files whose hash does not match.
- `fetch` reports whether the upstream file has changed.
- `check` (run in CI) fails if `data/` differs from what the pinned sources produce, so `data/` can never be edited by hand.

**Ground-state configurations.**
- Z = 1–108: from NIST ASD.
  - Z ≤ 103 is labeled `evaluated`: NIST compiles experiment and theory, and states that its configuration is the largest eigenvector component of a calculation.
  - Z = 104–108 is labeled `theoretical`: no spectroscopic data exist.
- Z = 109–118: NIST has no ground state, so the Madelung rule is used and labeled `predicted`. These configurations agree with common literature predictions, but they are **not** literature values.
- Open point: Lr (Z = 103) is labeled `evaluated` because NIST lists it, but its 7p ground configuration is itself mainly a theoretical result.

**Status labels.**
- `measured`, `semi-empirical` and `theoretical` follow NIST's notation:
  - no brackets: `measured`;
  - `[ ]`: `semi-empirical`, meaning interpolation or extrapolation;
  - `( )`: `theoretical`, meaning ab initio.
- `systematics` follows the `#` marker used by NUBASE and AME.
- `evaluated` is used for NIST ground states.
- `predicted` is used for this pipeline's own rule-based values.

**Spin.**
- (n, l, ml, ms) are assigned by Hund's first rule within each subshell.
- Where NIST's LS term has a lower total spin, unpaired electrons in the open subshells listed last are flipped. Currently only Ce (singlet ¹G₄) needs this.
- `unpaired_electrons` counts singly occupied orbitals. `total_spin_S` follows the NIST term where one is given in LS coupling, otherwise Hund's rule (for example Pb, whose level is given in jj coupling).

**Effective nuclear charge.**
- Slater's rules are used for every element. Textbook values are reproduced in the tests.
- Clementi–Raimondi values (SPEC §6.2) are not yet included: no machine-readable source with verified terms is available, and typing values from memory is not acceptable. This is a known gap.

**Periodic-table layout.**
- 18 columns, with Lu and Lr in group 3.
- The f-block rows are La–Yb and Ac–No, 14 members each. This is the IUPAC provisional recommendation.

**Category.**
- Categories use the IUPAC collective names where they exist (alkali metals, alkaline earth metals, lanthanoids, actinoids, halogens, noble gases).
- Groups 3–12 outside the f series are transition metals.
- Other elements of groups 13–16 are "p-block elements". "Metalloid" is not used because IUPAC does not define it.

**Valence electrons for the glyph (SPEC §4.3).**
- n is the period number:
  - s and p block: ns + np (capacity 8; 2 for H and He).
  - d block: ns + np + (n−1)d (capacity 18).
  - f block: ns + np + (n−1)d + (n−2)f (capacity 32).
- All other electrons are drawn as inner shells grouped by n.
- Examples:
  - O: 6 of 8.
  - Fe: 8 of 18.
  - Pd: 10 of 18 (no 5s electrons).
  - Ce: 4 of 32.
- `outer_shell_electrons` (the count in the highest-n shell) is also given, for other glyph styles.

**Half-lives.**
- Values are kept exactly as tabulated, with their unit.
- A computed `seconds` field uses 1 y = 365.2422 d (the tropical year).
- NUBASE2020 §2.3 is reported to adopt the tropical year, but the exact constant has not yet been read from the paper (the PDF could not be read automatically). Re-check this.

**Atomic masses.**
- Atomic masses come from AME2020 (ground states).
- Isomers carry their excitation energy from NUBASE2020.
- States that NUBASE marks as non-existent are left out.

## Known gaps (also listed in `data/manifest.json`)

- Electron affinities and electronegativities: no source with verified terms yet.
- Clementi–Raimondi Z_eff.
- Japanese names have not yet been checked against the Chemical Society of Japan list.
- No independent (GPT) review yet.
