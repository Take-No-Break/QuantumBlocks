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

## Phase 3 additions (2026-11-07)

**New sources.**
- NASA Glenn thermodynamic database (`data/thermo.inp` of NASA CEA v3.3.4, Apache-2.0), with its LICENSE and NOTICE pinned next to it.
- Pyykkö covalent radii from the mendeleev database (v1.3.0, MIT). Only the three Pyykkö columns are read. Radii are rounded to 0.1 pm to remove floating-point artefacts.

**Excluded records.** NASA Glenn records whose reference code names the TRC (`n`) or Barin (`bar`) compilations are never used. Records with other codes are used even when their comment cites TRC. This includes C₂H₄, C₂H₂, CH₃OH and CF₄, whose enthalpy of formation comes from TRC. The owner decided on 2026-11-10 to keep them (THIRD_PARTY.md §5).

**0 K energies.**
- DfH(0 K) = DfH(298.15 K) − [H298−H0](species) + Σ nu_el [H298−H0](reference state of el). In element-balanced differences the real-element terms cancel. The electron follows the thermal-electron convention: its reference state is the electron gas, so ions carry nu_E · [H298−H0](e⁻) explicitly. Check: IE(Na) and IE(K) reproduce NIST ASD within 0.2 kJ/mol.
- Electron affinity = DfH(0 K)(X) − DfH(0 K)(X⁻), with 1 eV = 96.485332123310 kJ/mol (e·N_A). It is derived for every element whose gas atom and anion are both in the file (35 elements). N gives a small negative value (unbound anion), kept as tabulated.
- New status `derived`: computed by this pipeline from source values.

**Average bond energies.**
- Derived in a fixed order from a declarative list of reference molecules. Each molecule adds exactly one bond type; the rest of its Lewis structure must already be known. Values are rounded to 0.1 kJ/mol, and later derivations use the rounded values, so every value can be recomputed from `data/thermochemistry.json`.
- These are averages: a specific bond can differ by tens of kJ/mol. Radicals, hypervalent molecules and triplet diatomics (NO, SO2, SF6, O2, S2) and largely ionic molecules are counted with the Lewis structure stated in the bond's `note`.
- No C−N single-bond value: CH3NH2 is not in the NASA file.
