// Tier A / Tier B switch for the element view's orbital panel (ADR 0007, "Tier B atomic orbitals").
import { useTranslation } from "react-i18next";
import { withTier } from "../../compute/result.js";
import type { ServiceState } from "../../compute/service.js";
import { MethodSelect, MethodSummary, ServiceOffline } from "./MethodInfo.js";

export type OrbitalTier = "A" | "B";

export interface TierBControls {
  readonly service: ServiceState;
  readonly tier: OrbitalTier;
  readonly onTier: (tier: OrbitalTier) => void;
  readonly method: string;
  readonly onMethod: (method: string) => void;
  readonly Z: number;
  /** Atom job state and mapping notes for the status line. */
  readonly phase: "idle" | "running" | "done" | "error";
  readonly error: string | undefined;
  readonly unmatched: readonly string[];
  /** Visible labels matched to a virtual (unoccupied) Tier B orbital. */
  readonly virtual: readonly string[];
  /** Why the selected method cannot compute this element (no job is submitted), already translated. */
  readonly unsupported: string | undefined;
}

export function TierBToggle(props: TierBControls) {
  const { t } = useTranslation();
  const { service } = props;
  if (service.online !== true) {
    return (
      <section className="tier-toggle" aria-label={t("compute.tierB.section")}>
        <h2>{t("compute.tierB.section")}</h2>
        <ServiceOffline online={service.online} />
      </section>
    );
  }
  const method = service.methods.find((m) => m.id === props.method);
  return (
    <section className="tier-toggle" aria-label={t("compute.tierB.section")}>
      <h2>{t("compute.tierB.section")}</h2>
      <fieldset className="choice">
        <legend>{t("compute.tierB.tier")}</legend>
        <label>
          <input type="radio" name="orbital-tier" checked={props.tier === "A"} onChange={() => props.onTier("A")} />
          {t("compute.tierB.tierA")}
        </label>
        <label>
          <input type="radio" name="orbital-tier" checked={props.tier === "B"} onChange={() => props.onTier("B")} />
          {t("compute.tierB.tierB")}
        </label>
      </fieldset>
      {props.tier === "B" && (
        <>
          <MethodSelect id="tier-b-method" methods={service.methods} value={props.method} onChange={props.onMethod} zs={[props.Z]} />
          <p className={props.unsupported || props.phase === "error" ? "warning" : "note"} role="status" aria-live="polite">
            {props.unsupported
              ? t("compute.tierB.unsupported", { reason: props.unsupported })
              : props.phase === "running"
                ? t("compute.tierB.running")
                : props.phase === "error"
                  ? t("compute.tierB.error", { error: props.error ?? "" })
                  : props.phase === "done"
                    ? t("compute.tierB.ready", { method: withTier(method?.label ?? props.method, method?.tier) })
                    : ""}
          </p>
          {props.unmatched.length > 0 && props.phase === "done" && <p className="note">{t("compute.tierB.unmatched", { labels: props.unmatched.join(", ") })}</p>}
          {props.virtual.length > 0 && props.phase === "done" && <p className="warning">{t("compute.tierB.virtual", { labels: props.virtual.join(", ") })}</p>}
          <MethodSummary method={method} />
        </>
      )}
    </section>
  );
}
