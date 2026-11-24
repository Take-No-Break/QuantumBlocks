# Why a "hydrogen = 1" scale differs from the carbon-12 scale by about 0.8 %

- **Date:** 2026-11-24
- **Question asked by:** owner
- **Worked by:** Claude (Claude Code, QuantumBlocks CLI / MCP data)
- **Cross-checked by:** GPT (Codex CLI 0.167.0 with the `quantumblocks` MCP server, without access to this folder)
- **Status:** cross-checked

## Question

QuantumBlocks shows standard atomic weights on the carbon-12 scale, so hydrogen is 1.008, not 1. Rescaling to hydrogen = 1 makes every value about 0.8 % smaller. Why is it always about 0.8 %, and what is that 0.8 % physically?

## Method

- **Element data** comes from `node services/mcp/src/cli.ts get-element <H|C|Fe>`. It is the same JSON as the MCP tool `get_element` with `detail: "full"`.
- **Fields used:**
  - `isotopes.nuclides[].atomic_mass_u` for ¹H, ¹²C and ⁵⁶Fe;
  - `standard_atomic_weight` of H.
- **Outside constants** (2022 CODATA, NIST pages checked 2026-11-24):
  - neutron mass m(n) = 1.008 664 916 06(40) u (https://physics.nist.gov/cgi-bin/cuu/Value?mnu);
  - u c² = 931.494 103 72(29) MeV (https://physics.nist.gov/cgi-bin/cuu/Value?muc2mev).
- **Script:** [compute.py](compute.py), run from the repository root. Its output is [results.json](results.json).

## Results

| Quantity | Value | Origin |
|---|---|---|
| m(¹H) | 1.007 825 031 898 u | QuantumBlocks data, `ame2020` |
| m(¹²C) | 12 u (exact by definition) | QuantumBlocks data, `ame2020` |
| m(⁵⁶Fe) | 55.934 935 537 u | QuantumBlocks data, `ame2020` |
| A_r(H), standard atomic weight | [1.007 84, 1.008 11], abridged 1.0080 ± 0.0002 | QuantumBlocks data, `ciaaw` |
| m(n) | 1.008 664 916 06 u | 2022 CODATA (NIST) |

## Derived numbers

| Quantity | Formula | Claude | GPT |
|---|---|---|---|
| Shrink factor, natural H = 1 | 100 (1 − 1/1.008) | 0.793 651 % | 0.793651 % |
| Shrink factor, ¹H = 1 | 100 (1 − 1/m(¹H)) | 0.776 428 % | 0.776428 % |
| ¹²C on the ¹H = 1 scale | m(¹²C)/m(¹H) | 11.906 83 | 11.9068 |
| ⁵⁶Fe on the ¹H = 1 scale | m(⁵⁶Fe)/m(¹H) | 55.500 64 | 55.5006 |
| 12 hydrogen-1 atoms | 12 m(¹H) | 12.093 90 u | 12.0939 u |
| Parts of ¹²C | 6 m(¹H) + 6 m(n) | 12.098 94 u | 12.0989 u |
| Mass defect of ¹²C | parts − m(¹²C) | 0.098 939 7 u | 0.0989397 u |
| Defect as share of the parts | defect / parts | 0.817 755 % | 0.817755 % |
| Binding energy of ¹²C | defect × u c² | 92.1617 MeV | 92.1617 MeV |
| Binding energy per nucleon | / 12 | 7.680 14 MeV | 7.68014 MeV |
| Nuclear binding energy (electron binding removed) | − [B_e(C) − 6 B_e(H)] | 92.1608 MeV | not checked |

## Cross-check

GPT (Codex) received the task without these numbers and without access to `research/`. It fetched the masses itself through the `quantumblocks` MCP server and used its own citation of the neutron mass (2022 CODATA). All ten derived values agree to the six significant figures reported.

GPT added a caveat, which is correct. The formula uses neutral-atom masses: the electron rest masses cancel, but the electrons' binding energies do not, so 92.1617 MeV is the atomic-mass approximation of the nuclear binding energy.

Claude then quantified the caveat from the QuantumBlocks ionization energies (`nist-asd`, all stages, in `compute.py`):
- B_e(C) = 1030.11 eV (the sum of carbon's 6 ionization energies) and B_e(H) = 13.598 eV.
- The correction is B_e(C) − 6 B_e(H) = 948.5 eV.
- **The nuclear binding energy of ¹²C is 92.1608 MeV.** This changes the fifth significant figure (92.1617 → 92.1608 MeV), a relative change of 1.0 × 10⁻⁵. The correction has not been cross-checked by GPT.

## Conclusion

- **The same percentage for every element.** A change of scale divides every value by the same number (A_r(H) ≈ 1.008), so every value shrinks by the same share: 0.79 % for natural hydrogen, 0.78 % for pure ¹H. It is a change of unit, not a change of mass or of precision.
- **Why hydrogen is not exactly 1/12 of carbon-12.** Twelve ¹H atoms weigh 0.78 % more than one ¹²C atom.
  - The main reason is the nuclear binding energy of carbon-12. Its parts (6 ¹H atoms + 6 neutrons) weigh 0.82 % more than the bound atom. The missing 0.0989 u is 92.16 MeV, released when the nucleus forms (E = mc²). The electrons' own binding energy accounts for only 0.95 keV of this.
  - Hydrogen-1 has a single proton, so its nucleus has no binding energy to lose.
- **The share varies by element.** The share differs between nuclides because binding energy per nucleon is not constant. ⁵⁶Fe, one of the most tightly bound nuclides, is 55.50 on the ¹H = 1 scale, 0.89 % below its mass number 56.
- **Why the 0.8 % in practice.** The figure is ¹H being heavier than the carbon-12 average per nucleon, plus a small share of heavier natural isotopes (deuterium) in natural hydrogen (0.79 % versus 0.78 %).

## Open questions

- Binding energy per nucleon across all nuclides in `data/` (AME2020 masses): which are the most tightly bound, and could QuantumBlocks show this on the periodic table?
