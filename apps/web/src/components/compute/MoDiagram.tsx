// Molecular-orbital energy-level diagram (SVG). Occupied levels are solid lines with electron
// arrows, virtual levels are dashed, so occupation is not shown by color alone (SPEC §9).
// Each level line is drawn exactly at its energy (moLayout.ts); only labels move, with leader lines.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { MoDiagram as Diagram, MoLevel } from "../../compute/mo.js";
import { LEVEL_W, layoutMoDiagram, WINDOW_ABOVE_LUMO_EV, WINDOW_BELOW_HOMO_EV } from "../../compute/moLayout.js";
import type { SelectedOrbital } from "../../compute/useComputedView.js";

/** x of the energy axis line (ticks and their labels sit to its left). */
const AXIS_X = 46;

function electrons(level: MoLevel, openShell: boolean): string {
  if (level.occupation <= 0.01) return "";
  if (!openShell && level.occupation > 1.5) return "↑↓";
  if (openShell) return level.spin === "alpha" ? "↑" : "↓";
  return "↑";
}

/** "−520.12" with a true minus sign. */
function eV(value: number, digits = 2): string {
  const text = Math.abs(value).toFixed(digits);
  return value < 0 && Number(text) !== 0 ? `−${text}` : text;
}

export function MoDiagram({
  diagram,
  selected,
  onSelect,
  showAll,
  onShowAll,
}: {
  diagram: Diagram;
  selected: SelectedOrbital | undefined;
  /** Absent when the service has no wavefunction for this result: levels are then not selectable. */
  onSelect?: ((orbital: SelectedOrbital | undefined) => void) | undefined;
  showAll: boolean;
  onShowAll: (showAll: boolean) => void;
}) {
  const { t } = useTranslation();
  const layout = useMemo(() => layoutMoDiagram(diagram, { showAll }), [diagram, showAll]);
  const { scale, columns, width, height, plotTop, plotBottom } = layout;
  const digits = layout.tickStep < 1 ? 1 : 0;

  const spinName = (spin: string) => (diagram.openShell ? t(spin === "beta" ? "compute.mo.beta" : "compute.mo.alpha") : t("compute.mo.restricted"));
  const levelName = (level: MoLevel) => `${diagram.openShell ? `${spinName(level.spin)} ` : ""}#${level.index + 1}`;
  const outside = (levels: readonly MoLevel[]) => levels.map((l) => `${levelName(l)}: ${eV(l.energy_eV)} eV`);
  const below = outside(layout.outsideBelow);
  const above = outside(layout.outsideAbove);

  return (
    <figure className="mo-diagram">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label={t("compute.mo.diagramLabel")}>
        <line x1={AXIS_X} x2={AXIS_X} y1={plotTop - 6} y2={plotBottom + 6} className="mo-axis" />
        {layout.ticks.map((v) => (
          <g key={v}>
            <line x1={AXIS_X - 4} x2={AXIS_X} y1={scale(v)} y2={scale(v)} className="mo-axis" />
            {v === 0 && <line x1={AXIS_X} x2={width} y1={scale(0)} y2={scale(0)} className="mo-zero" />}
            <text x={AXIS_X - 6} y={scale(v) + 4} className="mo-tick" textAnchor="end">
              {eV(v, digits)}
            </text>
          </g>
        ))}
        <text x={4} y={11} className="mo-tick">
          {t("compute.mo.axis")}
        </text>
        {columns.map((column) => (
          <g key={column.spin}>
            <text x={column.cx} y={height - 4} className="mo-tick" textAnchor="middle">
              {spinName(column.spin)}
            </text>
            {column.levels.map(({ level, x, y }) => {
              const occupied = level.occupation > 0.01;
              const isSelected = selected?.spin === level.spin && selected.index === level.index;
              const label = t("compute.mo.levelLabel", {
                spin: spinName(level.spin),
                index: level.index + 1,
                energy: level.energy_eV.toFixed(2),
                occupation: Number(level.occupation.toFixed(2)),
                // Molecular labels from the service are already "HOMO", "LUMO+1", …; do not repeat them.
                character: level.label && !(level.homo && level.label === "HOMO") && !(level.lumo && level.label === "LUMO") ? ` (${level.label})` : "",
                frontier: level.homo ? " HOMO" : level.lumo ? " LUMO" : "",
              });
              const activate = () => onSelect?.(isSelected ? undefined : { spin: level.spin, index: level.index });
              const interactive = onSelect !== undefined;
              return (
                <g
                  key={`${level.spin}${level.index}`}
                  {...(interactive
                    ? {
                        role: "button",
                        tabIndex: 0,
                        "aria-pressed": isSelected,
                        onClick: activate,
                        onKeyDown: (e: React.KeyboardEvent) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            activate();
                          }
                        },
                      }
                    : { role: "img" })}
                  aria-label={label}
                  className={`mo-level${occupied ? " occupied" : " virtual"}${isSelected ? " selected" : ""}${interactive ? "" : " static"}`}
                >
                  <title>{label}</title>
                  <rect x={x - 2} y={y - 6} width={LEVEL_W + 4} height={12} className="mo-hit" />
                  <line x1={x} x2={x + LEVEL_W} y1={y} y2={y} />
                  <text x={x + LEVEL_W / 2} y={y - 2} textAnchor="middle" className="mo-electrons" aria-hidden="true">
                    {electrons(level, diagram.openShell)}
                  </text>
                </g>
              );
            })}
            {column.labels.map((l, i) => (
              <g key={i} aria-hidden="true">
                {l.leader && <polyline points={`${l.anchorX},${l.anchorY} ${l.x - 4},${l.anchorY} ${l.x - 2},${l.y}`} className="mo-leader" />}
                <text x={l.x} y={l.y + 4} className={l.frontier ? "mo-frontier" : "mo-tick"}>
                  {l.frontier ?? ""}
                  {l.count > 1 ? `${l.frontier ? " " : ""}×${l.count}` : ""}
                </text>
              </g>
            ))}
          </g>
        ))}
      </svg>
      <figcaption>
        {diagram.gap_eV !== undefined && <p>{t("compute.mo.gap", { gap: diagram.gap_eV.toFixed(2) })}</p>}
        <p className="note">
          {showAll ? t("compute.mo.windowAll") : t("compute.mo.window", { below: WINDOW_BELOW_HOMO_EV, above: WINDOW_ABOVE_LUMO_EV })}{" "}
          {t("compute.mo.exactPositions")}
        </p>
        {below.length > 0 && (
          <details className="mo-outside">
            <summary title={below.join("\n")}>{t("compute.mo.outsideBelow", { count: below.length })}</summary>
            <ul>
              {below.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </details>
        )}
        {above.length > 0 && (
          <details className="mo-outside">
            <summary title={above.join("\n")}>{t("compute.mo.outsideAbove", { count: above.length })}</summary>
            <ul>
              {above.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </details>
        )}
        <button type="button" onClick={() => onShowAll(!showAll)} aria-pressed={showAll}>
          {t("compute.mo.showAll")}
        </button>
        <ul className="viewer-legend inline">
          <li>
            <span className="legend-line mo-solid" aria-hidden="true" /> {t("compute.mo.occupied")}
          </li>
          <li>
            <span className="legend-line mo-dashed" aria-hidden="true" /> {t("compute.mo.virtual")}
          </li>
        </ul>
      </figcaption>
    </figure>
  );
}
