// Builder section "Computation (Tier B)" (SPEC §4.4–4.6, ADR 0007): method, tasks, run / cancel,
// progress, and the results (status, MO diagram, computed ledger, stability report).
import type { ElementRecord, Molecule, MoleculeAccount } from "@quantumblocks/core";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { prepareMoDiagram } from "../../compute/mo.js";
import { buildMoleculeRequest, DEFAULT_METHOD, methodProblem } from "../../compute/request.js";
import { resultMethodLabel, withTier } from "../../compute/result.js";
import type { ServiceState } from "../../compute/service.js";
import { HARTREE_KJ_MOL, type MethodInfo, type Vec3 } from "../../compute/types.js";
import { KNOWN_STAGES, latestProgress, useElapsed, type useCompute } from "../../compute/useCompute.js";
import type { RunContext, useComputedView } from "../../compute/useComputedView.js";
import { ComputedLedger } from "./ComputedLedger.js";
import { ErrorBoundary } from "./ErrorBoundary.js";
import { MoDiagram } from "./MoDiagram.js";
import { MethodSelect, MethodSummary, ServiceOffline } from "./MethodInfo.js";
import { BarrierReport } from "./BarrierReport.js";
import { StabilityReport } from "./StabilityReport.js";

export interface ComputePanelProps {
  readonly service: ServiceState;
  readonly molecule: Molecule;
  readonly account: MoleculeAccount | undefined;
  readonly records: ReadonlyMap<number, ElementRecord>;
  /** VSEPR positions in Å by atom id. */
  readonly positions: ReadonlyMap<string, Vec3> | undefined;
  readonly compute: ReturnType<typeof useCompute<RunContext>>;
  readonly view: ReturnType<typeof useComputedView>;
  /** The finished run still describes the molecule in the builder. */
  readonly current: boolean;
}

function seconds(value: number | undefined): string {
  return value === undefined ? "—" : value < 60 ? value.toFixed(0) : `${Math.floor(value / 60)}:${String(Math.floor(value % 60)).padStart(2, "0")}`;
}

export function ComputePanel(props: ComputePanelProps) {
  const { t } = useTranslation();
  const { service, molecule, account, records, compute, view } = props;
  const { run } = compute;
  const [methodId, setMethodId] = useState(DEFAULT_METHOD);
  const [optimize, setOptimize] = useState(true);
  const [frequencies, setFrequencies] = useState(false);
  const [showAll, setShowAll] = useState(false);
  /** "plain" calculation, or a barrier search (ADR 0010) from a guess or along a mode. */
  const [runKind, setRunKind] = useState<"plain" | "guess" | "mode">("plain");
  const [modeIndex, setModeIndex] = useState(0);

  const zs = molecule.atoms.map((a) => a.Z);
  const method: MethodInfo | undefined = service.methods.find((m) => m.id === methodId);
  const problem = methodProblem(method, zs);
  const saddle = runKind === "plain" ? undefined : { start: runKind, mode: runKind === "mode" ? modeIndex : 0 };
  const built = buildMoleculeRequest({ molecule, positions: props.positions, account, records, method: methodId, tasks: { optimize, frequencies }, ...(saddle ? { saddle } : {}) });
  const busy = run.phase === "submitting" || run.phase === "queued" || run.phase === "running";
  const elapsed = useElapsed(run.startedAt, run.finishedAt, busy);
  const progress = latestProgress(run.events);
  const result = run.result;
  // Placeholder results (cancelled, timeout, crash) carry no method section: fall back to the request.
  const resultMethodId = result?.method?.id ?? run.request?.method;
  const resultMethod = result ? (service.methods.find((m) => m.id === resultMethodId) ?? method) : undefined;
  const methodLabel = resultMethodLabel(result, resultMethod?.label ?? resultMethodId ?? "");

  const stageName = (stage: string) =>
    (KNOWN_STAGES as readonly string[]).includes(stage) ? t(`compute.stageName.${stage}`) : stage;

  const diagram = useMemo(
    () => (result?.orbitals?.channels.length ? prepareMoDiagram(result.orbitals) : undefined),
    [result],
  );

  if (service.online !== true) {
    return (
      <section className="compute-panel" aria-labelledby="compute-title">
        <h2 id="compute-title">{t("compute.title")}</h2>
        <ServiceOffline online={service.online} />
      </section>
    );
  }

  const run_ = () => {
    if (built.ok) compute.start(built.request, { molecule, atomIds: built.atomIds });
  };

  return (
    <section className="compute-panel" aria-labelledby="compute-title">
      <h2 id="compute-title">{t("compute.title")}</h2>
      <div className="compute-controls">
        <MethodSelect methods={service.methods} value={methodId} onChange={setMethodId} zs={zs} disabled={busy} />
        <fieldset className="choice">
          <legend>{t("compute.runKind")}</legend>
          {(["plain", "guess", "mode"] as const).map((kind) => (
            <label key={kind}>
              <input type="radio" name="compute-run-kind" checked={runKind === kind} disabled={busy || (kind !== "plain" && molecule.atoms.length < 2)} onChange={() => setRunKind(kind)} />
              {t(`compute.runKindOption.${kind}`)}
            </label>
          ))}
          {runKind === "mode" && (
            <label>
              {t("compute.modeIndex")}{" "}
              <input type="number" min={0} step={1} value={modeIndex} disabled={busy} onChange={(e) => setModeIndex(Math.max(0, Math.floor(Number(e.target.value) || 0)))} style={{ width: "4em" }} />
            </label>
          )}
          {runKind !== "plain" && <p className="note">{t("compute.saddleNote")}</p>}
        </fieldset>
        <fieldset className="choice" disabled={runKind !== "plain"}>
          <legend>{t("compute.tasks")}</legend>
          <label>
            <input type="checkbox" checked disabled />
            {t("compute.taskSinglePoint")}
          </label>
          <label>
            <input type="checkbox" checked={optimize} disabled={busy} onChange={(e) => setOptimize(e.target.checked)} />
            {t("compute.taskOptimize")}
          </label>
          <label>
            <input type="checkbox" checked={frequencies} disabled={busy} onChange={(e) => setFrequencies(e.target.checked)} />
            {t("compute.taskFrequencies")}
          </label>
        </fieldset>
        <div className="row wrap">
          <button type="button" className="primary" onClick={run_} disabled={busy || !built.ok || problem !== undefined}>
            {t("compute.run")}
          </button>
          <button type="button" onClick={compute.cancel} disabled={!busy || run.cancelling}>
            {run.cancelling ? t("compute.cancelling") : t("compute.cancel")}
          </button>
          {elapsed !== undefined && <span className="muted">{t("compute.elapsed", { time: seconds(elapsed) })}</span>}
        </div>
        {!built.ok && molecule.atoms.length > 0 && <p className="note">{t(`compute.cannotRun.${built.problem}`)}</p>}
        {problem && <p className="note">{t(`compute.methodProblem.${problem.reason}`, { detail: problem.detail ?? "" })}</p>}
        <p className="note">{t("compute.inputNote")}</p>
      </div>

      <div role="status" aria-live="polite" className="compute-progress">
        {busy && (
          <p>
            {t(`compute.phase.${run.phase}`)}
            {progress.stage ? ` · ${t("compute.stage", { stage: stageName(progress.stage) })}` : ""}
          </p>
        )}
        {!busy && run.phase === "finished" && (
          <p>{result ? t("compute.finished", { status: t(`compute.status.${result.status}`, { defaultValue: result.status }) }) : t("compute.finishedNoResult", { state: run.finalState ?? "" })}</p>
        )}
        {run.phase === "error" && (
          <p className="warning" role="alert">
            {t("compute.requestError", { error: run.error ?? "" })}
          </p>
        )}
      </div>
      {busy && (
        <p className="muted compute-detail">
          {progress.optimizeStep !== undefined && <span>{t("compute.optimizeStep", { step: progress.optimizeStep })} · </span>}
          {progress.step !== undefined && progress.stage !== "optimize" && <span>{t("compute.step", { step: progress.step })} · </span>}
          {progress.energy !== undefined && <span>{t("compute.energy", { energy: progress.energy.toFixed(8), method: withTier(method?.label ?? methodId, method?.tier) })}</span>}
        </p>
      )}

      {run.phase === "finished" && run.error && <p className="warning">{t("compute.serviceError", { error: run.error })}</p>}

      {result && (
        <div className="compute-results">
          <p className="tier-note">{t("compute.resultTag", { method: methodLabel })}</p>
          {!props.current && <p className="warning">{t("compute.stale")}</p>}
          {result.messages.length > 0 && (
            <details open={result.status !== "ok"}>
              <summary>{t("compute.messages", { count: result.messages.length })}</summary>
              <ul className="compute-messages" lang="en">
                {result.messages.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </details>
          )}

          <fieldset className="choice" disabled={!view.canShowComputed}>
            <legend>{t("compute.geometry")}</legend>
            <label>
              <input type="radio" name="compute-geometry" checked={view.view === "vsepr"} onChange={() => view.setView("vsepr")} />
              {t("compute.geometryVsepr")}
            </label>
            <label>
              <input type="radio" name="compute-geometry" checked={view.view === "computed"} onChange={() => view.setView("computed")} />
              {t("compute.geometryComputed")}
            </label>
          </fieldset>
          {result.geometry && (
            <p className="note">
              {result.geometry.optimized
                ? t(result.geometry.converged ? "compute.optimizedConverged" : "compute.optimizedNotConverged", { steps: result.geometry.steps })
                : t("compute.notOptimized")}
            </p>
          )}
          {result.scf && <p className="note">{t("compute.scfEnergy", { energy: result.scf.energy_hartree.toFixed(8), method: methodLabel })}</p>}

          {diagram && (
            <section aria-labelledby="mo-title">
              <h3 id="mo-title">{t("compute.mo.title")}</h3>
              <p className="note">{t("compute.methodTag", { method: methodLabel })}</p>
              {/* xTB results and unconverged SCF keep no wavefunction: no orbital surfaces (GPT review, Phase 4). */}
              <p className="note">{run.hasWavefunction === false ? t("compute.mo.noSurface") : t("compute.mo.hint")}</p>
              <ErrorBoundary resetKey={diagram}>
                <MoDiagram diagram={diagram} selected={view.selected} onSelect={run.hasWavefunction === false ? undefined : view.select} showAll={showAll} onShowAll={setShowAll} />
              </ErrorBoundary>
              {view.selected && (
                <div className="row wrap">
                  <button type="button" onClick={() => view.select(undefined)}>
                    {t("compute.mo.clear")}
                  </button>
                </div>
              )}
              <p className="note" aria-live="polite">
                {view.meshLoading ? t("compute.mo.loadingSurface") : view.meshError ? t("compute.mo.surfaceError", { error: view.meshError }) : view.selected ? t("compute.mo.surfaceNote") : ""}
              </p>
            </section>
          )}

          {result.ledger && <ComputedLedger ledger={result.ledger} methodLabel={methodLabel} charge={run.request?.molecule.charge ?? 0} />}
          {result.barrier && <BarrierReport barrier={result.barrier} methodLabel={methodLabel} />}
          <StabilityReport result={result} methodLabel={methodLabel} />
          {result.frequencies && (
            <details>
              <summary>{t("compute.frequencies", { count: result.frequencies.wavenumbers_cm1.length })}</summary>
              <p className="note">{t("compute.frequenciesNote")}</p>
              <p className="frequency-list">
                {result.frequencies.wavenumbers_cm1.map((w) => (w < 0 ? `${Math.abs(w).toFixed(0)}i` : w.toFixed(0))).join(", ")} cm⁻¹
              </p>
              <p className="note">{t("compute.zpe", { zpe: (result.frequencies.zpe_hartree * HARTREE_KJ_MOL).toFixed(1) })}</p>
            </details>
          )}
          <MethodSummary method={resultMethod} />
          {result.timing_s && Object.keys(result.timing_s).length > 0 && (
            <p className="note">
              {t("compute.timing")}{" "}
              {Object.entries(result.timing_s)
                .map(([k, v]) => `${k} ${v.toFixed(1)} s`)
                .join(" · ")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
