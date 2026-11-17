// Barrier and lifetime section of a barrier-search result (SPEC §4.6 item 5, ADR 0010). The
// lifetime is only ever shown as an order-of-magnitude class, with the uncertainty warning.
import { useTranslation } from "react-i18next";
import type { BarrierResult, BarrierValues, LifetimeSummary } from "../../compute/types.js";

const KNOWN_BANDS = ["sub-millisecond", "milliseconds-to-seconds", "seconds-to-hours", "hours-to-years", "years-or-longer"];

function kj(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)} kJ/mol`;
}

function seconds(value: number): string {
  return value.toExponential(1).replace("e+", "e");
}

function Lifetime({ lifetime }: { lifetime: LifetimeSummary | null }) {
  const { t } = useTranslation();
  if (!lifetime?.class) return <>—</>;
  const band = KNOWN_BANDS.includes(lifetime.class.band) ? t(`compute.barrier.band.${lifetime.class.band}`) : lifetime.class.band;
  return (
    <>
      <strong>{band}</strong>
      {lifetime.class.decade !== null && <span className="muted"> (10^{lifetime.class.decade} s)</span>}
      {lifetime.half_life_range_s && (
        <span className="note block">
          {t("compute.barrier.range", { low: seconds(lifetime.half_life_range_s[0]), high: seconds(lifetime.half_life_range_s[1]), factor: lifetime.uncertainty_factor.toFixed(0) })}
        </span>
      )}
    </>
  );
}

function Values({ values }: { values: BarrierValues }) {
  const { t } = useTranslation();
  return (
    <dl className="facts">
      <dt>{t("compute.barrier.electronic")}</dt>
      <dd>{kj(values.electronic_kj_per_mol)}</dd>
      <dt>{t("compute.barrier.zpe")}</dt>
      <dd>{kj(values.electronic_zpe_kj_per_mol)}</dd>
      <dt>{t("compute.barrier.gibbs")}</dt>
      <dd>{kj(values.gibbs_kj_per_mol)}</dd>
      <dt>{t("compute.barrier.lifetime")}</dt>
      <dd>
        <Lifetime lifetime={values.lifetime} />
      </dd>
    </dl>
  );
}

export function BarrierReport({ barrier, methodLabel }: { barrier: BarrierResult; methodLabel: string }) {
  const { t } = useTranslation();
  const ts = barrier.transition_state;
  return (
    <section className="stability-report barrier-report" aria-labelledby="barrier-title">
      <h3 id="barrier-title">{t("compute.barrier.title")}</h3>
      <p className="note">{t("compute.methodTag", { method: methodLabel })}</p>
      <p className={barrier.verified ? "check-ok" : "check-bad"}>{barrier.verified ? `✓ ${t("compute.barrier.verified")}` : `✗ ${t("compute.barrier.notVerified")}`}</p>
      <dl className="facts">
        <dt>{t("compute.barrier.start")}</dt>
        <dd>
          {t(`compute.barrier.startKind.${barrier.start}`)}
          {barrier.followed_mode && ` · ${t("compute.barrier.followed", { index: barrier.followed_mode.index, wavenumber: barrier.followed_mode.wavenumber_cm1.toFixed(0) })}`}
        </dd>
        {ts && (
          <>
            <dt>{t("compute.barrier.saddle")}</dt>
            <dd>
              {ts.imaginary_wavenumber_cm1 !== null ? t("compute.barrier.imaginary", { value: Math.abs(ts.imaginary_wavenumber_cm1).toFixed(0), count: ts.imaginary_count }) : t("compute.barrier.noImaginary", { count: ts.imaginary_count })}
            </dd>
          </>
        )}
      </dl>
      <p className="note">{t("compute.barrier.geometryNote")}</p>

      {barrier.from_start && (
        <>
          <h4>{t("compute.barrier.fromStart")}</h4>
          <Values values={barrier.from_start} />
        </>
      )}
      {barrier.endpoints.map((e) => (
        <details key={e.side} open={!barrier.from_start}>
          <summary>
            {t("compute.barrier.side", { side: e.side })}
            {e.same_as_start ? ` · ${t("compute.barrier.sameAsStart")}` : ""}
            {e.bonds_only_here.length > 0 ? ` · ${t("compute.barrier.bondsHere", { bonds: e.bonds_only_here.join(", ") })}` : ""}
          </summary>
          {e.barrier ? <Values values={e.barrier} /> : <p className="note">{t("compute.barrier.noEndpoint")}</p>}
        </details>
      ))}
      <p className="warning" role="note">
        {t("compute.barrier.warning")}
      </p>
      {barrier.issues.length > 0 && (
        <ul className="issues" lang="en">
          {barrier.issues.map((issue, i) => (
            <li key={i}>{issue}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
