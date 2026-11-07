# 0005 — Element viewer: isosurfaces, glyph conventions, verification

Date: 2026-11-07 · Status: accepted

## Context

Phase 2 (SPEC §10) adds the periodic table dock, Tier A 3D orbitals, the glyph in both modes and the info panel. Several choices were not fixed by the specification. Each one is recorded here.

## Decisions

**Isosurface algorithm: marching tetrahedra, not marching cubes.**
- SPEC §6.1 named marching cubes.
- Marching cubes needs a 256-case lookup table. The table in common use comes from a third-party publication, and its terms were not verified.
- Marching tetrahedra splits each grid cube into six tetrahedra around its main diagonal. It needs no published table and leaves no holes in the surface.
- The cost is about twice as many triangles. SPEC §6.1 is updated to match.

**Isosurface level.**
- The grid is a cube large enough to hold 99.95 % of the radial probability.
- The density threshold c is the value at which the grid points with |ψ|² ≥ c hold the chosen share of the probability on the grid. The share can be 50 %, 90 % (default) or 95 %.
- The two phases are the surfaces ψ = +√c and ψ = −√c.
- A test checks this against the analytic 90 % sphere of hydrogen 1s.

**One mesh per (n, l, m).**
- For a hydrogen-like orbital, ψ(r; Z_eff) = Z_eff^(3/2) · ψ(Z_eff r; 1). The surface for any Z_eff is therefore the Z_eff = 1 surface scaled by 1/Z_eff.
- Meshes are computed once per (n, l, m, share), in a pool of Web Workers, and cached. Only 59 distinct (n, l, m) occur in the 118 ground states.

**Size modes.**
- Physical: lengths in bohr (r / Z_eff).
- Schematic: each orbital is scaled so that ⟨r⟩ becomes n, so outer shells surround inner ones.

**Default orbitals shown.**
- When an element is opened, only its open (partly filled) subshells are shown. For a closed-shell atom, the outermost subshell is shown.
- Without this, a large filled s orbital would hide everything inside it.
- The user can then show the whole valence shell, all orbitals or single orbitals.

**Phase is not shown by color alone (SPEC §9).** Positive lobes are solid orange; negative lobes are blue with mesh lines.

**Glyph corner order.**
- Corners start at the top and go clockwise (SPEC §6.3).
- Order of the places: valence subshells by ascending (n, l); within a subshell, m_l from +l down to −l; within an orbital, spin up, then spin down.
- The two places of one orbital are therefore neighbouring corners. A doubly occupied orbital is drawn as a linked pair of corners.
- Mode 2 uses the same order over the full capacity (s + p, plus (n−1)d, plus (n−2)f), so empty slots appear where the orbital is empty.

**Paired electrons.**
- SPEC §6.3 also describes "two markers on one corner, offset by ±δ". That conflicts with "one corner per electron" in §4.3, which this implementation follows.
- The ±δ form is left for a possible compact variant (one corner per orbital). This is an **open question for the owner**.

**Inner-shell radii.**
- r_i = R · i / n, with n = the period rather than the highest occupied shell.
- Pd ([Kr] 4d¹⁰) has no electron in shell 5, but shell 4 must still be drawn inside the polygon.

## Verification (SPEC §10, Phase 2)

| Criterion | Test |
|---|---|
| Normalization ∫\|ψ\|² dV = 1 ± 1 % | Every (n, l, m) with n ≤ 7, l ≤ 3. Radial Simpson rule × Gauss–Legendre on the sphere: error below 5 × 10⁻⁵. Also checked on the 3D sampling grid. |
| Radial nodes = n − l − 1, angular nodes = l | Every (n, l, m): sign changes of R(r); nodal cones along a meridian (l − \|m\|) plus nodal planes around a circle (\|m\|). |
| Glyph corner counts | All 118 elements: corners = valence electrons (mode 1) and capacity (mode 2). Unpaired electrons in the glyph = data. Spin sum = data. Inner shells + valence = Z. |
| All 118 elements render | Every occupied orbital of every element is meshed in a test (non-empty surface, grid probability 1 ± 2 %). Every glyph is laid out in a test. The UI was checked by hand in the browser for O, Fe, Kr, Ce, U, Db and Og. |
| TS = Python | `packages/core/test-vectors/tier-a-orbitals.json` (ψ and R for all 78 orbitals) is reproduced by both implementations to a relative 10⁻¹⁰. |

## Known limits

- **Performance.** The first time an orbital shape is needed, it takes about 150–450 ms in the development build. After that the shape is cached, so switching elements is fast.
  - SPEC §9 asks for an element switch below 300 ms. That holds only when the shapes are already cached.
  - Not yet measured in the production build.
- **Coarse grid for orbitals with radial nodes.** A grid of 56³ can show the small inner lobes of high-n s orbitals only roughly.
- **No visual regression tests yet.** Playwright (SPEC §11) is not set up.
