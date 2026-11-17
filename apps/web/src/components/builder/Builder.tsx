import { accountMolecule, energyLedger, molecularFormula, type AtomInfo } from "@quantumblocks/core";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { atomInfo, hasBondEnergies, ledgerTables, useRecords } from "../../builder/chemistry.js";
import { useGeometry } from "../../builder/useGeometry.js";
import type { BuilderAction, BuilderState } from "../../builder/useBuilder.js";
import { resultMethodLabel } from "../../compute/result.js";
import type { ServiceState } from "../../compute/service.js";
import type { useCompute } from "../../compute/useCompute.js";
import { runMatches, useComputedView, type RunContext } from "../../compute/useComputedView.js";
import { ComputePanel } from "../compute/ComputePanel.js";
import { ErrorBoundary } from "../compute/ErrorBoundary.js";
import { MoleculeExport } from "../export/MoleculeExport.js";
import { AtomGlyphs } from "./AtomGlyphs.js";
import { BuilderPanel } from "./BuilderPanel.js";
import { MoleculeInfo } from "./MoleculeInfo.js";
import { MoleculeViewer } from "./MoleculeViewer.js";

/** Builder mode (SPEC §4.4–4.5, §10 Phase 3). */
export default function Builder({
  state,
  act,
  service,
  compute,
}: {
  state: BuilderState;
  act: (action: BuilderAction) => void;
  /** Compute service state (ADR 0007); computed features appear only while it is online. */
  service: ServiceState;
  /** Compute run, owned by the app so a result survives switching modes. */
  compute: ReturnType<typeof useCompute<RunContext>>;
}) {
  const { t } = useTranslation();
  const { molecule } = state;
  const [showEnergy, setShowEnergy] = useState(true);
  const [showGlyphs, setShowGlyphs] = useState(true);
  const { records, error: loadError, retry } = useRecords(molecule.atoms.map((a) => a.Z));
  const ready = molecule.atoms.every((a) => records.has(a.Z));

  const infoOf = useMemo(() => {
    const cache = new Map<number, AtomInfo>();
    for (const [z, r] of records) cache.set(z, atomInfo(r));
    return (Z: number) => cache.get(Z);
  }, [records]);

  // Accounting and the ledger are cheap and stay on the main thread; the geometry runs in a worker.
  const analysis = useMemo(() => {
    if (!ready || molecule.atoms.length === 0) return undefined;
    return { account: accountMolecule(molecule, infoOf), ledger: energyLedger(molecule, infoOf, ledgerTables(records)) };
  }, [ready, molecule, infoOf, records]);
  const geometry = useGeometry(molecule, analysis?.account.atoms, infoOf, records);

  const atomLabel = (id: string) => {
    const index = molecule.atoms.findIndex((a) => a.id === id);
    const atom = molecule.atoms[index];
    return atom ? `${records.get(atom.Z)?.symbol ?? "?"}${index + 1}` : "?";
  };
  const formula = ready ? molecularFormula(molecule, (Z) => records.get(Z)?.symbol ?? "?") : "…";
  // Show the previous geometry only while it still describes the same atoms.
  const shownGeometry = geometry.geometry && molecule.atoms.every((a) => geometry.geometry!.positions.has(a.id)) ? geometry.geometry : undefined;

  // Tier B: the computed geometry and orbitals apply only while the run describes this molecule.
  const current = runMatches(compute.run, molecule);
  const computedView = useComputedView(compute.run, current && service.online === true);
  const computed = computedView.view === "computed" && computedView.positions ? computedView.positions : undefined;
  const computedLabel = compute.run.result ? resultMethodLabel(compute.run.result, compute.run.request?.method) : undefined;

  return (
    <>
      <BuilderPanel state={state} act={act} records={records} ready={ready} infoOf={infoOf} showEnergy={showEnergy} onShowEnergy={setShowEnergy} />
      <main className="viewport builder-view" aria-label={t("panel.viewport")}>
        <div className="row spread">
          <p className="tier-note">{t("builder.tierNote")}</p>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={showGlyphs} onChange={(e) => setShowGlyphs(e.target.checked)} />
              {t("builder.showGlyphs")}
            </label>
            <MoleculeExport
              molecule={molecule}
              formula={formula}
              records={records}
              account={analysis?.account}
              ledger={analysis?.ledger}
              geometry={geometry.computing ? undefined : shownGeometry}
              run={compute.run}
              current={current}
              serviceOnline={service.online}
              caveat={state.caveat}
            />
          </div>
        </div>
        {loadError && (
          <p className="warning" role="alert">
            {t("app.loadError", { error: loadError })}{" "}
            <button type="button" onClick={retry}>
              {t("builder.retry")}
            </button>
          </p>
        )}
        {geometry.error && (
          <p className="warning" role="alert">
            {t("builder.geometryError", { error: geometry.error })}
          </p>
        )}
        <div className={showGlyphs ? "views builder-split" : "views"}>
          {/* The viewer draws the computed geometry and MO isosurface; a failure there must not unmount the app. */}
          <ErrorBoundary resetKey={compute.run.jobId}>
            <MoleculeViewer
            molecule={molecule}
            geometry={computed ? { positions: computed, electronDomains: [] } : shownGeometry}
            computing={geometry.computing}
            records={records}
            selected={state.selected}
            ledger={computed ? undefined : analysis?.ledger}
            showEnergy={showEnergy}
            orbital={computedView.mesh}
            moleculeEnergyKJ={computed ? compute.run.result?.ledger?.total_kJ : undefined}
            computedLabel={computed ? computedLabel : undefined}
            onAtomClick={(id) => act({ type: "click-atom", id })}
            onDropElement={(Z) => act({ type: "add-atom", Z })}
            />
          </ErrorBoundary>
          {showGlyphs && analysis && <AtomGlyphs atoms={analysis.account.atoms} atomLabel={atomLabel} />}
        </div>
        <ErrorBoundary resetKey={compute.run.jobId}>
          <ComputePanel
            service={service}
            molecule={molecule}
            account={analysis?.account}
            records={records}
            positions={geometry.computing ? undefined : shownGeometry?.positions}
            compute={compute}
            view={computedView}
            current={current}
          />
        </ErrorBoundary>
      </main>
      <MoleculeInfo
        molecule={molecule}
        formula={formula}
        account={analysis?.account}
        geometry={shownGeometry}
        ledger={analysis?.ledger}
        hasBondEnergies={hasBondEnergies}
        caveat={state.caveat}
        atomLabel={atomLabel}
      />
    </>
  );
}
