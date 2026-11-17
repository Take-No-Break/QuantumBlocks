/**
 * Minimal ZIP writer (PKWARE APPNOTE.TXT 6.3.x): stored entries (method 0, no compression),
 * CRC-32, UTF-8 file names (general purpose flag bit 11). No ZIP64: at most 65 535 entries and
 * 4 GiB. The modification time is fixed at 1980-01-01 00:00 so the output is reproducible.
 */

export interface ZipEntry {
  /** Path inside the archive, "/" separated, no leading "/". */
  readonly name: string;
  readonly content: string | Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3, reflected polynomial 0xEDB88320), as used by ZIP. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const UTF8_FLAG = 0x0800;
const VERSION = 20; // 2.0, MS-DOS host
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01

export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  if (entries.length > 0xffff) throw new RangeError("too many ZIP entries (no ZIP64 support)");
  const encoder = new TextEncoder();
  const names = new Set<string>();
  const prepared = entries.map((entry) => {
    if (entry.name === "" || entry.name.startsWith("/") || entry.name.includes("\\") || entry.name.split("/").includes("..")) {
      throw new RangeError(`bad ZIP entry name "${entry.name}"`);
    }
    if (names.has(entry.name)) throw new RangeError(`duplicate ZIP entry "${entry.name}"`);
    names.add(entry.name);
    const name = encoder.encode(entry.name);
    const data = typeof entry.content === "string" ? encoder.encode(entry.content) : entry.content;
    return { name, data, crc: crc32(data) };
  });

  const localSize = prepared.reduce((s, e) => s + 30 + e.name.length + e.data.length, 0);
  const centralSize = prepared.reduce((s, e) => s + 46 + e.name.length, 0);
  const total = localSize + centralSize + 22;
  if (total > 0xffffffff) throw new RangeError("ZIP larger than 4 GiB (no ZIP64 support)");

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let offset = 0;
  const offsets: number[] = [];
  for (const e of prepared) {
    offsets.push(offset);
    dv.setUint32(offset, LOCAL_HEADER, true);
    dv.setUint16(offset + 4, VERSION, true);
    dv.setUint16(offset + 6, UTF8_FLAG, true);
    dv.setUint16(offset + 8, 0, true); // stored
    dv.setUint16(offset + 10, DOS_TIME, true);
    dv.setUint16(offset + 12, DOS_DATE, true);
    dv.setUint32(offset + 14, e.crc, true);
    dv.setUint32(offset + 18, e.data.length, true);
    dv.setUint32(offset + 22, e.data.length, true);
    dv.setUint16(offset + 26, e.name.length, true);
    dv.setUint16(offset + 28, 0, true);
    out.set(e.name, offset + 30);
    out.set(e.data, offset + 30 + e.name.length);
    offset += 30 + e.name.length + e.data.length;
  }
  const centralStart = offset;
  prepared.forEach((e, i) => {
    dv.setUint32(offset, CENTRAL_HEADER, true);
    dv.setUint16(offset + 4, VERSION, true);
    dv.setUint16(offset + 6, VERSION, true);
    dv.setUint16(offset + 8, UTF8_FLAG, true);
    dv.setUint16(offset + 10, 0, true);
    dv.setUint16(offset + 12, DOS_TIME, true);
    dv.setUint16(offset + 14, DOS_DATE, true);
    dv.setUint32(offset + 16, e.crc, true);
    dv.setUint32(offset + 20, e.data.length, true);
    dv.setUint32(offset + 24, e.data.length, true);
    dv.setUint16(offset + 28, e.name.length, true);
    dv.setUint16(offset + 30, 0, true); // extra
    dv.setUint16(offset + 32, 0, true); // comment
    dv.setUint16(offset + 34, 0, true); // disk
    dv.setUint16(offset + 36, 0, true); // internal attributes
    dv.setUint32(offset + 38, 0, true); // external attributes
    dv.setUint32(offset + 42, offsets[i]!, true);
    out.set(e.name, offset + 46);
    offset += 46 + e.name.length;
  });
  dv.setUint32(offset, END_OF_CENTRAL_DIRECTORY, true);
  dv.setUint16(offset + 4, 0, true);
  dv.setUint16(offset + 6, 0, true);
  dv.setUint16(offset + 8, prepared.length, true);
  dv.setUint16(offset + 10, prepared.length, true);
  dv.setUint32(offset + 12, offset - centralStart, true);
  dv.setUint32(offset + 16, centralStart, true);
  dv.setUint16(offset + 20, 0, true);
  return out;
}

export interface ReadZipEntry {
  readonly name: string;
  readonly data: Uint8Array;
  readonly crc: number;
  readonly flags: number;
  readonly method: number;
  readonly localOffset: number;
}

/**
 * Reads a ZIP with stored entries through its central directory, checking every local header
 * against it and every CRC. Throws on any inconsistency.
 */
export function readZip(bytes: Uint8Array): ReadZipEntry[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.byteLength - 22;
  if (eocd < 0 || dv.getUint32(eocd, true) !== END_OF_CENTRAL_DIRECTORY) throw new Error("no end-of-central-directory record");
  const count = dv.getUint16(eocd + 10, true);
  const centralSize = dv.getUint32(eocd + 12, true);
  let offset = dv.getUint32(eocd + 16, true);
  if (offset + centralSize !== eocd) throw new Error("central directory size/offset mismatch");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries: ReadZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(offset, true) !== CENTRAL_HEADER) throw new Error(`central header ${i} missing`);
    const flags = dv.getUint16(offset + 8, true);
    const method = dv.getUint16(offset + 10, true);
    const crc = dv.getUint32(offset + 16, true);
    const compressed = dv.getUint32(offset + 20, true);
    const size = dv.getUint32(offset + 24, true);
    const nameLength = dv.getUint16(offset + 28, true);
    const extra = dv.getUint16(offset + 30, true);
    const comment = dv.getUint16(offset + 32, true);
    const localOffset = dv.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (method !== 0 || compressed !== size) throw new Error(`${name}: only stored entries are supported`);
    if (dv.getUint32(localOffset, true) !== LOCAL_HEADER) throw new Error(`${name}: local header missing`);
    if (dv.getUint32(localOffset + 14, true) !== crc || dv.getUint32(localOffset + 22, true) !== size) {
      throw new Error(`${name}: local header disagrees with the central directory`);
    }
    const localName = dv.getUint16(localOffset + 26, true);
    const localExtra = dv.getUint16(localOffset + 28, true);
    const start = localOffset + 30 + localName + localExtra;
    const data = bytes.subarray(start, start + size);
    if (crc32(data) !== crc) throw new Error(`${name}: CRC mismatch`);
    entries.push({ name, data, crc, flags, method, localOffset });
    offset += 46 + nameLength + extra + comment;
  }
  return entries;
}
