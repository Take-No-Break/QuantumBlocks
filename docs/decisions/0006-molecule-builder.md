# 0006 — Molecule builder: Lewis accounting, VSEPR geometry, table-based energy ledger

Date: 2026-11-07 · Status: accepted

## Context

Phase 3 (SPEC §10) adds the browser-only molecule builder. It covers blocks, bonds, electron accounting, lone pairs, radicals and slots, VSEPR geometry, and a table-based energy estimate labelled approximate. Quantum-chemical results (molecular orbitals, optimized geometries, computed energies) come in Phase 4. Until then, every number in the builder is a model estimate and is labelled as one.

## Decisions

### Electron accounting (Lewis model) — `packages/core/src/molecule.ts`

**Input.**
- The user places charges on atoms. The molecule's charge is their sum.
- Each atom then owns V − q valence electrons. V is the "valence-by-block" count of ADR 0004.

**Bonds.**
- A bond of order k takes k electrons from each atom.
- A dative bond takes 2 electrons from the donor and none from the acceptor.
- Nonbonding electrons N = V − q − contributed.
- Formal charge = V − N − shared pairs.

**Lone pairs, unpaired electrons and slots.**
- The nonbonding orbitals are the valence orbitals not used by bonds. A bond of order k uses k orbitals.
- N electrons fill these orbitals in two steps: one pair goes first into the s-like orbital, then the rest follow Hund's rule.
- This reproduces the ground-state spins of the free main-group atoms and of CH, NH, OH and CH₃.
- Known exception: CH₂ comes out as a singlet, but it is a triplet in reality.
- A free, uncharged atom takes its spin from the ground-state data instead.

**d- and f-block atoms** (with bonds or a charge; free neutral atoms use the ground-state data).
- Bonds are assumed to use the s and p orbitals first. The free d orbitals are 5 − max(0, orbitals used − 4); in the f block, the free f orbitals are 7 − max(0, orbitals used − 9).
- Nonbonding electrons fill the free f orbitals (f block), then the free d orbitals, by Hund's rule. The rest go to the s and p orbitals by the main-group rule. A d¹⁰ centre (Zn²⁺, Cu⁺, ZnCl₂) therefore has no unpaired electrons, and Fe³⁺ has five.
- This is a high-spin estimate with no ligand-field splitting, so low-spin complexes come out wrong. The spin is flagged as an estimate in the UI.
- The f block has no electron-count target ("not assessed").

**Charge above the valence count** (for example Na²⁺).
- Core electrons would have to be removed, which the valence model cannot describe.
- The atom is reported with the issue "charge-exceeds-valence", and its spin is not assessed. It is not reported as over-bonded.
- The default multiplicity is then the lowest one that matches the parity of the total electron count.

**Shell status.**
- Complete, deficient, expanded (period ≥ 3), exceeded (periods 1–2), or empty.
- The builder never refuses a structure. Problems are reported as issues:
  - over-bonding;
  - a charge above the valence count;
  - a multiplicity with the wrong parity (checked against the total electron count Σ(Z − q));
  - a multiplicity that needs electron promotion;
  - duplicate or self bonds;
  - disconnected fragments.

**Multiplicity.**
- By default it is the Lewis/Hund estimate, with all unpaired spins parallel.
- The user can set it. Lewis O=O is a singlet, and the app says so: the triplet ground state cannot be drawn as a closed-shell Lewis structure. O₂ written with a single bond gives two radicals and a triplet.

### Geometry (VSEPR) — `packages/core/src/vsepr.ts`

**Domains.**
- One domain per neighbour (a multiple bond counts once), one per lone pair, and one for any unpaired electrons.
- For d- and f-block atoms only neighbours count.

**Placement.**
- Domains sit on the ideal polyhedron.
- Lone pairs take the equatorial slots of a trigonal bipyramid, and trans slots of an octahedron.
- Shapes are named from (steric number, lone pairs).
- Angles are the ideal angles. Lone-pair compression is not modelled (H₂O: 109.47° ideal, 104.5° measured), and this is stated in the UI.

**Coordinates.**
- A breadth-first placement aligns each atom's polyhedron to its parent bond.
- L-BFGS then relaxes the structure. The terms are:
  - bond lengths;
  - 1–3 distances from the ideal angles between all domains;
  - repulsion between non-bonded atoms;
  - a planarity (volume) term for three-domain atoms and across bonds between two three-domain atoms. This keeps C=C, C=O and aromatic rings flat.
- Ring bonds are found first (the smallest ring through each bond). Fused-ring bonds are placed first, then ring bonds, then chain bonds.
- Twists:
  - A ring bond between two three-domain atoms starts cis.
  - Other ring bonds start with the alternating twist of a crown or chair, computed for tetrahedral angles.
  - Rings that share a bond start trans-fused.
  - Chain bonds start trans.
- Several starts are relaxed: different root atoms, mirror choices, and small deterministic perturbations. The lowest energy without close contacts wins.
- Disconnected fragments are relaxed separately, then placed side by side using their bounding boxes.
- The relaxation stops at a tolerance suited to drawing, and work is capped. A 60-atom ring builds in under a millisecond, and naphthalene in about 5 ms.
- The geometry is computed in a Web Worker, so the page never blocks (SPEC §9).
- Each result carries a quality report: close contacts (non-bonded atoms closer than 0.6 × the mean bond length), the largest deviation from the ideal angles, and whether the relaxation converged. The UI warns about close contacts, and about angle deviations above 10° (ring strain).
- Lone pairs and radicals are dummy points in the same relaxation, so their drawn directions are consistent.

**Bond lengths.**
- The sum of Pyykkö covalent radii for the bond order.
- If a double or triple radius is missing, the single radius is used.
- If an element has no radius at all, 1.2 Å is used.

### Energy ledger — `packages/core/src/ledger.ts`

**Process and units.** Free neutral ground-state atoms (gas, 0 K) → the molecule as built. Energies are in kJ/mol at 0 K.

**Entries.**
- Ionization: NIST ionization energies, for the atom that carries a fragment's positive charge.
- Electron attachment: electron affinities derived from NASA Glenn thermochemistry, for one electron per atom.
- Bond formation: average bond energies derived from atomization energies of reference molecules (NASA Glenn, `data/thermochemistry.json`).

**Formal charges.** Charges that cancel within one fragment (for example C⁻≡O⁺) are bookkeeping, not ionization, so they get no entry.

**Not estimated.**
- Promotion and hybridization are included in the average bond energies.
- Strain, repulsion and spin coupling are not estimated, and the ledger says so.

**Completeness.**
- An entry without a table value is shown, and the total is marked incomplete.
- The ledger closes by construction, and the closure check is still shown (SPEC §4.5).

### Sources (research and license review, 2026-11-07)

A research workflow read the terms at the original sources, and independent reviewers re-checked them.

**Accepted.**
- NASA CEA `thermo.inp`: Apache-2.0, with LICENSE and NOTICE kept next to the pinned copy.
  - Records with the TRC or Barin reference codes (`n`, `bar`) are excluded.
  - Four records with other codes still cite TRC for their enthalpy of formation in their comments: C₂H₄, C₂H₂, CH₃OH and CF₄. They are used, with their comments kept; the owner decided on 2026-11-10 to keep them (THIRD_PARTY.md §5, ADR 0004).
  - Derived bond energies are 0 K averages, so some are 5–10 % below the 298 K mean bond enthalpies found in textbooks (C–O about 36 kJ/mol lower). The UI says so.
- Pyykkö covalent radii, taken from the mendeleev database: MIT. Only the three radius columns are read.

**Not used.**
- BODR Pauling electronegativities. They are CC0, but they mix sources, including WebElements, whose terms forbid database reuse. Electronegativity stays a known gap.
- BODR electron affinities. They are CC0, but the whole table is copied from a copyrighted compilation. The NASA-derived values cover the elements the builder needs.

### Bond proposal and templates — `packages/core/src/builder-tools.ts`

**Bond proposal.**
- It is based on the usual valence of each atom (min(e, 8 − e)).
- Atoms with a valence of 2 or more form a skeleton tree. The number of multiple bonds follows from the free valence and the number of monovalent atoms. Raises go first to the bonds with the smallest valence sum (C=O before C=N before C=C), and an exact leaf-peeling check makes sure all of them fit.
- If a skeleton cannot take them, the next skeleton is tried, up to a fixed limit. Hydrogens and halogens then fill the free valence.
- It gives the usual Lewis structure for common molecules such as ethanol, acetic acid, acetaldehyde, acetone, acetonitrile, urea and glycine, whatever the atom order.
- It never closes rings, so benzene starts from a template. Structures that need expanded shells or formal charges (SO₂, HNO₃) are not proposed correctly.

**Templates.** 23 molecules, including radicals (CH₃•, NO•), ions (NH₄⁺, OH⁻, Na⁺/Cl⁻), a dative adduct (H₃N→BF₃), and expanded-shell cases (SF₆, XeF₄).

## Verification (SPEC §10, Phase 3)

| Criterion | Test |
|---|---|
| CO₂ linear (180°), H₂O bent, CH₄ tetrahedral | `molecule.test.ts`: shape names, ideal angles, and measured angles after relaxation. Also checked: NH₃, BF₃, PCl₅, SF₄, ClF₃, SF₆, BrF₅, XeF₄, XeF₂, SO₂, C₂H₂, I₃⁻, and benzene (flat hexagon, 120°). |
| Electron accounting incl. radicals and ions | CH₃•, OH•, NO, NH, CH, free O, C and Fe atoms, OH⁻, NH₄⁺, H₃O⁺, Na⁺, Cl⁻, CO (formal charges), H₃N→BF₃ (dative), BF₃ (deficient), SF₆ (expanded), over-bonded H, multiplicity checks, disconnected ions. |
| Templates | Every template builds, accounts with no issues and relaxes. Every atom's shell status matches the documented exceptions. |
| Rings and fused rings | `vsepr.test.ts`: biphenyl, stilbene, naphthalene, anthracene, cyclohexane (chair), cyclo-C₈ to C₁₀, trans-decalin and adamantane, each in four atom orders. Checks: no close contacts, aromatic angles within 3° of 120°, saturated angles within 3° of 109.47°. Also: disconnected fragments kept apart, and AX₂E₄ at 180°. |
| Bond proposal | 21 common molecules from plain atom lists, each with no unpaired electrons. The result does not depend on atom order. |
| Ledger | Closure, ion-pair entries, no entry for cancelling formal charges, charge placement. Values are checked against the derived tables. |

## Known limits

- **Lewis model.** Delocalized bonding (benzene, O₃, NO₂) is shown as one Kekulé or resonance form. Triplet O₂ cannot be shown as a double bond.
- **VSEPR.** Lone-pair compression is not modelled; CH₃• comes out pyramidal; transition-metal geometries depend only on the number of neighbours.
- **Conformations.** The starts are model conformations, not a conformer search, and there are no torsion terms. Conjugated systems are held planar, so [5]helicene and hexaphenylbenzene are drawn flat. Their crowded H…H pairs (about 1.2–1.4 Å) are below the close-contact limit of 0.6 × the mean bond length, so they show up only as a large angle deviation (16–28°), not as a close contact. Strained cages (cubane, norbornane) show large angle deviations, and fused 5–6 saturated rings are about 6° off ideal.
- **d and f block spin.** High-spin only (no ligand field).
- **Ledger.** Average bond energies are only rough, and many element pairs have no value. There is no strain energy, and no second electron affinity.
- **Not yet available:** molecular orbitals and the MO energy diagram (SPEC §4.4), which need Phase 4.
