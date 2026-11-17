// "Export (bundle for AI)" button and dialog (SPEC §4.7, ADR 0008), shared by the element view and
// the builder. The caller builds the bundle; this component holds the choices and the messages.
import type { BundleFormat } from "@quantumblocks/core";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  availableFormats,
  COMPUTE_ONLY_FORMATS,
  effectiveFormats,
  formatsFor,
  requestFileName,
  zipFileName,
  type ComputeFileProblem,
  type ExportKind,
  type GeometryChoice,
  type Packaging,
} from "../../export/plan.js";

export type ExportPhase = "fetching" | "building" | "saving";

export interface ExportChoice {
  readonly formats: readonly BundleFormat[];
  readonly packaging: Packaging;
  readonly geometry: GeometryChoice;
  readonly signal: AbortSignal;
  readonly onPhase: (phase: ExportPhase) => void;
}

export interface ExportOutcome {
  readonly bundleId: string;
  /** Names of the saved files (one ZIP, or the bundle files). */
  readonly saved: readonly string[];
  readonly problems: readonly ComputeFileProblem[];
}

type Status =
  | { readonly state: "idle" }
  | { readonly state: "working"; readonly phase: ExportPhase }
  | { readonly state: "done"; readonly outcome: ExportOutcome }
  | { readonly state: "error"; readonly message: string };

export function ExportDialog(props: {
  kind: ExportKind;
  /** Bundle id (file name stem); undefined while there is nothing to export. */
  bundleId: string | undefined;
  /** Shown instead of the download button while bundleId is undefined. */
  notReady?: string;
  /** A finished compute job exists for this molecule (cube and Molden files come from it). */
  hasComputeJob?: boolean;
  /** Compute service state; undefined = still checking. */
  serviceOnline?: boolean | undefined;
  /** Molecule only: whether computed coordinates exist, and the method that produced them. */
  computedGeometry?: { readonly available: boolean; readonly method: string | undefined };
  /** Notes specific to the bundle (e.g. which orbitals the 3D files hold). */
  children?: ReactNode;
  onExport: (choice: ExportChoice) => Promise<ExportOutcome>;
}) {
  const { t } = useTranslation();
  const { kind, bundleId, hasComputeJob = false } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const running = useRef<AbortController | undefined>(undefined);
  const titleId = useId();
  const [chosen, setChosen] = useState<ReadonlySet<BundleFormat>>(() => new Set(formatsFor(kind)));
  const [packaging, setPackaging] = useState<Packaging>("zip");
  const [geometryChoice, setGeometryChoice] = useState<GeometryChoice>("computed");
  const [status, setStatus] = useState<Status>({ state: "idle" });

  const available = new Set(availableFormats(kind, hasComputeJob));
  const formats = effectiveFormats(kind, chosen, hasComputeJob);
  const computedAvailable = props.computedGeometry?.available === true;
  const geometry: GeometryChoice = computedAvailable ? geometryChoice : "builder";
  const working = status.state === "working";

  // A running export stops when the dialog closes or the component goes away.
  useEffect(() => () => running.current?.abort(), []);

  const open = () => {
    setStatus({ state: "idle" });
    dialog.current?.showModal();
  };
  const onClose = () => {
    running.current?.abort();
    running.current = undefined;
  };

  const toggle = (format: BundleFormat, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(format);
    else next.delete(format);
    setChosen(next);
  };

  const start = async () => {
    if (!bundleId || formats.length === 0 || working) return;
    const controller = new AbortController();
    running.current?.abort();
    running.current = controller;
    setStatus({ state: "working", phase: "building" });
    try {
      const outcome = await props.onExport({
        formats,
        packaging,
        geometry,
        signal: controller.signal,
        onPhase: (phase) => !controller.signal.aborted && setStatus({ state: "working", phase }),
      });
      if (!controller.signal.aborted) setStatus({ state: "done", outcome });
    } catch (error) {
      if (!controller.signal.aborted) setStatus({ state: "error", message: error instanceof Error ? error.message : String(error) });
    } finally {
      if (running.current === controller) running.current = undefined;
    }
  };

  const problemText = (problem: ComputeFileProblem, id: string) =>
    problem.kind === "offline"
      ? t("export.offlineSkipped")
      : t("export.fileFailed", { file: requestFileName(id, problem.request), error: problem.detail });

  return (
    <>
      <button type="button" className="export-open" aria-haspopup="dialog" onClick={open}>
        {t("export.open")}
      </button>
      <dialog ref={dialog} className="export-dialog" aria-labelledby={titleId} onClose={onClose}>
        <form method="dialog" className="export-form" onSubmit={(e) => e.preventDefault()}>
          <h2 id={titleId}>{t("export.title")}</h2>
          <p className="note">{t("export.intro")}</p>

          <fieldset disabled={working}>
            <legend>{t("export.formats")}</legend>
            <p className="note">{t("export.readmeAlways")}</p>
            {formatsFor(kind).map((format) => {
              const enabled = available.has(format);
              return (
                <label key={format} className="check">
                  <input type="checkbox" checked={enabled && chosen.has(format)} disabled={!enabled} onChange={(e) => toggle(format, e.target.checked)} />
                  {t(`export.format.${kind}.${format}`)}
                  {!enabled && COMPUTE_ONLY_FORMATS.has(format) && <span className="muted">{t("export.needsCompute")}</span>}
                </label>
              );
            })}
          </fieldset>

          {kind === "molecule" && (
            <fieldset disabled={working}>
              <legend>{t("export.geometry")}</legend>
              <label className="check">
                <input type="radio" name={`${titleId}-geometry`} checked={geometry === "builder"} onChange={() => setGeometryChoice("builder")} />
                {t("export.geometryBuilder")}
              </label>
              <label className="check">
                <input
                  type="radio"
                  name={`${titleId}-geometry`}
                  checked={geometry === "computed"}
                  disabled={!computedAvailable}
                  onChange={() => setGeometryChoice("computed")}
                />
                {computedAvailable ? t("export.geometryComputed", { method: props.computedGeometry?.method ?? "" }) : t("export.geometryComputedNone")}
              </label>
            </fieldset>
          )}

          <fieldset disabled={working}>
            <legend>{t("export.packaging")}</legend>
            <label className="check">
              <input type="radio" name={`${titleId}-packaging`} checked={packaging === "zip"} onChange={() => setPackaging("zip")} />
              {t("export.zip", { name: zipFileName(bundleId ?? "…") })}
            </label>
            <label className="check">
              <input type="radio" name={`${titleId}-packaging`} checked={packaging === "files"} onChange={() => setPackaging("files")} />
              {t("export.files")}
            </label>
            {packaging === "files" && <p className="note">{t("export.filesNote")}</p>}
          </fieldset>

          {props.children}
          {kind === "molecule" && hasComputeJob && props.serviceOnline === false && (formats.includes("cube") || formats.includes("molden")) && (
            <p className="warning">{t("export.offlineBefore")}</p>
          )}

          <div className="export-status" aria-live="polite">
            {!bundleId && props.notReady && <p className="note">{props.notReady}</p>}
            {bundleId && formats.length === 0 && <p className="note">{t("export.noFormats")}</p>}
            {status.state === "working" && <p>{t(`export.phase.${status.phase}`)}</p>}
            {status.state === "done" && (
              <>
                <p>
                  {status.outcome.saved.length === 1
                    ? t("export.savedOne", { name: status.outcome.saved[0] })
                    : t("export.savedMany", { count: status.outcome.saved.length })}
                </p>
                {status.outcome.problems.map((problem, i) => (
                  <p key={i} className="warning">
                    {problemText(problem, status.outcome.bundleId)}
                  </p>
                ))}
              </>
            )}
          </div>
          {status.state === "error" && (
            <p className="warning" role="alert">
              {t("export.error", { error: status.message })}
            </p>
          )}

          <div className="row export-actions">
            <button type="button" className="primary" disabled={!bundleId || formats.length === 0 || working} onClick={() => void start()}>
              {t("export.download")}
            </button>
            <button type="button" onClick={() => dialog.current?.close()}>
              {working ? t("export.cancel") : t("export.close")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
