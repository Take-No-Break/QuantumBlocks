import { glyphLayout, type ElementRecord, type GlyphMode } from "@quantumblocks/core";
import { useTranslation } from "react-i18next";
import { spinArrow } from "../format.js";

const R = 80;

/** Glyph of SPEC §4.3: inner shells as circles, valence electrons (mode 1) or capacity slots (mode 2) as corners. */
export function GlyphView({ element, mode }: { element: ElementRecord; mode: GlyphMode }) {
  const { t } = useTranslation();
  const layout = glyphLayout(element, mode, R);
  const { corners } = layout;
  const marker = corners.length > 18 ? 4 : 6;
  const arrowSize = corners.length > 18 ? 8 : 11;

  const outline =
    corners.length >= 3 ? (
      <polygon points={corners.map((c) => `${c.x},${c.y}`).join(" ")} className="glyph-polygon" />
    ) : corners.length === 2 ? (
      <line x1={corners[0]!.x} y1={corners[0]!.y} x2={corners[1]!.x} y2={corners[1]!.y} className="glyph-polygon" />
    ) : null;

  const label = t("glyph.summary", {
    symbol: element.symbol,
    corners: corners.length,
    electrons: layout.valenceElectrons,
    unpaired: layout.unpairedElectrons,
    slots: corners.filter((c) => c.spin === undefined).length,
  });

  return (
    <figure className="glyph-view">
      <svg viewBox="-112 -112 224 224" role="img" aria-label={label}>
        {layout.innerShells.map((s) => (
          <g key={s.n}>
            <circle r={s.radius} className="glyph-shell" />
            <text y={-s.radius + 9} className="glyph-shell-count" textAnchor="middle">
              {s.electrons}
            </text>
          </g>
        ))}
        <circle r={layout.probabilityRadius} className="glyph-probability" />
        {outline}
        {layout.pairs.map(([a, b]) => (
          <line
            key={`${a}-${b}`}
            x1={corners[a]!.x}
            y1={corners[a]!.y}
            x2={corners[b]!.x}
            y2={corners[b]!.y}
            className="glyph-pair"
          />
        ))}
        {corners.map((c) => {
          const outward = Math.hypot(c.x, c.y) || 1;
          const tx = c.x + ((c.x / outward) * (marker + arrowSize * 0.8));
          const ty = c.y + ((c.y / outward) * (marker + arrowSize * 0.8));
          const unpaired = c.spin !== undefined && !c.paired;
          return (
            <g key={c.index}>
              <title>{`${c.subshell} mₗ=${c.ml}${c.spin === undefined ? ` — ${t("glyph.emptySlot")}` : ` ${spinArrow(c.spin)}`}`}</title>
              <circle
                cx={c.x}
                cy={c.y}
                r={unpaired ? marker + 1.5 : marker}
                className={c.spin === undefined ? "glyph-slot" : unpaired ? "glyph-electron unpaired" : "glyph-electron"}
              />
              {c.spin !== undefined && (
                <text x={tx} y={ty} className="glyph-spin" fontSize={arrowSize} textAnchor="middle" dominantBaseline="central">
                  {spinArrow(c.spin)}
                </text>
              )}
            </g>
          );
        })}
        <text className="glyph-symbol" textAnchor="middle" dominantBaseline="central">
          {element.symbol}
        </text>
      </svg>
      <figcaption>
        <p>{label}</p>
        <ul className="glyph-legend">
          <li>
            <span className="legend-dot electron" aria-hidden="true" /> {t("glyph.legendElectron")}
          </li>
          <li>
            <span className="legend-dot unpaired" aria-hidden="true" /> {t("glyph.legendUnpaired")}
          </li>
          <li>
            <span className="legend-line" aria-hidden="true" /> {t("glyph.legendPair")}
          </li>
          {mode === "slots" && (
            <li>
              <span className="legend-dot slot" aria-hidden="true" /> {t("glyph.legendSlot")}
            </li>
          )}
          <li>{t("glyph.legendShells")}</li>
        </ul>
        <p className="note">{t(mode === "valence" ? "glyph.noteValence" : "glyph.noteSlots", { capacity: layout.capacity })}</p>
      </figcaption>
    </figure>
  );
}
