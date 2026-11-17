// Element bundle export (ADR 0008): README, JSON, GLB, Tier A cube files, glyph SVGs, formulas.json.
import type { ElementRecord } from "@quantumblocks/core";
import { useTranslation } from "react-i18next";
import { exportSources } from "../../export/sources.js";
import { downloadFiles } from "../../export/plan.js";
import { buildBundle, saveFiles } from "../../export/run.js";
import { ExportDialog, type ExportChoice, type ExportOutcome } from "./ExportDialog.js";

export function ElementExport({
  element,
  orbitals,
  fraction,
}: {
  element: ElementRecord;
  /** Orbitals shown in the viewer; the GLB and cube files hold these (none = the valence orbitals). */
  orbitals: readonly string[];
  /** Enclosed probability of the shown isosurfaces. */
  fraction: number;
}) {
  const { t } = useTranslation();
  const valence = new Set(element.glyph.valence_subshells);
  const exported = orbitals.length > 0 ? orbitals : element.orbitals.filter((o) => valence.has(o.subshell)).map((o) => o.label);

  const onExport = async ({ formats, packaging, signal, onPhase }: ExportChoice): Promise<ExportOutcome> => {
    onPhase("building");
    const bundle = await buildBundle(
      { kind: "element", element, options: { formats, fraction, sources: exportSources, ...(orbitals.length > 0 ? { orbitals } : {}) } },
      signal,
    );
    onPhase("saving");
    const files = downloadFiles(bundle, packaging);
    await saveFiles(files, signal);
    return { bundleId: bundle.id, saved: files.map((f) => f.name), problems: [] };
  };

  return (
    <ExportDialog kind="element" bundleId={element.symbol} onExport={onExport}>
      <p className="note">{t("export.elementOrbitals", { labels: exported.join(", "), percent: Math.round(fraction * 100) })}</p>
    </ExportDialog>
  );
}
