// Display helpers for scientific notation. Symbols are not translated (SPEC §4.9).
const SUPERSCRIPT: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "+": "⁺", "-": "⁻",
};
const SUBSCRIPT: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄", "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉", "/": "/",
};

export const superscript = (text: string) => [...text].map((c) => SUPERSCRIPT[c] ?? c).join("");
export const subscript = (text: string) => [...text].map((c) => SUBSCRIPT[c] ?? c).join("");

/** "[Ar] 3d6 4s2" → "[Ar] 3d⁶ 4s²" */
export function formatConfiguration(configuration: string): string {
  return configuration.replace(/(\d[spdfg])(\d+)/g, (_, shell: string, count: string) => shell + superscript(count));
}

/** LS term "5D4" → "⁵D₄"; other couplings are returned as given by the source. */
export function formatTerm(term: { symbol?: string; raw: string; multiplicity?: number; J?: string; coupling: string }): string {
  if (term.coupling === "LS" && term.symbol && term.multiplicity !== undefined && term.J !== undefined) {
    const letter = term.symbol.slice(String(term.multiplicity).length, term.symbol.length - term.J.length);
    return superscript(String(term.multiplicity)) + letter + subscript(term.J);
  }
  return term.raw;
}

/** "p_x" → "pₓ"-style labels are hard to read in Japanese fonts; keep ASCII with a thin space. */
export function formatOrbitalLabel(label: string): string {
  return label.replace("_", " ").replace(/([xyz])2/g, "$1²");
}

export function formatNumber(value: number, digits?: number): string {
  return digits === undefined ? String(value) : value.toFixed(digits);
}

export function spinArrow(ms: number): string {
  return ms > 0 ? "↑" : "↓";
}
