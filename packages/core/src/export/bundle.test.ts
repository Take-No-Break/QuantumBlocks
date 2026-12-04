// Export bundles (SPEC §4.7, ADR 0008) for oxygen and for water: file lists, the JSON schema,
// GLB contents and extras, consistency between the files, and the ZIP of a bundle.
import { describe, expect, it } from "vitest";
import { ATOMIC_WEIGHT_SCALE, elementBundle, moleculeBundle, type Bundle, type BundleFile } from "./bundle.js";
import { parseCube } from "./cube.js";
import { parseGlb } from "./glb.js";
import { readZip, writeZip } from "./zip.js";
import {
  bySymbol,
  checkGlbAccessors,
  checkWellFormedXml,
  EXPORT_SCHEMA_ID,
  exportAjv,
  glyphMetadata,
  moleculeInput,
  records,
  SAMPLE_H2O_RESULT,
  sources,
} from "./test-fixtures.js";

const ajv = exportAjv();
const validateExport = ajv.getSchema(EXPORT_SCHEMA_ID)!;
const validateFormulas = ajv.getSchema(`${EXPORT_SCHEMA_ID}#/$defs/formulasFile`)!;

const file = (bundle: Bundle, name: string): BundleFile => {
  const f = bundle.files.find((x) => x.name === name);
  if (!f) throw new Error(`${name} missing from ${bundle.files.map((x) => x.name).join(", ")}`);
  return f;
};
const text = (bundle: Bundle, name: string) => file(bundle, name).content as string;

/** Meshes and materials that no node reaches (glTF Validator UNUSED_OBJECT); empty when the file is clean. */
function unusedGlbObjects(glb: Uint8Array): string[] {
  const { json: gltf } = parseGlb(glb);
  const nodes = gltf.nodes as { mesh?: number }[];
  const meshes = gltf.meshes as { name: string; primitives: { material?: number }[] }[];
  const materials = gltf.materials as { name: string }[];
  const usedMeshes = new Set(nodes.flatMap((n) => (n.mesh === undefined ? [] : [n.mesh])));
  const usedMaterials = new Set([...usedMeshes].flatMap((m) => meshes[m]!.primitives.flatMap((p) => (p.material === undefined ? [] : [p.material]))));
  return [
    ...meshes.filter((_, i) => !usedMeshes.has(i)).map((m) => `mesh ${m.name}`),
    ...materials.filter((_, i) => !usedMaterials.has(i)).map((m) => `material ${m.name}`),
  ];
}
const json = (bundle: Bundle, name: string) => JSON.parse(text(bundle, name)) as Record<string, any>;

describe("element bundle: O", () => {
  const bundle = elementBundle(bySymbol.get("O")!, { sources, gridSize: 40, cubeSize: 16 });
  const data = json(bundle, "O.json");

  it("has the files of ADR 0008, README first", () => {
    expect(bundle.id).toBe("O");
    expect(bundle.files.map((f) => f.name)).toEqual([
      "README.md",
      "O.json",
      "O.glb",
      "O-2s.cube",
      "O-2px.cube",
      "O-2pz.cube",
      "O-2py.cube",
      "O-valence.svg",
      "O-slots.svg",
      "formulas.json",
    ]);
    expect(file(bundle, "O.glb").content).toBeInstanceOf(Uint8Array);
    expect(file(bundle, "O.glb").mediaType).toBe("model/gltf-binary");
  });

  it("the JSON matches schemas/export.schema.json and lists every file", () => {
    expect(validateExport(data), ajv.errorsText(validateExport.errors)).toBe(true);
    expect(data.files.map((f: { name: string }) => f.name)).toEqual(bundle.files.map((f) => f.name));
  });

  it("the schema rejects unknown fields, a wrong kind and a missing summary", () => {
    expect(validateExport({ ...data, extra: 1 })).toBe(false);
    expect(validateExport({ ...data, kind: "molecule" })).toBe(false);
    const { summary: _summary, ...withoutSummary } = data;
    expect(validateExport(withoutSummary)).toBe(false);
    expect(validateExport({ ...data, orbitals: [{ ...data.orbitals[0], tier: "B" }] })).toBe(false);
  });

  it("answers the element questions of the acceptance set from the data", () => {
    const s = data.summary;
    expect(s.unpaired_electrons).toBe(2);
    expect(s.valence_electrons).toBe(6);
    expect(s.glyph_corners.valence).toBe(6);
    expect(s.configuration).toBe("[He] 2s2 2p4");
    expect(s.term_symbol).toBe("3P2");
    expect(s.most_abundant_isotope).toMatchObject({ A: 16, stable: true });
    expect(s.standard_atomic_weight).toMatchObject({ kind: "interval", lower: 15.99903, upper: 15.99977, source: "ciaaw" });
    expect(s.standard_atomic_weight).toEqual(data.element.standard_atomic_weight);
    expect(s.atomic_weight_scale).toBe(ATOMIC_WEIGHT_SCALE);
    expect(s.most_abundant_isotope.natural_abundance_percent).toBeGreaterThan(99.7);
    const px = data.orbitals.find((o: { label: string }) => o.label === "2p_x");
    expect(px).toMatchObject({ radial_nodes: 0, angular_nodes: 1, zeff: { value: 4.55, method: "slater-1930" } });
    expect(px.psi_on_axes_at_mean_radius["+x"]).toBeGreaterThan(0);
    expect(px.psi_on_axes_at_mean_radius["-x"]).toBeLessThan(0);
    // ⟨r⟩(2p) = (3·4 − 2) / (2 · 4.55) bohr.
    expect(px.mean_radius_bohr).toBeCloseTo(10 / 9.1, 12);
    expect(px.isosurface.grid_size).toBe(40);
  });

  it("the README explains every file, units, tiers and sources", () => {
    const readme = text(bundle, "README.md");
    expect(readme.startsWith("# QuantumBlocks export: Oxygen (O, Z = 8)")).toBe(true);
    for (const f of bundle.files) expect(readme).toContain(`\`${f.name}\``);
    expect(readme).toMatch(/bohr/);
    expect(readme).toMatch(/Tier A/);
    expect(readme).toMatch(/Slater/);
    expect(readme).toMatch(/NUBASE2020/);
    expect(readme).toMatch(/Unpaired electrons: 2|unpaired electrons: 2/i);
  });

  it("the GLB has + and − phase primitives per p orbital, the data JSON in asset.extras and per-node extras", () => {
    const { json: gltf, bin } = parseGlb(file(bundle, "O.glb").content as Uint8Array);
    checkGlbAccessors(gltf, bin);
    const asset = gltf.asset as { version: string; extras: { quantumblocks: unknown } };
    expect(asset.version).toBe("2.0");
    expect(asset.extras.quantumblocks).toEqual(data);
    const nodes = gltf.nodes as { name: string; mesh?: number; extras: Record<string, unknown> }[];
    const meshes = gltf.meshes as { name: string; primitives: { material: number; extras: { phase: string } }[] }[];
    const materials = gltf.materials as { name: string; alphaMode: string; doubleSided: boolean }[];
    expect(materials.filter((m) => m.name.startsWith("phase-")).map((m) => [m.name, m.alphaMode, m.doubleSided])).toEqual([
      ["phase-positive", "BLEND", true],
      ["phase-negative", "BLEND", true],
    ]);
    expect(unusedGlbObjects(file(bundle, "O.glb").content as Uint8Array)).toEqual([]);
    const pz = nodes.find((n) => n.name === "O 2p_z")!;
    expect(pz.extras).toMatchObject({ kind: "orbital", label: "2p_z", n: 2, l: 1, m: 0 });
    expect(meshes[pz.mesh!]!.primitives.map((p) => [p.extras.phase, materials[p.material]!.name])).toEqual([
      ["positive", "phase-positive"],
      ["negative", "phase-negative"],
    ]);
    // 2s has a radial node: both phases are present too.
    expect(nodes.filter((n) => n.extras.kind === "orbital").map((n) => n.name)).toEqual(["O 2s", "O 2p_x", "O 2p_z", "O 2p_y"]);
  });

  it("GLB files have no unused meshes or materials (H: 1s only, no negative lobe)", () => {
    const h = elementBundle(bySymbol.get("H")!, { formats: ["glb"], gridSize: 24 });
    const glb = file(h, "H.glb").content as Uint8Array;
    expect(unusedGlbObjects(glb)).toEqual([]);
    expect((parseGlb(glb).json.materials as { name: string }[]).map((m) => m.name)).toEqual(["nucleus", "phase-positive"]);
  });

  it("cube files hold ψ of their orbital on the stated grid", () => {
    const cube = parseCube(text(bundle, "O-2px.cube"));
    expect(cube.counts).toEqual([16, 16, 16]);
    expect(cube.values).toHaveLength(16 ** 3);
    expect(cube.atoms).toEqual([[8, 8, 0, 0, 0]]);
  });

  it("both glyph SVGs are well formed and carry their definition", () => {
    for (const name of ["O-valence.svg", "O-slots.svg"]) {
      const svg = text(bundle, name);
      expect(checkWellFormedXml(svg)).toBe("svg");
      expect((glyphMetadata(svg) as { corners: unknown[] }).corners).toHaveLength(name.includes("valence") ? 6 : 8);
    }
  });

  it("formulas.json carries O's parameters and isosurface levels and matches its schema", () => {
    const formulas = json(bundle, "formulas.json");
    expect(validateFormulas(formulas), ajv.errorsText(validateFormulas.errors)).toBe(true);
    const iso = formulas.formulas.find((f: { id: string }) => f.id === "orbital.isosurface");
    expect(iso.parameters.levels.map((l: { orbital: string }) => l.orbital)).toEqual(["2s", "2p_x", "2p_z", "2p_y"]);
    const level = data.orbitals.find((o: { label: string }) => o.label === "2p_x").isosurface.psi_level;
    expect(iso.parameters.levels[1].psi_level).toBe(level);
  });

  it("formats and orbitals can be chosen; unknown orbitals are refused", () => {
    const small = elementBundle(bySymbol.get("O")!, { formats: ["json", "svg"], orbitals: ["2p_z"], gridSize: 24 });
    expect(small.files.map((f) => f.name)).toEqual(["README.md", "O.json", "O-valence.svg", "O-slots.svg"]);
    expect(() => elementBundle(bySymbol.get("O")!, { orbitals: ["3d_xy"], formats: ["json"] })).toThrow(/no occupied orbital 3d_xy/);
  });

  it("works for all 118 elements: the JSON validates and the glyph SVGs are well formed (small grid)", () => {
    for (const element of records) {
      const b = elementBundle(element, { formats: ["json", "svg"], gridSize: 10 });
      const d = json(b, `${element.symbol}.json`);
      expect(validateExport(d), `${element.symbol}: ${ajv.errorsText(validateExport.errors)}`).toBe(true);
      expect(checkWellFormedXml(text(b, `${element.symbol}-slots.svg`))).toBe("svg");
    }
  });

  it("zips into <id>/… entries that read back unchanged", () => {
    const zip = writeZip(bundle.files.map((f) => ({ name: `O/${f.name}`, content: f.content })));
    const entries = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(bundle.files.map((f) => `O/${f.name}`));
    const glb = entries.find((e) => e.name === "O/O.glb")!;
    expect(glb.data).toEqual(file(bundle, "O.glb").content);
    expect(new TextDecoder().decode(entries[0]!.data)).toBe(text(bundle, "README.md"));
  });
});

describe("molecule bundle: H2O", () => {
  const builderOnly = moleculeBundle(moleculeInput("H2O"), { sources });
  const computed = moleculeBundle(
    moleculeInput("H2O", {
      compute: SAMPLE_H2O_RESULT,
      cubes: [
        { orbital: "HOMO", content: "sample cube\n" },
        { orbital: "LUMO", content: "sample cube\n" },
      ],
      molden: "[Molden Format]\n",
    }),
    { sources },
  );

  it("has the files of ADR 0008 (builder only: no cube or Molden)", () => {
    expect(builderOnly.files.map((f) => f.name)).toEqual([
      "README.md",
      "H2O.json",
      "H2O.glb",
      "H2O-atom1.svg",
      "H2O-atom2.svg",
      "H2O-atom3.svg",
      "formulas.json",
      "H2O.xyz",
      "H2O.sdf",
    ]);
    expect(computed.files.map((f) => f.name)).toEqual([
      "README.md",
      "H2O.json",
      "H2O.glb",
      "H2O-HOMO.cube",
      "H2O-LUMO.cube",
      "H2O-atom1.svg",
      "H2O-atom2.svg",
      "H2O-atom3.svg",
      "formulas.json",
      "H2O.xyz",
      "H2O.sdf",
      "H2O.molden",
    ]);
  });

  it("the JSON matches the schema, with and without a compute result", () => {
    for (const b of [builderOnly, computed]) {
      const d = json(b, "H2O.json");
      expect(validateExport(d), ajv.errorsText(validateExport.errors)).toBe(true);
      expect(d.files.map((f: { name: string }) => f.name)).toEqual(b.files.map((f) => f.name));
    }
    expect(validateFormulas(json(computed, "formulas.json")), ajv.errorsText(validateFormulas.errors)).toBe(true);
  });

  it("answers the molecule questions of the acceptance set from the data", () => {
    const d = json(computed, "H2O.json");
    const oxygen = d.summary.lone_pairs.find((l: { symbol: string }) => l.symbol === "O");
    expect(oxygen.lone_pairs).toBe(2);
    expect(d.summary.unpaired_electrons).toBe(0);
    const hoh = d.angles.find((a: { centre: string }) => a.centre === "t0");
    expect(hoh.vsepr_shape).toBe("bent");
    expect(hoh.ideal_vsepr_deg[0]).toBeCloseTo(109.47, 2);
    // The sample geometry: angle from the stated coordinates.
    const expected = (2 * Math.atan2(0.7571, 0.1194 + 0.4776) * 180) / Math.PI;
    expect(hoh.computed_deg).toBeCloseTo(expected, 3);
    expect(d.ledger_table.releasing_entries).toEqual(["O–H", "O–H"]);
    expect(d.ledger_table.entries.every((e: { direction: string }) => e.direction === "out")).toBe(true);
    expect(d.compute.summary.homo.energy_eV).toBeCloseTo(-0.2589 * 27.211386245981, 10);
    expect(d.compute.summary.stationary_point).toBe("minimum");
    expect(d.compute.summary.ledger.releasing_entries).toEqual(["electronic"]);
    expect(d.geometry.source).toBe("computed");
  });

  it("XYZ and SDF use the chosen geometry (computed when present) in Å", () => {
    const xyz = text(computed, "H2O.xyz").split("\n");
    expect(xyz[0]).toBe("3");
    expect(xyz[1]).toMatch(/B3LYP\/def2-SVP/);
    expect(xyz[2]!.trim().split(/\s+/).map((v, k) => (k === 0 ? v : Number(v)))).toEqual(["O", 0, 0, 0.1194]);
    const builderXyz = text(builderOnly, "H2O.xyz").split("\n");
    expect(builderXyz[1]).toMatch(/builder VSEPR/);

    const sdf = text(computed, "H2O.sdf").split("\n");
    expect(sdf[3]).toBe("  3  2  0  0  0  0  0  0  0  0999 V2000");
    expect(sdf[4]).toBe("    0.0000    0.0000    0.1194 O   0  0  0  0  0  0  0  0  0  0  0  0");
    expect(sdf[7]).toBe("  1  2  1  0  0  0  0");
    expect(sdf[8]).toBe("  1  3  1  0  0  0  0");
    expect(sdf[9]).toBe("M  END");
    expect(sdf).toContain(">  <FORMULA>");
    expect(sdf).toContain("H2O");
    expect(sdf.at(-2)).toBe("$$$$");
    // The builder geometry can be chosen explicitly.
    const chosen = moleculeBundle(moleculeInput("H2O", { compute: SAMPLE_H2O_RESULT, geometrySource: "builder" }), { formats: ["json"] });
    expect(json(chosen, "H2O.json").geometry.source).toBe("builder");
  });

  it("the GLB holds spheres and bond cylinders with per-node extras and the data JSON in asset.extras", () => {
    const { json: gltf, bin } = parseGlb(file(computed, "H2O.glb").content as Uint8Array);
    checkGlbAccessors(gltf, bin);
    expect((gltf.asset as { extras: { quantumblocks: unknown } }).extras.quantumblocks).toEqual(json(computed, "H2O.json"));
    const nodes = gltf.nodes as { name: string; translation?: number[]; extras: Record<string, unknown> }[];
    const atoms = nodes.filter((n) => n.extras.kind === "atom");
    const bonds = nodes.filter((n) => n.extras.kind === "bond");
    expect(atoms.map((n) => n.name)).toEqual(["O1", "H2", "H3"]);
    expect(atoms[1]!.translation).toEqual([0, 0.7571, -0.4776]);
    expect(bonds).toHaveLength(2);
    expect(nodes.at(-1)!.extras).toMatchObject({ kind: "molecule", length_unit: "angstrom" });
  });

  it("multiple and dative bonds: CO2 gets two cylinders per double bond; H3N–BF3 keeps the dative bond as single in SDF with formal charges", () => {
    const co2 = moleculeBundle(moleculeInput("CO2"), { formats: ["glb", "sdf"] });
    const { json: gltf } = parseGlb(file(co2, "CO2.glb").content as Uint8Array);
    expect((gltf.nodes as { extras: { kind: string } }[]).filter((n) => n.extras.kind === "bond")).toHaveLength(4);
    expect(text(co2, "CO2.sdf").split("\n").slice(7, 9)).toEqual(["  1  2  2  0  0  0  0", "  1  3  2  0  0  0  0"]);

    const adduct = moleculeBundle(moleculeInput("H3NBF3"), { formats: ["json", "sdf"] });
    const sdf = text(adduct, "H3NBF3.sdf").split("\n");
    expect(sdf[4 + 8]).toBe("  1  2  1  0  0  0  0");
    expect(sdf).toContain("M  CHG  2   1   1   2  -1");
    const d = json(adduct, "H3NBF3.json");
    expect(validateExport(d), ajv.errorsText(validateExport.errors)).toBe(true);
    expect(d.molecule.bonds[0]).toMatchObject({ dative: true, donor: "t0", acceptor: "t1", order: 1 });
  });

  it("radicals and ions validate and are written with M  RAD / M  CHG", () => {
    const ch3 = moleculeBundle(moleculeInput("CH3"), { formats: ["json", "sdf"] });
    expect(text(ch3, "CH3.sdf")).toContain("M  RAD  1   1   2");
    const oh = moleculeBundle(moleculeInput("OH-"), { formats: ["json", "sdf"] });
    expect(text(oh, "OH-.sdf")).toContain("M  CHG  1   1  -1");
    const nacl = moleculeBundle(moleculeInput("NaCl"), { formats: ["json", "sdf", "glb"] });
    for (const [b, id] of [[ch3, "CH3"], [oh, "OH-"], [nacl, "NaCl"]] as const) {
      expect(validateExport(json(b, `${id}.json`)), `${id}: ${ajv.errorsText(validateExport.errors)}`).toBe(true);
    }
  });

  it("GLB files have no unused meshes or materials: no dative mesh without a dative bond, no bond mesh without bonds", () => {
    const names = (b: Bundle, id: string) => {
      const glb = file(b, `${id}.glb`).content as Uint8Array;
      expect(unusedGlbObjects(glb), id).toEqual([]);
      return (parseGlb(glb).json.meshes as { name: string }[]).map((m) => m.name);
    };
    expect(names(computed, "H2O")).toEqual(["sphere-H", "sphere-O", "bond-cylinder"]);
    expect(names(moleculeBundle(moleculeInput("NaCl"), { formats: ["glb"] }), "NaCl")).toEqual(["sphere-Na", "sphere-Cl"]);
    expect(names(moleculeBundle(moleculeInput("H3NBF3"), { formats: ["glb"] }), "H3NBF3")).toEqual(expect.arrayContaining(["bond-cylinder", "bond-cylinder-dative"]));
  });

  it("states which geometry the cube and Molden files use, also when builder coordinates are exported", () => {
    const builderChosen = moleculeBundle(
      moleculeInput("H2O", { compute: SAMPLE_H2O_RESULT, geometrySource: "builder", cubes: [{ orbital: "HOMO", content: "c\n", description: "HOMO cube; bohr." }], molden: "[Molden Format]\n" }),
      { sources },
    );
    const readme = text(builderChosen, "README.md");
    expect(readme).toMatch(/Coordinates in the XYZ, SDF and GLB files: builder VSEPR/);
    expect(readme).toMatch(/Cube and Molden files: atom positions of the compute job's geometry \(computed, B3LYP\/def2-SVP \(optimized\) \(Tier B\)\), in bohr; they differ from the builder coordinates/);
    const d = json(builderChosen, "H2O.json");
    expect(validateExport(d), ajv.errorsText(validateExport.errors)).toBe(true);
    expect(d.conventions.cube_molden_geometry).toMatch(/differ from the builder coordinates/);
    for (const name of ["H2O-HOMO.cube", "H2O.molden"]) {
      const note = d.files.find((f: { name: string }) => f.name === name);
      expect(note.description, name).toMatch(/Atom positions: the compute job's geometry \(computed, B3LYP\/def2-SVP \(optimized\)[^)]*\)\), bohr; not the builder coordinates/);
    }
    expect(d.files.find((f: { name: string }) => f.name === "H2O-HOMO.cube").description.startsWith("HOMO cube; bohr. ")).toBe(true);
    // With the computed geometry the files agree, and the README says so.
    expect(text(computed, "README.md")).toMatch(/Cube and Molden files: atom positions of the compute job's geometry .*, the same structure as the XYZ, SDF and GLB files/);
    // Without cube or Molden files there is nothing to say.
    expect(text(builderOnly, "README.md")).not.toMatch(/Cube and Molden files: atom positions/);
    expect(json(builderOnly, "H2O.json").conventions.cube_molden_geometry).toBeUndefined();
  });

  it("lists the Tier B method citations of the compute result in the README Sources and the JSON citations", () => {
    const citations = [
      { key: "pyscf", text: "Q. Sun et al., Recent developments in the PySCF program package, J. Chem. Phys. 153, 024109 (2020).", verification: "not yet checked against the publication" },
      { key: "becke-1993", text: "A. D. Becke, J. Chem. Phys. 98, 5648 (1993).", verification: "not yet checked against the publication" },
    ];
    const withCitations = moleculeBundle(moleculeInput("H2O", { compute: { ...SAMPLE_H2O_RESULT, method: { ...SAMPLE_H2O_RESULT.method!, citations } } }), { sources });
    const readme = text(withCitations, "README.md");
    const sourcesSection = readme.slice(readme.indexOf("## Sources"));
    expect(sourcesSection).toMatch(/`pyscf`: Q\. Sun et al\., .*\(not yet checked against the publication\)/);
    expect(sourcesSection).toMatch(/`becke-1993`: A\. D\. Becke/);
    expect(sourcesSection).toMatch(/`nist-asd`/);
    const d = json(withCitations, "H2O.json");
    expect(validateExport(d), ajv.errorsText(validateExport.errors)).toBe(true);
    expect(d.citations.filter((c: { id: string }) => ["pyscf", "becke-1993"].includes(c.id))).toHaveLength(2);
    // No compute result: no method citations.
    expect(json(builderOnly, "H2O.json").citations.some((c: { id: string }) => c.id === "pyscf")).toBe(false);
  });

  it("refuses a computed geometry that does not match the atoms, and bad ids", () => {
    const wrong = { ...SAMPLE_H2O_RESULT, geometry: { atoms: [{ symbol: "H", position: [0, 0, 0] }] } };
    expect(() => moleculeBundle(moleculeInput("H2O", { compute: wrong }))).toThrow(/does not match/);
    expect(() => moleculeBundle({ ...moleculeInput("H2O"), id: "../x" })).toThrow(/Bundle id/);
  });

  it("the README states the key facts, tiers and every file", () => {
    const readme = text(computed, "README.md");
    for (const f of computed.files) expect(readme).toContain(`\`${f.name}\``);
    expect(readme).toMatch(/O1: 2/);
    expect(readme).toMatch(/HOMO -7\.045 eV/);
    expect(readme).toMatch(/Stationary point: minimum/);
    expect(readme).toMatch(/estimate/);
    expect(text(builderOnly, "README.md")).toMatch(/No compute result is included/);
  });
});
