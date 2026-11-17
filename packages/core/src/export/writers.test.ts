// File writers of the export (ADR 0008): GLB container layout, Gaussian cube layout, MDL SDF field
// widths, XYZ, SVG well-formedness with parseable glyph metadata, and the stored ZIP writer.
import { describe, expect, it } from "vitest";
import { psi } from "../orbital.js";
import { sampleOrbital } from "../isosurface.js";
import { accountMolecule } from "../molecule.js";
import { formatE13, parseCube, tierAOrbitalCube, writeCube } from "./cube.js";
import { GLB_CHUNK_BIN, GLB_CHUNK_JSON, GLB_MAGIC, linearColor, parseGlb, rotationFromY, unitCylinder, uvSphere, weldVertices, writeGlb } from "./glb.js";
import { writeSdf, writeXyz } from "./molfile.js";
import { atomGlyphSvg, atomPlaces, cdata, elementGlyphSvg, xmlEscape } from "./svg.js";
import { crc32, readZip, writeZip } from "./zip.js";
import { bySymbol, checkGlbAccessors, checkWellFormedXml, EXPORT_SCHEMA_ID, exportAjv, glyphMetadata, infoOf, templateMolecule } from "./test-fixtures.js";

type Json = Record<string, unknown>;
const arr = (v: unknown) => v as Json[];

describe("GLB writer", () => {
  const sphere = uvSphere(8, 6);
  const glb = writeGlb({
    generator: "test",
    assetExtras: { quantumblocks: { hello: "wörld" } },
    sceneName: "scene",
    roots: [1],
    nodes: [
      { name: "ball", mesh: 0, translation: [1, 2, 3], extras: { kind: "atom" } },
      { name: "root", children: [0] },
    ],
    meshes: [{ name: "sphere", primitives: [{ ...sphere, material: 0 }, { positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), material: 1 }] }],
    materials: [
      { name: "a", baseColor: [1, 0, 0, 1], metallic: 0, roughness: 0.5, alphaMode: "OPAQUE", doubleSided: false },
      { name: "b", baseColor: [0, 0, 1, 0.5], metallic: 0, roughness: 0.5, alphaMode: "BLEND", doubleSided: true },
    ],
  });

  it("has the GLB header and chunk layout of glTF 2.0 §4.4", () => {
    const dv = new DataView(glb.buffer);
    expect(dv.getUint32(0, true)).toBe(GLB_MAGIC);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(glb.byteLength);
    const jsonLength = dv.getUint32(12, true);
    expect(dv.getUint32(16, true)).toBe(GLB_CHUNK_JSON);
    expect(jsonLength % 4).toBe(0);
    // JSON chunk padding is spaces.
    const jsonText = new TextDecoder().decode(glb.subarray(20, 20 + jsonLength));
    expect(jsonText).toMatch(/} *$/);
    expect(jsonText.endsWith(" ") || jsonText.endsWith("}")).toBe(true);
    const binStart = 20 + jsonLength;
    expect(dv.getUint32(binStart + 4, true)).toBe(GLB_CHUNK_BIN);
    expect(dv.getUint32(binStart, true) % 4).toBe(0);
    expect(binStart + 8 + dv.getUint32(binStart, true)).toBe(glb.byteLength);
  });

  it("writes JSON that parses, with consistent accessors, asset 2.0, materials and extras", () => {
    const { json, bin, version } = parseGlb(glb);
    expect(version).toBe(2);
    expect(json.asset).toEqual({ version: "2.0", generator: "test", extras: { quantumblocks: { hello: "wörld" } } });
    checkGlbAccessors(json, bin);
    const materials = arr(json.materials);
    expect(materials[1]).toMatchObject({ alphaMode: "BLEND", doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 0.5], metallicFactor: 0 } });
    expect(arr(json.nodes)[0]!.extras).toEqual({ kind: "atom" });
    // The non-indexed primitive has no indices.
    expect(arr(arr(json.meshes)[0]!.primitives)[1]!.indices).toBeUndefined();
  });

  it("rejects bad input", () => {
    const base = { generator: "t", sceneName: "s", roots: [0], nodes: [{ name: "n", mesh: 0 }], materials: [{ name: "m", baseColor: [1, 1, 1, 1] as const, metallic: 0, roughness: 1, alphaMode: "OPAQUE" as const, doubleSided: false }] };
    expect(() => writeGlb({ ...base, meshes: [{ name: "x", primitives: [{ positions: Float32Array.from([0, 0, 0, 1, 0, 0]), material: 0 }] }] })).toThrow(/multiple of 3 vertices/);
    expect(() => writeGlb({ ...base, meshes: [{ name: "x", primitives: [{ positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: Uint16Array.from([0, 1, 3]), material: 0 }] }] })).toThrow(/out of range/);
    expect(() => writeGlb({ ...base, meshes: [{ name: "x", primitives: [{ positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), material: 5 }] }] })).toThrow(/material/);
  });

  it("geometry helpers: welded meshes keep every triangle, spheres and cylinders are closed and outward", () => {
    const tri = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    const welded = weldVertices(tri, new Float32Array(tri.length));
    expect(welded.positions.length / 3).toBe(4);
    expect(Array.from(welded.indices)).toEqual([0, 1, 2, 1, 3, 2]);
    // Outward winding: the face normal of every sphere triangle points away from the centre.
    const s = uvSphere(12, 8);
    for (let t = 0; t < s.indices.length; t += 3) {
      const [a, b, c] = [s.indices[t]!, s.indices[t + 1]!, s.indices[t + 2]!].map((k) => [s.positions[3 * k]!, s.positions[3 * k + 1]!, s.positions[3 * k + 2]!]) as [number[], number[], number[]];
      const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
      const v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!];
      const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const centroid = [0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3);
      expect(n[0]! * centroid[0]! + n[1]! * centroid[1]! + n[2]! * centroid[2]!).toBeGreaterThan(0);
    }
    expect(unitCylinder(8).indices.length).toBe(8 * 6);
    // rotationFromY maps +y onto the target direction.
    for (const d of [[1, 0, 0], [0, 0, 1], [0, -1, 0], [0.6, 0, 0.8]] as const) {
      const [x, y, z, w] = rotationFromY(d);
      // Rotate (0, 1, 0) by the quaternion.
      const r = [2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
      r.forEach((value, k) => expect(value).toBeCloseTo(d[k]!, 12));
    }
    expect(linearColor("#ffffff")).toEqual([1, 1, 1, 1]);
    expect(linearColor("#000000", 0.5)).toEqual([0, 0, 0, 0.5]);
  });
});

describe("Gaussian cube writer", () => {
  it("formats values as %13.5E", () => {
    expect(formatE13(1)).toBe("  1.00000E+00");
    expect(formatE13(-2.5568e-5)).toBe(" -2.55680E-05");
    expect(formatE13(0)).toBe("  0.00000E+00");
    expect(formatE13(1.23456789e-120)).toBe("  0.00000E+00");
    expect(formatE13(-9.99999e99)).toBe(" -9.99999E+99");
    expect(formatE13(6.02e23)).toHaveLength(13);
  });

  it("writes the header and data layout: x outer, z inner, 6 per line, every z row on a new line", () => {
    const text = writeCube({
      comment1: "first\nline",
      comment2: "second",
      atoms: [{ Z: 8, position: [0, 0, 0.5] }],
      origin: [-1, -2, -3],
      counts: [2, 3, 7],
      steps: [
        [0.5, 0, 0],
        [0, 0.25, 0],
        [0, 0, 0.125],
      ],
      value: (i, j, k) => 100 * i + 10 * j + k,
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("first line");
    // Fixed columns, I5,3F12.6 and I5,4F12.6 with no separators: the layout of the compute
    // service's cube files (orbitals.py: f"{natm:5d}{x:12.6f}{y:12.6f}{z:12.6f}").
    expect(lines[2]).toBe("    1   -1.000000   -2.000000   -3.000000");
    expect(lines[3]).toBe("    2    0.500000    0.000000    0.000000");
    expect(lines[5]).toBe("    7    0.000000    0.000000    0.125000");
    expect(lines[6]).toBe("    8    8.000000    0.000000    0.000000    0.500000");
    // 2 × 3 z rows of 7 values: lines of 6 and 1.
    const data = lines.slice(7, -1);
    expect(data).toHaveLength(12);
    expect(data.map((l) => l.length)).toEqual(Array.from({ length: 12 }, (_, k) => (k % 2 === 0 ? 78 : 13)));
    const parsed = parseCube(text);
    expect(parsed.values).toHaveLength(2 * 3 * 7);
    expect(parsed.values.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 10]);
    expect(parsed.values[2 * 3 * 7 - 1]).toBe(126);
  });

  it("header and atom lines read correctly by fixed columns (I5,3F12.6 / I5,4F12.6)", () => {
    // A Fortran-style reader cuts the line at columns 5, 17, 29, 41 (and 53). Some values here
    // fill all 12 columns, so neighbouring fields touch and only the column cut separates them.
    const columns = (line: string, floats: number) => [line.slice(0, 5), ...Array.from({ length: floats }, (_, k) => line.slice(5 + 12 * k, 17 + 12 * k))];
    const input = {
      comment1: "c1",
      comment2: "c2",
      atoms: [
        { Z: 8, position: [-1234.567891, 0, 12345.678912] as const },
        { Z: 54, charge: 26, position: [-0.25, -9999.999999, 1e-9] as const },
      ],
      origin: [-3.453297, -1234.567891, -3.453297] as const,
      counts: [2, 1, 1] as const,
      steps: [
        [0.177092, -1000.5, 0],
        [0, 0.25, 0],
        [0, 0, 0.125],
      ] as const,
      value: () => 0,
    };
    const text = writeCube(input);
    const lines = text.split("\n");
    for (const k of [2, 3, 4, 5]) expect(lines[k]).toHaveLength(5 + 3 * 12);
    for (const k of [6, 7]) expect(lines[k]).toHaveLength(5 + 4 * 12);
    expect(columns(lines[2]!, 3)).toEqual(["    2", "   -3.453297", "-1234.567891", "   -3.453297"]);
    expect(columns(lines[3]!, 3)).toEqual(["    2", "    0.177092", "-1000.500000", "    0.000000"]);
    expect(columns(lines[4]!, 3)).toEqual(["    1", "    0.000000", "    0.250000", "    0.000000"]);
    expect(columns(lines[6]!, 4)).toEqual(["    8", "    8.000000", "-1234.567891", "    0.000000", "12345.678912"]);
    expect(columns(lines[7]!, 4)).toEqual(["   54", "   26.000000", "   -0.250000", "-9999.999999", "    0.000000"]);
    // parseCube reads the header by the same columns.
    const parsed = parseCube(text);
    expect(parsed.atomCount).toBe(2);
    expect(parsed.origin).toEqual([-3.453297, -1234.567891, -3.453297]);
    expect(parsed.counts).toEqual([2, 1, 1]);
    expect(parsed.steps[0]).toEqual([0.177092, -1000.5, 0]);
    expect(parsed.atoms).toEqual([
      [8, 8, -1234.567891, 0, 12345.678912],
      [54, 26, -0.25, -9999.999999, 0],
    ]);
    expect(parsed.values).toEqual([0, 0]);
  });

  it("the Tier A orbital cube has the fixed-column header", () => {
    const lines = tierAOrbitalCube({ spec: { n: 2, l: 1, m: 1, zeff: 4.55 }, Z: 8, size: 12, title: "O 2p_x" }).split("\n");
    for (const k of [2, 3, 4, 5]) {
      expect(lines[k]).toHaveLength(41);
      expect(lines[k]).toMatch(/^[ \d]{5}( {0,11}-?\d+\.\d{6}){3}$/);
      for (const start of [5, 17, 29]) expect(lines[k]!.slice(start, start + 12)).toMatch(/^ *-?\d+\.\d{6}$/);
    }
    expect(lines[6]).toBe("    8    8.000000    0.000000    0.000000    0.000000");
  });

  it("refuses header values that do not fit their fixed field", () => {
    const base = { comment1: "a", comment2: "b", atoms: [], counts: [1, 1, 1] as const, steps: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const, value: () => 0 };
    expect(() => writeCube({ ...base, origin: [-12345.5, 0, 0] })).toThrow(/F12\.6/);
    expect(() => writeCube({ ...base, origin: [1e6, 0, 0] })).toThrow(/F12\.6/);
    expect(() => writeCube({ ...base, origin: [NaN, 0, 0] })).toThrow(/not finite/);
    expect(() => writeCube({ ...base, origin: [0, 0, 0], counts: [100000, 1, 1] })).toThrow(/I5/);
    expect(() => writeCube({ ...base, origin: [0, 0, 0], atoms: [{ Z: 1.5, position: [0, 0, 0] }] })).toThrow(/integer/);
  });

  it("writes Tier A orbitals on the isosurface grid with ψ in file order", () => {
    const spec = { n: 2, l: 1, m: 1, zeff: 4.55 };
    const size = 12;
    const parsed = parseCube(tierAOrbitalCube({ spec, Z: 8, size, title: "O 2p_x" }));
    const grid = sampleOrbital(spec, size);
    expect(parsed.counts).toEqual([size, size, size]);
    expect(parsed.values).toHaveLength(size ** 3);
    expect(parsed.atoms[0]).toEqual([8, 8, 0, 0, 0]);
    expect(parsed.origin[0]).toBeCloseTo(-grid.extent, 5);
    expect(parsed.steps[0]![0]).toBeCloseTo(grid.spacing, 5);
    // File order is x outer, z inner: value index (ix·size + iy)·size + iz.
    const [ix, iy, iz] = [9, 4, 6];
    const x = -grid.extent + ix * grid.spacing;
    const y = -grid.extent + iy * grid.spacing;
    const z = -grid.extent + iz * grid.spacing;
    const expected = psi(spec, x, y, z);
    expect(parsed.values[(ix * size + iy) * size + iz]).toBeCloseTo(expected, 5);
    expect(Math.abs(parsed.values[(ix * size + iy) * size + iz]! - expected)).toBeLessThanOrEqual(Math.abs(expected) * 1e-5 + 1e-12);
  });
});

describe("SDF and XYZ writers", () => {
  it("writes V2000 fields with exact widths, Kekulé bonds, M  CHG and M  RAD, data items and $$$$", () => {
    const text = writeSdf({
      name: "CO test",
      comment: "c",
      atoms: [
        { symbol: "C", position: [0, 0, -0.5642], formalCharge: -1, unpaired: 0 },
        { symbol: "O", position: [0, 0, 0.5642], formalCharge: 1, unpaired: 0 },
        { symbol: "Cl", position: [-1234.56789, 2, 3], formalCharge: 0, unpaired: 1 },
      ],
      bonds: [
        { a: 0, b: 1, order: 3 },
        { a: 1, b: 2, order: 1 },
      ],
      data: [
        { name: "FORMULA", value: "CClO" },
        { name: "MULTIPLICITY", value: "2" },
      ],
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("CO test");
    expect(lines[1]).toBe("  QBlocks           3D");
    expect(lines[3]).toBe("  3  2  0  0  0  0  0  0  0  0999 V2000");
    expect(lines[3]).toHaveLength(39);
    expect(lines[4]).toBe("    0.0000    0.0000   -0.5642 C   0  5  0  0  0  0  0  0  0  0  0  0");
    expect(lines[4]).toHaveLength(69);
    expect(lines[5]!.slice(30, 34)).toBe(" O  ");
    expect(lines[5]!.slice(36, 39)).toBe("  3");
    expect(lines[6]!.slice(0, 10)).toBe("-1234.5679");
    expect(lines[6]!.slice(31, 34)).toBe("Cl ");
    expect(lines[7]).toBe("  1  2  3  0  0  0  0");
    expect(lines[8]).toBe("  2  3  1  0  0  0  0");
    expect(lines[9]).toBe("M  CHG  2   1  -1   2   1");
    expect(lines[10]).toBe("M  RAD  1   3   2");
    expect(lines[11]).toBe("M  END");
    expect(lines.slice(12)).toEqual([">  <FORMULA>", "CClO", "", ">  <MULTIPLICITY>", "2", "", "$$$$", ""]);
  });

  it("splits M  CHG after 8 entries and rejects what V2000 cannot hold", () => {
    const atoms = Array.from({ length: 9 }, (_, i) => ({ symbol: "N", position: [i, 0, 0] as [number, number, number], formalCharge: 1, unpaired: 0 }));
    const lines = writeSdf({ name: "n", comment: "", atoms, bonds: [], data: [] }).split("\n");
    expect(lines.filter((l) => l.startsWith("M  CHG")).map((l) => l.slice(6, 9))).toEqual(["  8", "  1"]);
    expect(() => writeSdf({ name: "n", comment: "", atoms: [{ ...atoms[0]!, formalCharge: 16 }], bonds: [], data: [] })).toThrow(/−15/);
    expect(() => writeSdf({ name: "n", comment: "", atoms, bonds: [], data: [{ name: "bad-name", value: "x" }] })).toThrow(/field name/);
    expect(() => writeSdf({ name: "n$$$$", comment: "", atoms, bonds: [], data: [] })).toThrow(/reserved/);
    expect(() => writeSdf({ name: "n", comment: "", atoms: [{ ...atoms[0]!, position: [1e6, 0, 0] }], bonds: [], data: [] })).toThrow(/F10\.4/);
  });

  it("writes XYZ: count, comment, symbol and Å coordinates", () => {
    const text = writeXyz({ comment: "water\nÅ", atoms: [{ symbol: "O", position: [0, 0, 0.1194] }, { symbol: "H", position: [0, 0.7571, -0.4776] }] });
    const lines = text.split("\n");
    expect(lines[0]).toBe("2");
    expect(lines[1]).toBe("water Å");
    expect(lines[2]!.trim().split(/\s+/)).toEqual(["O", "0.00000000", "0.00000000", "0.11940000"]);
    expect(lines[3]!.trim().split(/\s+/).map(Number).slice(1)).toEqual([0, 0.7571, -0.4776]);
    expect(lines).toHaveLength(5);
  });
});

describe("SVG glyphs", () => {
  const ajv = exportAjv();
  const validate = ajv.getSchema(`${EXPORT_SCHEMA_ID}#/$defs/glyphDefinition`)!;

  it("escapes XML and CDATA", () => {
    expect(xmlEscape(`<a & "b">`)).toBe("&lt;a &amp; &quot;b&quot;&gt;");
    expect(cdata("x]]>y")).toBe("<![CDATA[x]]]]><![CDATA[>y]]>");
    expect(checkWellFormedXml(`<r>${cdata("x]]>y")}</r>`)).toBe("r");
  });

  it("the well-formedness check rejects broken XML", () => {
    expect(() => checkWellFormedXml("<a><b></a></b>")).toThrow();
    expect(() => checkWellFormedXml("<a x='1' x='2'/>")).toThrow(/duplicate/);
    expect(() => checkWellFormedXml("<a>&nbsp;</a>")).toThrow(/entity/);
    expect(() => checkWellFormedXml("<a/><b/>")).toThrow(/second root/);
  });

  for (const symbol of ["H", "O", "Fe", "U"]) {
    for (const mode of ["valence", "slots"] as const) {
      it(`${symbol} ${mode}: well-formed SVG with parseable glyph metadata matching the drawing`, () => {
        const element = bySymbol.get(symbol)!;
        const svg = elementGlyphSvg(element, mode);
        expect(checkWellFormedXml(svg)).toBe("svg");
        expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
        expect(svg).toContain('version="1.1"');
        const meta = glyphMetadata(svg) as { corners: { x: number; y: number }[]; parameters: { N: number }; element: string };
        expect(validate(meta), ajv.errorsText(validate.errors)).toBe(true);
        expect(meta.element).toBe(symbol);
        expect(meta.corners).toHaveLength(meta.parameters.N);
        const expectedN = mode === "valence" ? element.glyph.valence_electrons : element.glyph.valence_capacity;
        expect(meta.parameters.N).toBe(expectedN);
        // One marker circle per corner, at the corner coordinates.
        for (const c of meta.corners) expect(svg).toContain(`cx="${Math.round(c.x * 1000) / 1000 || 0}" cy="${Math.round(c.y * 1000) / 1000 || 0}"`);
      });
    }
  }

  it("atom slot glyphs follow the builder rule (H2O oxygen: 4 bond, 4 lone-pair electrons, no slot)", () => {
    const molecule = templateMolecule("H2O");
    const account = accountMolecule(molecule, infoOf);
    const oxygen = account.atoms[0]!;
    expect(atomPlaces(oxygen)).toEqual(["shared-own", "shared-own", "shared-partner", "shared-partner", "lone", "lone", "lone", "lone"]);
    const svg = atomGlyphSvg(oxygen, "O1", { molecule: "H2O", index: 1 });
    expect(checkWellFormedXml(svg)).toBe("svg");
    const meta = glyphMetadata(svg) as { accounting: { lone_pairs: number }; corners: unknown[] };
    expect(validate(meta), ajv.errorsText(validate.errors)).toBe(true);
    expect(meta.accounting.lone_pairs).toBe(2);
    expect(meta.corners).toHaveLength(8);
  });
});

describe("ZIP writer", () => {
  it("computes CRC-32 (IEEE) check values", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(new TextEncoder().encode("The quick brown fox jumps over the lazy dog"))).toBe(0x414fa339);
  });

  it("writes stored entries with UTF-8 names that read back with matching CRCs and offsets", () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    const zip = writeZip([
      { name: "O/README.md", content: "# Ö\n" },
      { name: "O/O.glb", content: bytes },
      { name: "O/空.txt", content: "" },
    ]);
    const entries = readZip(zip);
    expect(entries.map((e) => e.name)).toEqual(["O/README.md", "O/O.glb", "O/空.txt"]);
    expect(new TextDecoder().decode(entries[0]!.data)).toBe("# Ö\n");
    expect(Array.from(entries[1]!.data)).toEqual([0, 1, 2, 255]);
    expect(entries.every((e) => e.method === 0 && (e.flags & 0x0800) !== 0)).toBe(true);
    // Local headers sit back to back from offset 0.
    expect(entries[0]!.localOffset).toBe(0);
    expect(entries[1]!.localOffset).toBe(30 + "O/README.md".length + new TextEncoder().encode("# Ö\n").length);
    // End of central directory: entry count, and the archive is deterministic.
    const dv = new DataView(zip.buffer);
    expect(dv.getUint32(zip.byteLength - 22, true)).toBe(0x06054b50);
    expect(dv.getUint16(zip.byteLength - 12, true)).toBe(3);
    expect(writeZip([{ name: "a", content: "x" }])).toEqual(writeZip([{ name: "a", content: "x" }]));
  });

  it("matches a known stored-entry vector byte for byte", () => {
    // One entry "a.txt" = "hi\n": local header, data, central header, end record.
    const zip = writeZip([{ name: "a.txt", content: "hi\n" }]);
    const hex = Array.from(zip, (b) => b.toString(16).padStart(2, "0")).join("");
    const crc = "7a7a6fed"; // crc32("hi\n") = 0xed6f7a7a (Python zlib.crc32), little endian
    expect(hex).toBe(
      "504b0304" + "1400" + "0008" + "0000" + "0000" + "2100" + crc + "03000000" + "03000000" + "0500" + "0000" + "612e747874" + "68690a" +
        "504b0102" + "1400" + "1400" + "0008" + "0000" + "0000" + "2100" + crc + "03000000" + "03000000" + "0500" + "0000" + "0000" + "0000" + "0000" + "00000000" + "00000000" + "612e747874" +
        "504b0506" + "0000" + "0000" + "0100" + "0100" + "33000000" + "26000000" + "0000",
    );
  });

  it("rejects unsafe or duplicate names", () => {
    expect(() => writeZip([{ name: "../x", content: "" }])).toThrow(/bad/);
    expect(() => writeZip([{ name: "/x", content: "" }])).toThrow(/bad/);
    expect(() => writeZip([{ name: "a\\b", content: "" }])).toThrow(/bad/);
    expect(() => writeZip([{ name: "a", content: "" }, { name: "a", content: "" }])).toThrow(/duplicate/);
  });
});
