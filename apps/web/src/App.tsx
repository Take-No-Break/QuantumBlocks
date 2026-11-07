import { polygonVertices, probabilityCircleRadius, schematicShellRadii } from "@quantumblocks/core";
import { useTranslation } from "react-i18next";

/**
 * Phase 0 shell: the screen layout from docs/SPEC.md §3 with placeholders.
 * The sample glyph (oxygen: shell 2, 6 valence electrons) exercises the core geometry.
 */
export function App() {
  const { t } = useTranslation();

  return (
    <div className="app">
      <header className="toolbar">
        <h1>
          {t("app.title")} <span className="subtitle">{t("app.subtitle")}</span>
        </h1>
        <nav aria-label="mode">
          <button type="button" aria-pressed="true">
            {t("mode.element")}
          </button>
          <button type="button" aria-pressed="false" disabled>
            {t("mode.builder")}
          </button>
        </nav>
      </header>

      <aside className="panel left" aria-label={t("panel.orbitals")}>
        <h2>{t("panel.orbitals")}</h2>
        <p>{t("placeholder.orbitals")}</p>
      </aside>

      <main className="viewport" aria-label={t("panel.viewport")}>
        <SampleGlyph />
        <p>{t("placeholder.viewport")}</p>
        <p className="phase">{t("app.phase")}</p>
      </main>

      <aside className="panel right" aria-label={t("panel.properties")}>
        <h2>{t("panel.properties")}</h2>
        <p>{t("placeholder.properties")}</p>
      </aside>

      <footer className="table-dock" aria-label={t("panel.periodicTable")}>
        <h2>{t("panel.periodicTable")}</h2>
        <p>{t("placeholder.periodicTable")}</p>
      </footer>
    </div>
  );
}

function SampleGlyph() {
  const R = 80;
  const valence = 6;
  const vertices = polygonVertices(valence, R);
  const points = vertices.map((v) => `${v.x},${v.y}`).join(" ");

  return (
    <svg viewBox="-100 -100 200 200" width="200" height="200" role="img" aria-label="O: 1s² 2s² 2p⁴">
      {schematicShellRadii(2, R).map((r) => (
        <circle key={r} r={r} className="glyph-shell" />
      ))}
      <polygon points={points} className="glyph-polygon" />
      <circle r={probabilityCircleRadius(valence, R)} className="glyph-probability" />
      {vertices.map((v) => (
        <circle key={`${v.x},${v.y}`} cx={v.x} cy={v.y} r={5} className="glyph-electron" />
      ))}
      <text className="glyph-symbol" textAnchor="middle" dominantBaseline="central">
        O
      </text>
    </svg>
  );
}
