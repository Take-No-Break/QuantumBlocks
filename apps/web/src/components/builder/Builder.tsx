import { accountMolecule, energyLedger, molecularFormula, type AtomInfo } from "@quantumblocks/core";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { atomInfo, hasBondEnergies, ledgerTables, useRecords } from "../../builder/chemistry.js";
import { useGeometry } from "../../builder/useGeometry.js";
import type { BuilderAction, BuilderState } from "../../builder/useBuilder.js";
import { AtomGlyphs } from "./AtomGlyphs.js";
import { BuilderPanel } from "./BuilderPanel.js";
import { MoleculeInfo } from "./MoleculeInfo.js";
import { MoleculeViewer } from "./MoleculeViewer.js";

/** Builder mode (SPEC §4.4–4.5, §10 Phase 3). */
export default function Builder({ state, act }: { state: BuilderState; act: (action: BuilderAction) => void }) {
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

  return (
    <>
      <BuilderPanel state={state} act={act} records={records} ready={ready} infoOf={infoOf} showEnergy={showEnergy} onShowEnergy={setShowEnergy} />
      <main className="viewport builder-view" aria-label={t("panel.viewport")}>
        <div className="row spread">
          <p className="tier-note">{t("builder.tierNote")}</p>
          <label className="check">
            <input type="checkbox" checked={showGlyphs} onChange={(e) => setShowGlyphs(e.target.checked)} />
            {t("builder.showGlyphs")}
          </label>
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
          <MoleculeViewer
            molecule={molecule}
            geometry={shownGeometry}
            computing={geometry.computing}
            records={records}
            selected={state.selected}
            ledger={analysis?.ledger}
            showEnergy={showEnergy}
            onAtomClick={(id) => act({ type: "click-atom", id })}
            onDropElement={(Z) => act({ type: "add-atom", Z })}
          />
          {showGlyphs && analysis && <AtomGlyphs atoms={analysis.account.atoms} atomLabel={atomLabel} />}
        </div>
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
