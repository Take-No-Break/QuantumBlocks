import type { ElementRecord } from "@quantumblocks/core";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppMenu } from "./components/AppMenu.js";
import { GlyphView } from "./components/GlyphView.js";
import { InfoPanel } from "./components/InfoPanel.js";
import { OrbitalPanel, type ViewSettings } from "./components/OrbitalPanel.js";
import { PeriodicTable } from "./components/PeriodicTable.js";
import { useBuilder } from "./builder/useBuilder.js";
import { loadElement } from "./data.js";
import type { OrbitalTier } from "./components/compute/TierBToggle.js";
import { DEFAULT_METHOD } from "./compute/request.js";
import { resultMethodLabel, withTier } from "./compute/result.js";
import { useComputeService } from "./compute/service.js";
import { tierBGate, useTierBAtom, useTierBMeshes } from "./compute/tierB.js";
import { useCompute } from "./compute/useCompute.js";
import type { RunContext } from "./compute/useComputedView.js";
import { ErrorBoundary } from "./components/compute/ErrorBoundary.js";
import { ElementExport } from "./components/export/ElementExport.js";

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
  // The last record that loaded. It is shown only while it is the selected element: after a failed
  // load the previous element must not stay on screen under the new selection (GPT review, P0-2).
  const [loaded, setLoaded] = useState<ElementRecord | undefined>();
  const [attempt, setAttempt] = useState(0);
  const element = loaded?.Z === z ? loaded : undefined;
  const [error, setError] = useState<string | undefined>();
  const [visible, setVisible] = useState<ReadonlySet<string>>(new Set());
  const [settings, setSettings] = useState<ViewSettings>({ view: "split", glyphMode: "valence", sizeMode: "schematic", fraction: 0.9 });
  const [mode, setMode] = useState<Mode>("element");
  const [builder, act] = useBuilder();
  // Compute service (ADR 0007): health is polled while the app is open; features hide when offline.
  const service = useComputeService();
  const builderCompute = useCompute<RunContext>();
  const [tier, setTier] = useState<OrbitalTier>("A");
  const [tierBMethod, setTierBMethod] = useState(DEFAULT_METHOD);

  useEffect(() => {
    let current = true;
    setError(undefined);
    loadElement(z).then(
      (record) => {
        if (!current) return;
        setLoaded(record);
        setVisible(defaultLabels(record));
      },
      (reason: unknown) => current && setError(String(reason)),
    );
    return () => {
      current = false;
    };
  }, [z, attempt]);

  const shownOrbitals = useMemo(() => element?.orbitals.filter((o) => visible.has(o.label)) ?? [], [element, visible]);
  const tierBSelected = mode === "element" && tier === "B" && service.online === true;
  // No atom job is submitted for an element the method does not cover (GET /methods: max_z /
  // supported_z); the reason is shown instead. While the catalog is still loading nothing runs.
  const gate = tierBSelected && element ? tierBGate(service.methods, service.methodsError, tierBMethod, element.Z) : undefined;
  const tierBUnsupported =
    gate?.state === "unsupported" ? t(`compute.methodProblem.${gate.problem.reason}`, { detail: gate.problem.detail ?? "" }) : undefined;
  const tierBOn = gate?.state === "ready";
  const tierBAtom = useTierBAtom(element, tierBMethod, tierBOn);
  const shownLabels = useMemo(() => shownOrbitals.map((o) => o.label), [shownOrbitals]);
  const tierB = useTierBMeshes(tierBOn ? tierBAtom.job : undefined, shownLabels, settings.fraction);
  const tierBResult = tierBAtom.job?.status.result;
  const tierBCatalog = service.methods.find((m) => m.id === tierBMethod);
  // While Tier B is selected the viewer never falls back to Tier A, so the tier label stays true.
  // When the method does not cover the element the viewer shows the reason; while the method
  // catalog loads it shows the orbitals as pending.
  const computedOrbitals = !tierBSelected
    ? undefined
    : !tierBOn
      ? { meshes: [], centre: [0, 0, 0] as const, pending: tierBUnsupported ? 0 : shownLabels.length, error: tierBUnsupported }
      : {
          meshes: [...tierB.meshes].map(([label, mesh]) => ({ label, mesh })),
          centre: tierBResult?.geometry?.atoms[0]?.position ?? ([0, 0, 0] as const),
          pending: tierBAtom.phase === "done" ? tierB.pending : tierBAtom.phase === "running" ? shownLabels.length : 0,
          error: tierBAtom.error ?? tierB.error,
        };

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
        <AppMenu />
      </header>

      {mode === "builder" ? (
        <Suspense fallback={<main className="viewport loading">{t("viewer.loading3d")}</main>}>
          <Builder state={builder} act={act} service={service} compute={builderCompute} />
        </Suspense>
      ) : element ? (
        <>
          <OrbitalPanel
            element={element}
            settings={settings}
            onSettings={setSettings}
            visible={visible}
            onVisible={setVisible}
            tierB={{
              service,
              tier,
              onTier: setTier,
              method: tierBMethod,
              onMethod: setTierBMethod,
              Z: element.Z,
              phase: tierBOn ? tierBAtom.phase : "idle",
              error: tierBAtom.error,
              unmatched: tierB.unmatched,
              virtual: tierB.virtual,
              unsupported: tierBUnsupported,
            }}
          />
          <main className={`viewport view-${settings.view}`} aria-label={t("panel.viewport")}>
            <p className="tier-note">
              {tierBSelected ? t("compute.tierB.note", { method: tierBResult ? resultMethodLabel(tierBResult, tierBMethod) : withTier(tierBCatalog?.label ?? tierBMethod, tierBCatalog?.tier) }) : t("viewer.tierNote")}
            </p>
            <div className="views">
              {settings.view !== "glyph" && (
                <Suspense fallback={<p className="note">{t("viewer.loading3d")}</p>}>
                  {/* Tier B meshes come from the service; a rendering failure must not unmount the app. */}
                  <ErrorBoundary resetKey={tierBAtom.job?.jobId}>
                    <OrbitalViewer orbitals={shownOrbitals} sizeMode={settings.sizeMode} fraction={settings.fraction} computed={computedOrbitals} />
                  </ErrorBoundary>
                </Suspense>
              )}
              {settings.view !== "orbitals" && <GlyphView element={element} mode={settings.glyphMode} />}
            </div>
          </main>
          <InfoPanel element={element} actions={<ElementExport element={element} orbitals={shownLabels} fraction={settings.fraction} />} />
        </>
      ) : (
        <main className="viewport loading" aria-live="polite">
          {error ? (
            <>
              <p role="alert">{t("app.loadError", { error })}</p>
              <button type="button" onClick={() => setAttempt((n) => n + 1)}>
                {t("app.retry")}
              </button>
            </>
          ) : (
            t("app.loading")
          )}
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
