// Molecule bundle export (ADR 0008): README, JSON, GLB, atom glyph SVGs, formulas.json, XYZ, SDF and,
// with a finished compute job, the Molden file and HOMO/LUMO cube files from the compute service.
import type { ElementRecord, EnergyLedger, Molecule, MoleculeAccount, MoleculeGeometry } from "@quantumblocks/core";
import { useTranslation } from "react-i18next";
import { computeBaseUrl } from "../../compute/client.js";
import { resultMethodLabel } from "../../compute/result.js";
import type { ComputeRun } from "../../compute/useCompute.js";
import type { RunContext } from "../../compute/useComputedView.js";
import i18n from "../../i18n.js";
import {
  alignedComputeResult,
  computeFileRequests,
  downloadFiles,
  fetchComputeFiles,
  hasComputedGeometry,
  moleculeBundleId,
  type ComputeSource,
} from "../../export/plan.js";
import { buildBundle, saveFiles } from "../../export/run.js";
import { exportSources } from "../../export/sources.js";
import { ExportDialog, type ExportChoice, type ExportOutcome } from "./ExportDialog.js";

export function MoleculeExport(props: {
  molecule: Molecule;
  formula: string;
  records: ReadonlyMap<number, ElementRecord>;
  account: MoleculeAccount | undefined;
  ledger: EnergyLedger | undefined;
  /** Builder (VSEPR) geometry; undefined while it is being computed. */
  geometry: MoleculeGeometry | undefined;
  /** Compute run; used only while it describes this molecule (`current`). */
  run: ComputeRun<RunContext>;
  current: boolean;
  serviceOnline: boolean | undefined;
  /** i18n key suffix of the template caveat (builder.caveat.*), if any. */
  caveat: string | undefined;
}) {
  const { t } = useTranslation();
  const { molecule, run } = props;
  const finished = props.current && run.phase === "finished" && run.result !== undefined && run.jobId !== undefined;
  const compute = finished ? alignedComputeResult(run.result, run.context?.atomIds, molecule.atoms.map((a) => a.id)) : undefined;
  const source: ComputeSource | undefined = finished && compute && run.result!.orbitals ? { jobId: run.jobId!, result: run.result! } : undefined;
  const methodLabel = run.result ? resultMethodLabel(run.result, run.request?.method) : undefined;
  const ready = molecule.atoms.length > 0 && props.account !== undefined && props.ledger !== undefined && props.geometry !== undefined;
  const charge = molecule.atoms.reduce((sum, a) => sum + a.charge, 0);
  const bundleId = ready ? moleculeBundleId(props.formula, charge) : undefined;

  const onExport = async ({ formats, packaging, geometry, signal, onPhase }: ExportChoice): Promise<ExportOutcome> => {
    if (!bundleId || !props.account || !props.ledger || !props.geometry) throw new Error("The molecule is not ready to export");
    onPhase("fetching");
    const files = await fetchComputeFiles(computeFileRequests(source, formats), {
      baseUrl: computeBaseUrl(),
      online: props.serviceOnline === true,
      methodLabel: methodLabel ?? "compute service",
      signal,
    });
    onPhase("building");
    const zs = new Set(molecule.atoms.map((a) => a.Z));
    const caveat = props.caveat ? i18n.getFixedT("en")(`builder.caveat.${props.caveat}`) : undefined;
    const bundle = await buildBundle(
      {
        kind: "molecule",
        input: {
          id: bundleId,
          title: props.formula,
          molecule,
          elements: [...props.records.values()].filter((r) => zs.has(r.Z)),
          account: props.account,
          geometry: props.geometry,
          ledger: props.ledger,
          ...(compute ? { compute } : {}),
          geometrySource: geometry === "computed" && hasComputedGeometry(compute) ? "computed" : "builder",
          ...(files.cubes.length > 0 ? { cubes: files.cubes } : {}),
          ...(files.molden !== undefined ? { molden: files.molden } : {}),
          ...(caveat ? { caveats: [caveat] } : {}),
        },
        options: { formats, sources: exportSources },
      },
      signal,
    );
    onPhase("saving");
    const downloads = downloadFiles(bundle, packaging);
    await saveFiles(downloads, signal);
    return { bundleId: bundle.id, saved: downloads.map((f) => f.name), problems: files.problems };
  };

  return (
    <ExportDialog
      kind="molecule"
      bundleId={bundleId}
      notReady={molecule.atoms.length === 0 ? t("export.emptyMolecule") : t("export.notReady")}
      hasComputeJob={source !== undefined}
      serviceOnline={props.serviceOnline}
      computedGeometry={{ available: hasComputedGeometry(compute), method: methodLabel }}
      onExport={onExport}
    >
      <p className="note">{source ? t("export.computeIncluded", { method: methodLabel ?? "" }) : t("export.noCompute")}</p>
    </ExportDialog>
  );
}
