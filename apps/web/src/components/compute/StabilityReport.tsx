// Stability report (ADR 0007): bound, survives optimization, minimum or saddle, gap, spin, warnings.
import { useTranslation } from "react-i18next";
import type { ComputeResult } from "../../compute/types.js";

/** ⟨S²⟩ − S(S+1) above this is flagged as strong spin contamination (ADR 0007). */
export const SPIN_CONTAMINATION = 0.1;

/** null means "not computed": shown neutrally, never as a negative result (GPT review, Phase 4). */
function YesNo({ value, yes, no }: { value: boolean | null; yes: string; no: string }) {
  const { t } = useTranslation();
  if (value === null) return <span className="muted">— {t("compute.stability.notComputed")}</span>;
  return <span className={value ? "check-ok" : "check-bad"}>{value ? `✓ ${yes}` : `✗ ${no}`}</span>;
}

export function StabilityReport({ result, methodLabel }: { result: ComputeResult; methodLabel: string }) {
  const { t } = useTranslation();
  const s = result.stability;
  const scf = result.scf;
  if (!s && !scf) return null;
  const contamination = scf && !scf.restricted ? scf.s2 - scf.s2_ideal : undefined;
  return (
    <section className="stability-report" aria-labelledby="stability-title">
      <h3 id="stability-title">{t("compute.stability.title")}</h3>
      <p className="note">{t("compute.methodTag", { method: methodLabel })}</p>
      <dl className="facts">
        {s && (
          <>
            <dt>{t("compute.stability.bound")}</dt>
            <dd>
              <YesNo value={s.bound} yes={t("compute.stability.boundYes")} no={t("compute.stability.boundNo")} />
            </dd>
            <dt>{t("compute.stability.survives")}</dt>
            <dd>
              <YesNo value={s.survives_optimization} yes={t("compute.stability.survivesYes")} no={t("compute.stability.survivesNo")} />
              {result.geometry && (
                <span className="note block">
                  {t("compute.stability.fragments", { before: result.geometry.fragments_initial, after: result.geometry.fragments_final })}
                </span>
              )}
            </dd>
            <dt>{t("compute.stability.stationary")}</dt>
            <dd>
              {s.minimum === "not-computed"
                ? t("compute.stability.notComputed")
                : s.minimum === "minimum"
                  ? `✓ ${t("compute.stability.minimum")}`
                  : `✗ ${t("compute.stability.saddle", { count: s.imaginary_count })}`}
            </dd>
            {s.gap_eV !== undefined && s.gap_eV !== null && (
              <>
                <dt>{t("compute.stability.gap")}</dt>
                <dd>{s.gap_eV.toFixed(2)} eV</dd>
              </>
            )}
          </>
        )}
        {scf && (
          <>
            <dt>{t("compute.stability.scf")}</dt>
            <dd>
              <YesNo value={scf.converged} yes={t("compute.stability.converged", { cycles: scf.cycles })} no={t("compute.stability.notConverged")} />
              {" · "}
              <YesNo value={scf.stable} yes={t("compute.stability.stable")} no={t("compute.stability.unstable")} />
            </dd>
            <dt>{t("compute.stability.spin")}</dt>
            <dd>
              {scf.restricted
                ? t("compute.stability.restricted")
                : t("compute.stability.s2", { s2: scf.s2.toFixed(4), ideal: scf.s2_ideal.toFixed(4) })}
              {contamination !== undefined && contamination > SPIN_CONTAMINATION && <span className="check-bad block">✗ {t("compute.stability.contaminated")}</span>}
            </dd>
          </>
        )}
      </dl>
      {s && s.warnings.length > 0 && (
        <>
          <h4>{t("compute.stability.warnings")}</h4>
          {/* The service words its warnings in English (ADR 0007); they are shown as sent. */}
          <ul className="issues" lang="en">
            {s.warnings.map((w, i) => (
              <li key={i} className="warning">
                ⚠ {w}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
