// Parses docs/THIRD_PARTY.md into the data of the Credits screen (SPEC §12, ADR 0009). The
// register is the single source: the screen shows every table of it under its section heading.

export interface RegisterTable {
  /** Headings above the table, outermost first (for example ["1. Software — web app"]). */
  section: string[];
  /** The paragraph line right above the table, if any (for example "**Status values**"). */
  caption?: string;
  columns: string[];
  rows: string[][];
}

export interface Register {
  title: string;
  intro: string[];
  tables: RegisterTable[];
}

const SEPARATOR = /^\|(\s*:?-{3,}:?\s*\|)+\s*$/;

/** Splits a Markdown table row into cells. Pipes inside backticks or escaped as `\|` stay in the cell. */
export function splitRow(line: string): string[] {
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cell = "";
  let inCode = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === "\\" && body[i + 1] === "|") {
      cell += "|";
      i++;
    } else if (ch === "`") {
      inCode = !inCode;
      cell += ch;
    } else if (ch === "|" && !inCode) {
      cells.push(cell);
      cell = "";
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  return cells.map((c) => plainText(c.trim()));
}

/** Markdown inline marks to plain text: emphasis and code marks go, links keep text and URL. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, url: string) => (text === url ? url : `${text} (${url})`))
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?=[^*\w]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
}

export function parseRegister(markdown: string): Register {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const tables: RegisterTable[] = [];
  const intro: string[] = [];
  let title = "";
  const headings: string[] = [];
  let previous = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const text = plainText(heading[2]!);
      if (level === 1) title = text;
      else {
        headings.length = Math.max(0, level - 2);
        headings[level - 2] = text;
      }
      previous = "";
      continue;
    }
    if (line.startsWith("|") && SEPARATOR.test(lines[i + 1] ?? "")) {
      const columns = splitRow(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        const cells = splitRow(lines[i]!);
        // Short rows are padded so that every row has a cell per column.
        rows.push(columns.map((_, k) => cells[k] ?? ""));
        i++;
      }
      i--;
      tables.push({ section: headings.filter(Boolean), ...(previous ? { caption: previous } : {}), columns, rows });
      previous = "";
      continue;
    }
    if (!line.trim() || /^-{3,}\s*$/.test(line)) continue;
    // The last paragraph line before a table (in the same section) is that table's caption.
    previous = plainText(line.trim());
    if (title && headings.length === 0 && tables.length === 0 && !line.startsWith("**")) intro.push(previous);
  }
  return { title, intro, tables };
}
