import type { ElementRecord } from "@quantumblocks/core";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { GlyphView } from "./components/GlyphView.js";
import { InfoPanel } from "./components/InfoPanel.js";
import { OrbitalPanel, type ViewSettings } from "./components/OrbitalPanel.js";
import { PeriodicTable } from "./components/PeriodicTable.js";
import { useBuilder } from "./builder/useBuilder.js";
import { loadElement } from "./data.js";

const DEFAULT_Z = 8;

// three.js is large; load the 3D viewer as its own chunk so the table and data appear first.
const OrbitalViewer = lazy(() => import("./components/OrbitalViewer.js").then((m) => ({ default: m.OrbitalViewer })));
const Builder = lazy(() => import("./components/builder/Builder.js"));

type Mode = "element" | "builder";

/**
 * Orbitals shown when an element is opened: the open (partly filled) subshells, or the outermost
 * subshell of a closed-shell atom. Large closed s shells would otherwise hide everything inside them.
 */
function defaultLabels(element: ElementRecord): Set<string> {
  const open = element.ground_state.subshells.filter((s) => s.occupancy < 2 * (2 * s.l + 1)).map((s) => s.label);
  const outermost = [...element.ground_state.subshells].sort((a, b) => b.n - a.n || b.l - a.l)[0]?.label;
  const shown = new Set(open.length > 0 ? open : outermost ? [outermost] : []);
  return new Set(element.orbitals.filter((o) => shown.has(o.subshell)).map((o) => o.label));
}

/** Element mode (SPEC §3, §4.1–4.3): periodic table dock, orbital / glyph viewport, info panel. */
export function App() {
  const { t } = useTranslation();
  const [z, setZ] = useState(DEFAULT_Z);
  const [element, setElement] = useState<ElementRecord | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [visible, setVisible] = useState<ReadonlySet<string>>(new Set());
  const [settings, setSettings] = useState<ViewSettings>({ view: "split", glyphMode: "valence", sizeMode: "schematic", fraction: 0.9 });
  const [mode, setMode] = useState<Mode>("element");
  const [builder, act] = useBuilder();

  useEffect(() => {
    let current = true;
    setError(undefined);
    loadElement(z).then(
      (record) => {
        if (!current) return;
        setElement(record);
        setVisible(defaultLabels(record));
      },
      (reason: unknown) => current && setError(String(reason)),
    );
    return () => {
      current = false;
    };
  }, [z]);

  const shownOrbitals = useMemo(() => element?.orbitals.filter((o) => visible.has(o.label)) ?? [], [element, visible]);

  return (
    <div className="app">
      <header className="toolbar">
        <h1>
          {t("app.title")} <span className="subtitle">{t("app.subtitle")}</span>
        </h1>
        <nav aria-label={t("mode.label")}>
          <button type="button" aria-pressed={mode === "element"} onClick={() => setMode("element")}>
            {t("mode.element")}
          </button>
          <button type="button" aria-pressed={mode === "builder"} onClick={() => setMode("builder")}>
            {t("mode.builder")}
          </button>
        </nav>
      </header>

      {mode === "builder" ? (
        <Suspense fallback={<main className="viewport loading">{t("viewer.loading3d")}</main>}>
          <Builder state={builder} act={act} />
        </Suspense>
      ) : element ? (
        <>
          <OrbitalPanel element={element} settings={settings} onSettings={setSettings} visible={visible} onVisible={setVisible} />
          <main className={`viewport view-${settings.view}`} aria-label={t("panel.viewport")}>
            <p className="tier-note">{t("viewer.tierNote")}</p>
            <div className="views">
              {settings.view !== "glyph" && (
                <Suspense fallback={<p className="note">{t("viewer.loading3d")}</p>}>
                  <OrbitalViewer orbitals={shownOrbitals} sizeMode={settings.sizeMode} fraction={settings.fraction} />
                </Suspense>
              )}
              {settings.view !== "orbitals" && <GlyphView element={element} mode={settings.glyphMode} />}
            </div>
          </main>
          <InfoPanel element={element} />
        </>
      ) : (
        <main className="viewport loading" aria-live="polite">
          {error ? t("app.loadError", { error }) : t("app.loading")}
        </main>
      )}

      <PeriodicTable
        selectedZ={z}
        mode={mode}
        onSelect={(selected) => (mode === "builder" ? act({ type: "add-atom", Z: selected }) : setZ(selected))}
      />
    </div>
  );
}
