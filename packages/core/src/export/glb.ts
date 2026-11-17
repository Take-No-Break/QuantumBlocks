/**
 * Minimal glTF 2.0 binary (GLB) writer and reader (Khronos glTF 2.0 spec, §4.4 "Binary glTF Layout").
 *
 * - 12-byte header: magic 0x46546C67 "glTF", version 2, total length.
 * - Chunk 0: JSON (type 0x4E4F534A), padded with spaces (0x20) to a 4-byte boundary.
 * - Chunk 1: BIN (type 0x004E4942), padded with zeros; omitted when there is no binary data.
 * - Little endian throughout. One buffer, the GLB-stored buffer (no uri).
 * - Every accessor gets its own bufferView, so no byteStride is needed; each view starts on a
 *   4-byte boundary. POSITION accessors carry min and max (required by the spec).
 * - Materials are pbrMetallicRoughness with an explicit metallicFactor (the spec default is 1,
 *   fully metallic).
 */

export interface GlbMaterial {
  readonly name: string;
  /** Linear RGBA, 0…1. */
  readonly baseColor: readonly [number, number, number, number];
  readonly metallic: number;
  readonly roughness: number;
  readonly alphaMode: "OPAQUE" | "BLEND";
  readonly doubleSided: boolean;
  readonly extras?: Readonly<Record<string, unknown>>;
}

export interface GlbPrimitive {
  /** x, y, z per vertex. */
  readonly positions: Float32Array;
  /** Unit normals, x, y, z per vertex. */
  readonly normals?: Float32Array;
  /** Triangle indices; absent for a non-indexed triangle list. */
  readonly indices?: Uint16Array | Uint32Array;
  /** Index into materials. */
  readonly material: number;
  readonly extras?: Readonly<Record<string, unknown>>;
}

export interface GlbMesh {
  readonly name: string;
  readonly primitives: readonly GlbPrimitive[];
  readonly extras?: Readonly<Record<string, unknown>>;
}

export interface GlbNode {
  readonly name: string;
  readonly mesh?: number;
  readonly translation?: readonly [number, number, number];
  /** Unit quaternion x, y, z, w. */
  readonly rotation?: readonly [number, number, number, number];
  readonly scale?: readonly [number, number, number];
  readonly children?: readonly number[];
  readonly extras?: Readonly<Record<string, unknown>>;
}

export interface GlbScene {
  readonly generator: string;
  readonly copyright?: string;
  readonly assetExtras?: Readonly<Record<string, unknown>>;
  readonly sceneName: string;
  readonly sceneExtras?: Readonly<Record<string, unknown>>;
  /** Root nodes of the scene (indices into nodes). */
  readonly roots: readonly number[];
  readonly nodes: readonly GlbNode[];
  readonly meshes: readonly GlbMesh[];
  readonly materials: readonly GlbMaterial[];
}

export const GLB_MAGIC = 0x46546c67;
export const GLB_CHUNK_JSON = 0x4e4f534a;
export const GLB_CHUNK_BIN = 0x004e4942;

const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const TRIANGLES = 4;

const pad4 = (n: number) => (n + 3) & ~3;

/** UTF-8 bytes of a string (TextEncoder exists in browsers, Node and Deno). */
export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

interface PendingView {
  readonly bytes: Uint8Array;
  readonly target: number;
}

/** Writes a GLB file. Throws on inconsistent input (wrong array lengths, bad indices). */
export function writeGlb(scene: GlbScene): Uint8Array {
  const views: PendingView[] = [];
  const accessors: Record<string, unknown>[] = [];

  const addView = (array: Float32Array | Uint16Array | Uint32Array, target: number): number => {
    views.push({ bytes: new Uint8Array(array.buffer, array.byteOffset, array.byteLength), target });
    return views.length - 1;
  };

  const meshes = scene.meshes.map((mesh) => ({
    name: mesh.name,
    primitives: mesh.primitives.map((p) => {
      const count = p.positions.length / 3;
      if (!Number.isInteger(count) || count === 0) throw new RangeError(`${mesh.name}: positions must hold a positive multiple of 3 values`);
      if (p.material < 0 || p.material >= scene.materials.length) throw new RangeError(`${mesh.name}: material ${p.material} does not exist`);
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < p.positions.length; i++) {
        const v = p.positions[i]!;
        if (!Number.isFinite(v)) throw new RangeError(`${mesh.name}: non-finite position`);
        const axis = i % 3;
        if (v < min[axis]!) min[axis] = v;
        if (v > max[axis]!) max[axis] = v;
      }
      const attributes: Record<string, number> = {};
      accessors.push({ bufferView: addView(p.positions, ARRAY_BUFFER), componentType: FLOAT, count, type: "VEC3", min, max });
      attributes.POSITION = accessors.length - 1;
      if (p.normals) {
        if (p.normals.length !== p.positions.length) throw new RangeError(`${mesh.name}: normals and positions differ in length`);
        accessors.push({ bufferView: addView(p.normals, ARRAY_BUFFER), componentType: FLOAT, count, type: "VEC3" });
        attributes.NORMAL = accessors.length - 1;
      }
      const primitive: Record<string, unknown> = { attributes, material: p.material, mode: TRIANGLES };
      if (p.indices) {
        if (p.indices.length % 3 !== 0 || p.indices.length === 0) throw new RangeError(`${mesh.name}: indices must form triangles`);
        const limit = p.indices instanceof Uint16Array ? 65535 : 4294967295;
        for (const index of p.indices) {
          if (index >= count || index === limit) throw new RangeError(`${mesh.name}: index ${index} out of range`);
        }
        accessors.push({
          bufferView: addView(p.indices, ELEMENT_ARRAY_BUFFER),
          componentType: p.indices instanceof Uint16Array ? UNSIGNED_SHORT : UNSIGNED_INT,
          count: p.indices.length,
          type: "SCALAR",
        });
        primitive.indices = accessors.length - 1;
      } else if (count % 3 !== 0) {
        throw new RangeError(`${mesh.name}: a non-indexed triangle list needs a multiple of 3 vertices`);
      }
      if (p.extras) primitive.extras = p.extras;
      return primitive;
    }),
    ...(mesh.extras ? { extras: mesh.extras } : {}),
  }));

  let offset = 0;
  const bufferViews = views.map((v) => {
    const view = { buffer: 0, byteOffset: offset, byteLength: v.bytes.byteLength, target: v.target };
    offset = pad4(offset + v.bytes.byteLength);
    return view;
  });
  const binLength = offset;

  const json: Record<string, unknown> = {
    asset: {
      version: "2.0",
      generator: scene.generator,
      ...(scene.copyright ? { copyright: scene.copyright } : {}),
      ...(scene.assetExtras ? { extras: scene.assetExtras } : {}),
    },
    scene: 0,
    scenes: [{ name: scene.sceneName, nodes: [...scene.roots], ...(scene.sceneExtras ? { extras: scene.sceneExtras } : {}) }],
    nodes: scene.nodes.map((n) => {
      if (n.mesh !== undefined && (n.mesh < 0 || n.mesh >= meshes.length)) throw new RangeError(`node ${n.name}: mesh ${n.mesh} does not exist`);
      return {
        name: n.name,
        ...(n.mesh !== undefined ? { mesh: n.mesh } : {}),
        ...(n.translation ? { translation: [...n.translation] } : {}),
        ...(n.rotation ? { rotation: [...n.rotation] } : {}),
        ...(n.scale ? { scale: [...n.scale] } : {}),
        ...(n.children && n.children.length > 0 ? { children: [...n.children] } : {}),
        ...(n.extras ? { extras: n.extras } : {}),
      };
    }),
    meshes,
    materials: scene.materials.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: { baseColorFactor: [...m.baseColor], metallicFactor: m.metallic, roughnessFactor: m.roughness },
      alphaMode: m.alphaMode,
      doubleSided: m.doubleSided,
      ...(m.extras ? { extras: m.extras } : {}),
    })),
    ...(accessors.length > 0 ? { accessors, bufferViews, buffers: [{ byteLength: binLength }] } : {}),
  };

  const jsonBytes = utf8(JSON.stringify(json));
  const jsonChunkLength = pad4(jsonBytes.byteLength);
  const total = 12 + 8 + jsonChunkLength + (binLength > 0 ? 8 + binLength : 0);
  if (total > 0xffffffff) throw new RangeError("GLB larger than 4 GiB");

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonChunkLength, true);
  dv.setUint32(16, GLB_CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonChunkLength);
  if (binLength > 0) {
    const binStart = 20 + jsonChunkLength;
    dv.setUint32(binStart, binLength, true);
    dv.setUint32(binStart + 4, GLB_CHUNK_BIN, true);
    views.forEach((v, i) => out.set(v.bytes, binStart + 8 + bufferViews[i]!.byteOffset));
    // Gaps between views and the tail are already zero (new Uint8Array is zero-filled).
  }
  return out;
}

export interface ParsedGlb {
  readonly version: number;
  readonly length: number;
  readonly json: Record<string, unknown>;
  readonly jsonChunkLength: number;
  readonly bin: Uint8Array | undefined;
}

/** Parses the container layout of a GLB file and its JSON chunk (for tests and consumers). */
export function parseGlb(bytes: Uint8Array): ParsedGlb {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || dv.getUint32(0, true) !== GLB_MAGIC) throw new Error("not a GLB file (magic)");
  const version = dv.getUint32(4, true);
  const length = dv.getUint32(8, true);
  if (length !== bytes.byteLength) throw new Error(`GLB length ${length} differs from the file size ${bytes.byteLength}`);
  const jsonChunkLength = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== GLB_CHUNK_JSON) throw new Error("first chunk is not JSON");
  if (jsonChunkLength % 4 !== 0) throw new Error("JSON chunk is not 4-byte aligned");
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonChunkLength))) as Record<string, unknown>;
  let bin: Uint8Array | undefined;
  const binStart = 20 + jsonChunkLength;
  if (binStart < length) {
    const binLength = dv.getUint32(binStart, true);
    if (dv.getUint32(binStart + 4, true) !== GLB_CHUNK_BIN) throw new Error("second chunk is not BIN");
    if (binLength % 4 !== 0) throw new Error("BIN chunk is not 4-byte aligned");
    if (binStart + 8 + binLength !== length) throw new Error("BIN chunk does not end the file");
    bin = bytes.subarray(binStart + 8, binStart + 8 + binLength);
  }
  return { version, length, json, jsonChunkLength, bin };
}

// ---------------------------------------------------------------- geometry helpers

export interface IndexedGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint16Array | Uint32Array;
}

function indexArray(values: readonly number[], vertexCount: number): Uint16Array | Uint32Array {
  return vertexCount < 65535 ? Uint16Array.from(values) : Uint32Array.from(values);
}

/**
 * Merges vertices of a non-indexed triangle list that have the same float32 position, keeping the
 * first normal (the marching-tetrahedra meshes repeat each edge crossing in every triangle that
 * uses it). Degenerate triangles left after merging are dropped.
 */
export function weldVertices(positions: Float32Array, normals: Float32Array): IndexedGeometry {
  const map = new Map<string, number>();
  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const indices: number[] = [];
  const triangle: number[] = [];
  for (let v = 0; v < positions.length / 3; v++) {
    const key = `${positions[3 * v]},${positions[3 * v + 1]},${positions[3 * v + 2]}`;
    let index = map.get(key);
    if (index === undefined) {
      index = outPositions.length / 3;
      map.set(key, index);
      outPositions.push(positions[3 * v]!, positions[3 * v + 1]!, positions[3 * v + 2]!);
      outNormals.push(normals[3 * v]!, normals[3 * v + 1]!, normals[3 * v + 2]!);
    }
    triangle.push(index);
    if (triangle.length === 3) {
      const [a, b, c] = triangle as [number, number, number];
      if (a !== b && b !== c && a !== c) indices.push(a, b, c);
      triangle.length = 0;
    }
  }
  const count = outPositions.length / 3;
  return { positions: Float32Array.from(outPositions), normals: Float32Array.from(outNormals), indices: indexArray(indices, count) };
}

/** Unit UV sphere centred at the origin (outward normals, counterclockwise front faces). */
export function uvSphere(segments = 24, rings = 16): IndexedGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const theta = (Math.PI * r) / rings;
    for (let s = 0; s <= segments; s++) {
      const phi = (2 * Math.PI * s) / segments;
      positions.push(Math.sin(theta) * Math.cos(phi), Math.cos(theta), -Math.sin(theta) * Math.sin(phi));
    }
  }
  const row = segments + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * row + s;
      const b = a + row;
      if (r > 0) indices.push(a, b, a + 1);
      if (r < rings - 1) indices.push(a + 1, b, b + 1);
    }
  }
  const p = Float32Array.from(positions);
  return { positions: p, normals: Float32Array.from(p), indices: indexArray(indices, positions.length / 3) };
}

/** Open unit cylinder along +y from y = 0 to y = 1 with radius 1 (outward normals). */
export function unitCylinder(segments = 16): IndexedGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let s = 0; s <= segments; s++) {
    const phi = (2 * Math.PI * s) / segments;
    const x = Math.cos(phi);
    const z = -Math.sin(phi);
    positions.push(x, 0, z, x, 1, z);
    normals.push(x, 0, z, x, 0, z);
  }
  for (let s = 0; s < segments; s++) {
    const a = 2 * s;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  return { positions: Float32Array.from(positions), normals: Float32Array.from(normals), indices: indexArray(indices, positions.length / 3) };
}

/** Quaternion (x, y, z, w) that rotates +y onto the unit vector d. */
export function rotationFromY(d: readonly [number, number, number]): [number, number, number, number] {
  const [x, y, z] = d;
  if (y < -0.999999) return [1, 0, 0, 0];
  // q = (y × d, 1 + y·d), normalized; y = (0, 1, 0).
  const q: [number, number, number, number] = [z, 0, -x, 1 + y];
  const n = Math.hypot(...q);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/** sRGB hex colour → linear RGBA (glTF baseColorFactor is linear). */
export function linearColor(hex: string, alpha = 1): [number, number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new RangeError(`bad colour ${hex}`);
  const value = parseInt(m[1]!, 16);
  const channel = (c: number) => {
    const s = c / 255;
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    return Math.round(linear * 1e6) / 1e6;
  };
  return [channel((value >> 16) & 255), channel((value >> 8) & 255), channel(value & 255), alpha];
}
