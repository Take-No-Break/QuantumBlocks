/**
 * Glyph drawings as SVG 1.1 (SPEC §4.3, §6.3; ADR 0008).
 *
 * The glyph definition (formula ids, parameters and the corner list) is JSON inside <metadata>,
 * in a CDATA section, in a project-namespace element:
 *   <metadata><qb:glyph xmlns:qb="https://quantumblocks.local/ns/glyph/1"><![CDATA[{…}]]></qb:glyph></metadata>
 * so another program can rebuild the drawing exactly from the formulas.
 */

import type { ElementRecord } from "../element.js";
import { polygonVertices, probabilityCircleRadius, type Point } from "../glyph.js";
import { glyphLayout, type GlyphLayout, type GlyphMode } from "../glyph-layout.js";
import type { AtomAccount } from "../molecule.js";

export const GLYPH_NAMESPACE = "https://quantumblocks.local/ns/glyph/1";
export const GLYPH_SCHEMA = "quantumblocks/glyph/1";

/** Escapes text for XML character data and attribute values. */
export function xmlEscape(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Wraps text in CDATA; a literal "]]>" is split across two sections. */
export function cdata(text: string): string {
  return `<![CDATA[${text.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
}

const f = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? "0" : String(r);
};

const STYLE = {
  shell: 'fill="none" stroke="#8a93a0" stroke-width="1"',
  probability: 'fill="#dfe8f7" fill-opacity="0.6" stroke="#7b8ce0" stroke-width="1" stroke-dasharray="4 3"',
  polygon: 'fill="none" stroke="#2b3440" stroke-width="1.5"',
  pair: 'stroke="#2b3440" stroke-width="3" stroke-linecap="round"',
  electron: 'fill="#2b3440"',
  unpaired: 'fill="#e8743b" stroke="#2b3440" stroke-width="1"',
  slot: 'fill="#ffffff" stroke="#2b3440" stroke-width="1.5"',
  text: 'font-family="sans-serif" fill="#111111"',
};

function svgDocument(options: {
  readonly size: number;
  readonly title: string;
  readonly description: string;
  readonly metadata: unknown;
  readonly body: readonly string[];
}): string {
  const half = options.size / 2;
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${options.size}" height="${options.size}" viewBox="${f(-half)} ${f(-half)} ${options.size} ${options.size}">`,
    `  <title>${xmlEscape(options.title)}</title>`,
    `  <desc>${xmlEscape(options.description)}</desc>`,
    `  <metadata><qb:glyph xmlns:qb="${GLYPH_NAMESPACE}">${cdata(JSON.stringify(options.metadata))}</qb:glyph></metadata>`,
    ...options.body.map((line) => `  ${line}`),
    "</svg>",
    "",
  ].join("\n");
}

/** The glyph definition embedded in an element glyph SVG. */
export function elementGlyphDefinition(element: ElementRecord, layout: GlyphLayout) {
  return {
    schema: GLYPH_SCHEMA,
    kind: "element",
    element: element.symbol,
    Z: element.Z,
    mode: layout.mode,
    formula_ids: ["glyph.corner_x", "glyph.corner_y", "glyph.probability_radius", "glyph.shell_radius"],
    coordinates: "SVG user units, centre (0, 0), x to the right, y DOWN; corner 0 at the top, clockwise",
    parameters: { cx: 0, cy: 0, R: layout.radius, N: layout.corners.length, n: element.position.period },
    valence_electrons: layout.valenceElectrons,
    valence_capacity: layout.capacity,
    unpaired_electrons: layout.unpairedElectrons,
    corner_order:
      "valence subshells in ascending (n, l); within a subshell m_l from +l down to −l; within an orbital spin up (+1/2) then spin down (−1/2)",
    corners: layout.corners.map((c) => ({
      index: c.index,
      x: c.x,
      y: c.y,
      subshell: c.subshell,
      ml: c.ml,
      ...(c.spin !== undefined ? { spin: c.spin, state: c.paired ? "paired" : "unpaired" } : { state: "empty-slot" }),
    })),
    pairs: layout.pairs,
    probability_radius: layout.probabilityRadius,
    inner_shells: layout.innerShells,
    source: "data/elements ground_state (NIST ASD configuration) and glyph fields; layout by packages/core/src/glyph-layout.ts",
  };
}

function cornerMarkers(corners: readonly (Point & { readonly kind: "electron" | "unpaired" | "slot"; readonly label: string })[], marker: number): string[] {
  return corners.map((c) => {
    const style = c.kind === "slot" ? STYLE.slot : c.kind === "unpaired" ? STYLE.unpaired : STYLE.electron;
    const r = c.kind === "unpaired" ? marker + 1.5 : marker;
    return `<circle cx="${f(c.x)}" cy="${f(c.y)}" r="${f(r)}" ${style}><title>${xmlEscape(c.label)}</title></circle>`;
  });
}

function outline(points: readonly Point[]): string[] {
  if (points.length >= 3) return [`<polygon points="${points.map((p) => `${f(p.x)},${f(p.y)}`).join(" ")}" ${STYLE.polygon}/>`];
  if (points.length === 2) return [`<line x1="${f(points[0]!.x)}" y1="${f(points[0]!.y)}" x2="${f(points[1]!.x)}" y2="${f(points[1]!.y)}" ${STYLE.polygon}/>`];
  return [];
}

/** SVG of the element glyph in mode 1 ("valence") or mode 2 ("slots"), as in the element view. */
export function elementGlyphSvg(element: ElementRecord, mode: GlyphMode, radius = 80): string {
  const layout = glyphLayout(element, mode, radius);
  const { corners } = layout;
  const marker = corners.length > 18 ? 4 : 6;
  const arrowSize = corners.length > 18 ? 8 : 11;
  const body: string[] = [];
  for (const s of layout.innerShells) {
    body.push(`<circle cx="0" cy="0" r="${f(s.radius)}" ${STYLE.shell}/>`);
    body.push(`<text x="0" y="${f(-s.radius + 9)}" font-size="9" text-anchor="middle" ${STYLE.text}>${s.electrons}</text>`);
  }
  body.push(`<circle cx="0" cy="0" r="${f(layout.probabilityRadius)}" ${STYLE.probability}/>`);
  body.push(...outline(corners));
  for (const [a, b] of layout.pairs) {
    body.push(`<line x1="${f(corners[a]!.x)}" y1="${f(corners[a]!.y)}" x2="${f(corners[b]!.x)}" y2="${f(corners[b]!.y)}" ${STYLE.pair}/>`);
  }
  body.push(
    ...cornerMarkers(
      corners.map((c) => ({
        x: c.x,
        y: c.y,
        kind: c.spin === undefined ? "slot" : c.paired ? "electron" : "unpaired",
        label: `${c.subshell} ml=${c.ml}${c.spin === undefined ? " empty slot" : c.spin > 0 ? " spin up" : " spin down"}${c.spin !== undefined ? (c.paired ? ", paired" : ", unpaired") : ""}`,
      })),
      marker,
    ),
  );
  for (const c of corners) {
    if (c.spin === undefined) continue;
    const out = Math.hypot(c.x, c.y) || 1;
    const tx = c.x + (c.x / out) * (marker + arrowSize * 0.8);
    const ty = c.y + (c.y / out) * (marker + arrowSize * 0.8);
    body.push(`<text x="${f(tx)}" y="${f(ty)}" font-size="${arrowSize}" text-anchor="middle" dominant-baseline="central" ${STYLE.text}>${c.spin > 0 ? "↑" : "↓"}</text>`);
  }
  body.push(`<text x="0" y="0" font-size="28" font-weight="bold" text-anchor="middle" dominant-baseline="central" ${STYLE.text}>${xmlEscape(element.symbol)}</text>`);
  const slots = corners.filter((c) => c.spin === undefined).length;
  const title = `${element.symbol} glyph, ${mode === "valence" ? "mode 1 (valence polygon)" : "mode 2 (slot polygon)"}`;
  const description =
    mode === "valence"
      ? `${element.symbol}: ${layout.valenceElectrons} valence electrons as a regular ${corners.length}-gon (one corner per electron), ${layout.unpairedElectrons} unpaired; inner shells as circles.`
      : `${element.symbol}: valence capacity ${layout.capacity} as a regular ${corners.length}-gon; ${layout.valenceElectrons} filled corners, ${slots} empty slots, ${layout.unpairedElectrons} unpaired electrons; inner shells as circles.`;
  return svgDocument({ size: 224, title, description, metadata: elementGlyphDefinition(element, layout), body });
}

export type AtomPlace = "shared-own" | "shared-partner" | "lone" | "unpaired" | "empty";

/**
 * Places of an atom's slot glyph in a molecule (SPEC §4.3 mode 2, §4.4). The same rule as the
 * builder view (apps/web/src/components/builder/AtomGlyphs.tsx placesOf): one corner per place in
 * the shell target (2, 8 or 18; more if expanded), filled clockwise from the top with the atom's
 * own bond electrons, the partners' bond electrons, lone-pair electrons, unpaired electrons, then
 * empty slots.
 */
export function atomPlaces(a: AtomAccount): AtomPlace[] {
  const ownShared = Math.min(a.contributed, a.shared);
  const places: AtomPlace[] = [
    ...Array<AtomPlace>(ownShared).fill("shared-own"),
    ...Array<AtomPlace>(Math.max(0, a.shared - ownShared)).fill("shared-partner"),
    ...Array<AtomPlace>(2 * a.lonePairs).fill("lone"),
    ...Array<AtomPlace>(a.unpaired).fill("unpaired"),
  ];
  const size = Math.max(a.target ?? places.length + a.emptySlots, places.length);
  while (places.length < size) places.push("empty");
  return places;
}

export const ATOM_GLYPH_RADIUS = 34;

/** SVG of one atom's slot glyph inside a molecule (builder view). */
export function atomGlyphSvg(account: AtomAccount, label: string, context: { readonly molecule: string; readonly index: number }): string {
  const places = atomPlaces(account);
  const R = ATOM_GLYPH_RADIUS;
  const corners = places.length > 0 ? polygonVertices(places.length, R) : [];
  const marker = places.length > 18 ? 2.5 : 3.5;
  const kindOf = (p: AtomPlace) => (p === "empty" ? "slot" : p === "unpaired" ? "unpaired" : "electron") as "slot" | "unpaired" | "electron";
  const body = [
    ...outline(corners),
    ...cornerMarkers(
      corners.map((c, i) => ({ x: c.x, y: c.y, kind: kindOf(places[i]!), label: places[i]! })),
      marker,
    ),
    `<text x="0" y="0" font-size="13" font-weight="bold" text-anchor="middle" dominant-baseline="central" ${STYLE.text}>${xmlEscape(label)}</text>`,
  ];
  const definition = {
    schema: GLYPH_SCHEMA,
    kind: "molecule-atom",
    molecule: context.molecule,
    atom: account.id,
    atom_index: context.index,
    symbol: account.symbol,
    formula_ids: ["glyph.corner_x", "glyph.corner_y"],
    coordinates: "SVG user units, centre (0, 0), x to the right, y DOWN; corner 0 at the top, clockwise",
    parameters: { cx: 0, cy: 0, R, N: places.length, probability_radius: places.length > 0 ? probabilityCircleRadius(places.length, R) : null },
    place_order: "own bond electrons, partner bond electrons, lone-pair electrons, unpaired electrons, empty slots",
    corners: corners.map((c, i) => ({ index: i, x: c.x, y: c.y, place: places[i] })),
    accounting: {
      shared_electrons: account.shared,
      lone_pairs: account.lonePairs,
      unpaired_electrons: account.unpaired,
      empty_slots: places.filter((p) => p === "empty").length,
      formal_charge: account.formalCharge,
      electron_count: account.electronCount,
      shell_target: account.target,
      status: account.status,
      spin_model: account.spinModel,
    },
    source: "Lewis electron accounting of the builder (packages/core/src/molecule.ts, ADR 0006); not a quantum-chemical result",
  };
  const empty = places.filter((p) => p === "empty").length;
  return svgDocument({
    size: 92,
    title: `${label} (${account.symbol}) slot glyph in ${context.molecule}`,
    description: `${label}: ${account.shared} bond electrons, ${2 * account.lonePairs} lone-pair electrons, ${account.unpaired} unpaired, ${empty} empty slots; formal charge ${account.formalCharge}.`,
    metadata: definition,
    body,
  });
}
