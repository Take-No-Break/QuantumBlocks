/**
 * XYZ and MDL SDF (molfile V2000) writers.
 *
 * XYZ (Open Babel description): atom count, a comment line, then "Symbol x y z" in Å.
 *
 * SDF (BIOVIA CTfile Formats 2026, chapter on the V2000 connection table and SD files; column
 * widths cross-checked with RDKit's MolFileWriter):
 * - Header: name (≤ 80 columns), program line (IIPPPPPPPPMMDDYYHHmmddSS…; no date, so the output
 *   is reproducible), comment.
 * - Counts line "aaabbblllfffcccsssxxxrrrpppiiimmmvvvvvv": 3-wide fields, mmm = 999, " V2000".
 * - Atom line "%10.4f%10.4f%10.4f %-3s%2d%3d%3d%3d%3d%3d%3d%3d%3d%3d%3d%3d" (x, y, z, symbol,
 *   mass difference, charge code, then zeros).
 * - Bond line "%3d%3d%3d%3d%3d%3d%3d" (atom 1, atom 2, type, stereo, then zeros). Types 1–3 only:
 *   types 4–8 are query-only in V2000, so bonds are written as Kekulé structures. A dative bond has
 *   no V2000 code; it is written as a single bond with the formal charges (charge-separated form).
 * - Properties: "M  CHG" (formal charges, −15…+15, at most 8 per line), "M  RAD" (1 unpaired
 *   electron = 2 doublet, 2 unpaired = 3 triplet), then "M  END".
 * - Data items "> <NAME>", value lines, a blank line; the record ends with "$$$$".
 */

export interface MolfileAtom {
  readonly symbol: string;
  /** Å */
  readonly position: readonly [number, number, number];
  readonly formalCharge: number;
  /** Unpaired electrons on the atom (for M  RAD); 0 for none. */
  readonly unpaired: number;
}

export interface MolfileBond {
  /** 0-based atom indices. */
  readonly a: number;
  readonly b: number;
  readonly order: 1 | 2 | 3;
}

export interface SdfInput {
  readonly name: string;
  readonly comment: string;
  readonly atoms: readonly MolfileAtom[];
  readonly bonds: readonly MolfileBond[];
  /** Data items in order; names must start with a letter and use letters, digits and "_". */
  readonly data: readonly { readonly name: string; readonly value: string }[];
}

const w = (value: number | string, width: number) => String(value).padStart(width, " ");

function coordinate(v: number): string {
  if (!(v > -10000 && v < 100000)) throw new RangeError(`coordinate ${v} does not fit the V2000 F10.4 field`);
  const s = (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4);
  return w(s, 10);
}

/** Old-style charge code of the atom block (0 = uncharged, 1 = +3, 2 = +2, 3 = +1, 5 = −1, 6 = −2, 7 = −3). */
function chargeCode(charge: number): number {
  const codes: Record<number, number> = { 3: 1, 2: 2, 1: 3, [-1]: 5, [-2]: 6, [-3]: 7 };
  return codes[charge] ?? 0;
}

const ONE_LINE = (s: string) => s.replace(/[\r\n]+/g, " ");

export function writeSdf(input: SdfInput): string {
  if (input.atoms.length > 999 || input.bonds.length > 999) throw new RangeError("V2000 holds at most 999 atoms and 999 bonds");
  const name = ONE_LINE(input.name).slice(0, 80);
  if (/\$\$\$\$|\$MDL|\$RXN|\$RDFILE/.test(name)) throw new RangeError(`molfile name "${name}" contains a reserved tag`);
  const lines: string[] = [
    name,
    `  ${"QBlocks".padEnd(8, " ")}${" ".repeat(10)}3D`,
    ONE_LINE(input.comment).slice(0, 80),
    `${w(input.atoms.length, 3)}${w(input.bonds.length, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}999 V2000`,
  ];
  for (const atom of input.atoms) {
    if (!Number.isInteger(atom.formalCharge) || Math.abs(atom.formalCharge) > 15) {
      throw new RangeError(`formal charge ${atom.formalCharge} is outside −15…+15`);
    }
    const symbol = atom.symbol.padEnd(3, " ");
    if (symbol.length > 3) throw new RangeError(`atom symbol ${atom.symbol} is longer than 3 characters`);
    const zeros = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0].map((z) => w(z, 3)).join("");
    lines.push(`${atom.position.map(coordinate).join("")} ${symbol}${w(0, 2)}${w(chargeCode(atom.formalCharge), 3)}${zeros}`);
  }
  for (const bond of input.bonds) {
    for (const i of [bond.a, bond.b]) if (!Number.isInteger(i) || i < 0 || i >= input.atoms.length) throw new RangeError(`bond atom ${i} out of range`);
    if (![1, 2, 3].includes(bond.order)) throw new RangeError(`bond order ${bond.order} is not 1, 2 or 3`);
    lines.push(`${w(bond.a + 1, 3)}${w(bond.b + 1, 3)}${w(bond.order, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}${w(0, 3)}`);
  }
  const propertyLines = (tag: string, entries: readonly (readonly [number, number])[]) => {
    for (let start = 0; start < entries.length; start += 8) {
      const chunk = entries.slice(start, start + 8);
      lines.push(`M  ${tag}${w(chunk.length, 3)}${chunk.map(([a, v]) => ` ${w(a, 3)} ${w(v, 3)}`).join("")}`);
    }
  };
  propertyLines(
    "CHG",
    input.atoms.flatMap((a, i): (readonly [number, number])[] => (a.formalCharge !== 0 ? [[i + 1, a.formalCharge]] : [])),
  );
  propertyLines(
    "RAD",
    input.atoms.flatMap((a, i): (readonly [number, number])[] => (a.unpaired === 1 ? [[i + 1, 2]] : a.unpaired === 2 ? [[i + 1, 3]] : [])),
  );
  lines.push("M  END");
  for (const item of input.data) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(item.name)) throw new RangeError(`SD field name "${item.name}" is not allowed`);
    lines.push(`>  <${item.name}>`);
    const valueLines = item.value.split(/\r?\n/).filter((l) => l.trim() !== "");
    for (const l of valueLines.length > 0 ? valueLines : ["-"]) {
      if (l.length > 200) throw new RangeError(`SD data line longer than 200 characters in ${item.name}`);
      lines.push(l);
    }
    lines.push("");
  }
  lines.push("$$$$");
  return `${lines.join("\n")}\n`;
}

export interface XyzInput {
  readonly comment: string;
  readonly atoms: readonly { readonly symbol: string; readonly position: readonly [number, number, number] }[];
}

/** XYZ: count, comment, "Symbol x y z" (Å, 8 decimals). */
export function writeXyz(input: XyzInput): string {
  const lines = [
    String(input.atoms.length),
    ONE_LINE(input.comment),
    ...input.atoms.map((a) => `${a.symbol.padEnd(2, " ")} ${a.position.map((v) => w((Math.abs(v) < 5e-9 ? 0 : v).toFixed(8), 14)).join(" ")}`),
  ];
  return `${lines.join("\n")}\n`;
}
