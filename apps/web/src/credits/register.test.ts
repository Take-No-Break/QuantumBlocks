import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseRegister, plainText, splitRow } from "./register.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const markdown = readFileSync(join(root, "docs/THIRD_PARTY.md"), "utf8");

describe("third-party register parser", () => {
  it("reduces inline Markdown to plain text and keeps URLs visible", () => {
    expect(plainText("**in use** (`pyscf`)")).toBe("in use (pyscf)");
    expect(plainText("see [ADR 0007](decisions/0007-compute-service.md)")).toBe("see ADR 0007 (decisions/0007-compute-service.md)");
    expect(plainText("*Open question:* yes")).toBe("Open question: yes");
    expect(plainText("a * b and c*d")).toBe("a * b and c*d");
  });

  it("splits rows, keeping escaped pipes and pipes inside code", () => {
    expect(splitRow("| a | `x|y` | b \\| c |")).toEqual(["a", "x|y", "b | c"]);
  });

  it("parses headings, captions, short rows", () => {
    const doc = ["# T", "", "Intro line.", "", "## 1. A", "", "Caption:", "", "| x | y |", "|---|---|", "| 1 |", "| 2 | 3 |", "", "### Sub", "| p |", "|---|", "| q |"].join("\n");
    const reg = parseRegister(doc);
    expect(reg.title).toBe("T");
    expect(reg.intro).toEqual(["Intro line."]);
    expect(reg.tables).toEqual([
      { section: ["1. A"], caption: "Caption:", columns: ["x", "y"], rows: [["1", ""], ["2", "3"]] },
      { section: ["1. A", "Sub"], columns: ["p"], rows: [["q"]] },
    ]);
  });

  it("captures every table row of docs/THIRD_PARTY.md (the Credits screen cannot drop an entry)", () => {
    const reg = parseRegister(markdown);
    const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
    const tableLines = lines.filter((l) => l.startsWith("|"));
    const separators = tableLines.filter((l) => /^\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(l)).length;
    const parsedRows = reg.tables.reduce((n, t) => n + t.rows.length, 0);
    // Every "|" line is a header, a separator or a data row.
    expect(reg.tables.length).toBe(separators);
    expect(parsedRows + 2 * reg.tables.length).toBe(tableLines.length);
    expect(reg.title).toBe("Third-Party Register");
    for (const name of ["three.js", "PySCF", "NUBASE2020", "Pyykkö", "Zod 4.6.7", "json-schema-typed", "Eyring equation", "glTF 2.0"]) {
      expect(reg.tables.some((t) => t.rows.some((r) => r.some((c) => c.includes(name)))), name).toBe(true);
    }
    // No Markdown marks left in any cell.
    for (const table of reg.tables) for (const row of table.rows) for (const cell of row) expect(cell, cell).not.toMatch(/\*\*|`/);
    expect(reg.tables.every((t) => t.rows.every((r) => r.length === t.columns.length))).toBe(true);
  });

  it("files every numbered section's tables under that section", () => {
    const reg = parseRegister(markdown);
    const sections = new Set(reg.tables.map((t) => t.section[0]).filter(Boolean));
    for (const n of [1, 2, 3, 4, 5, 6, 7]) expect([...sections].some((s) => s!.startsWith(`${n}.`)), String(n)).toBe(true);
  });
});
