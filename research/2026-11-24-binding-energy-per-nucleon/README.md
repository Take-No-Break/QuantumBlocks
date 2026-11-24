# Nuclear binding energy per nucleon across the periodic table

- **Date:** 2026-11-24
- **Question asked by:** owner. It follows on from [2026-11-24-atomic-weight-scale](../2026-11-24-atomic-weight-scale/README.md): show how tightly each element's nucleus is bound, on the periodic table.
- **Worked by:** Claude (data pipeline, analysis script, app feature)
- **Cross-checked by:** GPT (Codex CLI 0.167.0 through the `quantumblocks` MCP server, without access to `research/` or `data/`)
- **Status:** cross-checked

## Question

How much energy holds each nucleus together, per nucleon? Which nuclei are bound most tightly, and how should one value per element be chosen so the periodic table can show it?

## Method

**1. Data.**
- AME2020 tabulates the binding energy per nucleon B/A for every nuclide in `mass_1.mas20.txt`. The data pipeline now copies that column into every nuclide record as `binding_energy_per_nucleon_keV` (value, uncertainty, `measured` or `systematics`).
- While doing this, a parser bug was found and fixed. 1008 estimated AME entries (lines marked `#`, written shorter than measured ones) had been skipped, so their atomic masses were missing from `data/`. All 3558 AME records are now read, and the estimates keep the status `systematics`.

**2. One nuclide per element** (method `representative-nuclide` in `data/manifest.json`, a rule of this project, not a literature convention):
- the most abundant natural isotope;
- for elements without one, the longest-lived nuclide among those whose half-life was measured (NUBASE2020).

**3. Analysis.** [compute.py](compute.py) reads `data/elements/*.json` and `data/elements.json`, the same JSON the MCP server serves. It writes [results.json](results.json) and [nuclides.csv](nuclides.csv) (all 3557 nuclides with a B/A).

**4. Convention check.** B/A was recomputed as B = Z M(¹H) + N M(n) − M(A, Z):
- from AME atomic masses (u), with AME2020's neutron mass and conversion factor 1 u = 931 494.10242 keV (CODATA 2018, the value AME2020 uses);
- from the NUBASE2020 mass excesses stored in `data/`.

## Results

| Quantity | Value | Origin |
|---|---|---|
| Nuclides with a B/A | 3557, of which 2549 measured and 1008 AME estimates | `ame2020` |
| Recomputed from AME atomic masses, largest difference | 0.000 15 keV per nucleon (2548 nuclides) | derived |
| Recomputed from NUBASE2020 mass excesses | median 0.001 keV, largest 0.80 keV (⁴Li); 288 nuclides above 0.01 keV | derived |
| Most tightly bound nuclides (measured) | ⁶²Ni 8.794 556, ⁵⁸Fe 8.792 253, ⁵⁶Fe 8.790 356 MeV | `ame2020` |
| Elements, top (representative nuclide) | Fe (⁵⁶Fe) 8.7904, Cr (⁵²Cr) 8.7760, Co (⁵⁹Co) 8.7680, Mn (⁵⁵Mn) 8.7650, Cu (⁶³Cu) 8.7521 MeV | `ame2020`, `representative-nuclide` |
| Nickel | ⁵⁸Ni (68.08 % abundance) 8.7321 MeV, below ⁶²Ni (3.63 %) | `ame2020`, `nubase2020` |
| Light nuclei | ³He 2.573, ⁴He 7.074, ⁶Li 5.332, ⁷Li 5.606 MeV | `ame2020` |
| Stable "alpha-like" nuclei | ⁴He 7.074, ¹²C 7.680, ¹⁶O 7.976, ²⁰Ne 8.032, ²⁴Mg 8.261 MeV | `ame2020` |
| Heavy | ²⁰⁸Pb 7.867, ²⁰⁹Bi 7.848, ²³⁸U 7.570 MeV | `ame2020` |
| Superheavy (Z = 103–118) | AME2020 estimates only, e.g. ²⁹⁵Og 7.076 ± 0.002 MeV | `ame2020` (systematics) |

## Cross-check

GPT used only the MCP tools and repeated:
- the ranking of the six iron-group elements;
- the three highest measured nuclides of Cr, Fe and Ni;
- B/A of ⁵⁶Fe and ⁶²Ni from atomic masses;
- the Og choice;
- the light nuclides.

Every value agrees. Its recomputation used CODATA 2018 m(n) and u c², which GPT also identified as the edition AME2020 uses. It differs from the stored B/A by 0.000 03 keV for ⁵⁶Fe and 0.000 07 keV for ⁶²Ni, far below the stored uncertainties (0.0048 and 0.0069 keV). This confirms that AME's B/A is the atomic-mass convention (electron binding not removed), as the app states.

## Conclusion

**Computed or looked up:**
- The most tightly bound nucleus is ⁶²Ni, then ⁵⁸Fe and ⁵⁶Fe, all within 0.05 % of each other.
- Per element, the order is Fe, Cr, Co, Mn, Cu, not Ni. Natural nickel is mostly ⁵⁸Ni, which is bound less tightly than ⁶²Ni. So the per-element map depends on the chosen nuclide, and the app always names it.
- B/A rises steeply through the light nuclei and has local peaks at ⁴He, ¹²C, ¹⁶O, … The values fall slowly beyond the iron group, to 7.57 MeV for ²³⁸U and about 7.1 MeV (estimates) for the superheavy elements.
- `data/` holds two evaluations of nuclear masses: NUBASE2020 mass excesses (`mass_excess_keV`) and AME2020 atomic masses (`atomic_mass_u`). They agree to rounding for most nuclides but differ for some light, unbound ones (up to 0.8 keV per nucleon for ⁴Li). B/A is AME's, consistent with `atomic_mass_u`.

**Interpretation** (textbook nuclear physics, not computed here):
- The strong force acts only between neighbours and saturates. Coulomb repulsion between protons acts across the whole nucleus and grows with Z. B/A is therefore highest for medium nuclei.
- Light nuclei release energy when they fuse toward the peak (as in stars). Heavy nuclei release energy when they split toward it (fission).
- The peaks at ⁴He, ¹²C, ¹⁶O reflect the extra stability of filled nuclear shells and pairing.

## In the app

- **Periodic table, colour mode "nuclear binding energy per nucleon"**: six bins from below 6 MeV to 8.7 MeV and above. `*` marks AME estimates. The hover line names the nuclide, why it was chosen, and the source.
- **Isotope table**: a B/A column, with `#` for estimates, as in the AME table.

## Open questions

- A chart of B/A against A (all 3557 nuclides, measured and estimated told apart) would show the curve directly. It could be a view in the app.
- NUBASE2020 and AME2020 mass excesses: should `data/` say which one each derived value uses? B/A uses AME. The UI does not show mass excesses today.
