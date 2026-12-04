// Method selection and labels shared by the builder and the element view (ADR 0007).
import { useTranslation } from "react-i18next";
import { COMPUTE_ENABLED, projectUrl, SERVE_COMMAND } from "../../compute/client.js";
import { methodProblem } from "../../compute/request.js";
import { recheckService } from "../../compute/service.js";
import type { MethodInfo } from "../../compute/types.js";

/** Text of a citation or validation item, which the service may send as a string or a record. */
export function describe(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    // The service sends citations as {key, text, …}.
    const text = typeof v.text === "string" ? v.text : typeof v.citation === "string" ? v.citation : undefined;
    if (text !== undefined) return text + (typeof v.doi === "string" && !text.includes(v.doi) ? ` doi:${v.doi}` : "");
    return Object.entries(v)
      .map(([k, x]) => `${k}: ${describe(x)}`)
      .join("; ");
  }
  return "";
}

export function ServiceOffline({ online }: { online: boolean | undefined }) {
  const { t } = useTranslation();
  if (!COMPUTE_ENABLED) return <SharedCopyNote />;
  if (online === undefined) return <p className="note">{t("compute.checking")}</p>;
  return (
    <div className="service-offline">
      <p className="note">{t("compute.offline")}</p>
      <code>{SERVE_COMMAND}</code>
      <button type="button" onClick={recheckService}>
        {t("compute.recheck")}
      </button>
    </div>
  );
}

/** Shown instead of the offline note in a shared copy, where calculations are never available. */
export function SharedCopyNote({ url = projectUrl() }: { url?: string | undefined }) {
  const { t } = useTranslation();
  return (
    <div className="service-offline">
      <p className="note">{t("compute.shared.intro")}</p>
      <ul>
        <li>{t("compute.shared.ownComputer")}</li>
        <li>{t("compute.shared.ownAssistant")}</li>
      </ul>
      {url && (
        <p>
          <a href={url} target="_blank" rel="noreferrer">
            {t("compute.shared.projectLink")}
          </a>
        </p>
      )}
    </div>
  );
}

export function MethodSelect({
  methods,
  value,
  onChange,
  zs,
  disabled,
  id = "compute-method",
}: {
  methods: readonly MethodInfo[];
  value: string;
  onChange: (id: string) => void;
  zs: readonly number[];
  disabled?: boolean;
  id?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="row">
      <label htmlFor={id}>{t("compute.method")}</label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {methods.length === 0 && <option value={value}>{value}</option>}
        {methods.map((m) => {
          const problem = methodProblem(m, zs);
          const reason = problem ? t(`compute.methodProblem.${problem.reason}`, { detail: problem.detail ?? "" }) : "";
          return (
            <option key={m.id} value={m.id} disabled={problem !== undefined}>
              {problem ? t("compute.methodUnavailable", { label: m.label, tier: m.tier, reason }) : t("compute.methodOption", { label: m.label, tier: m.tier })}
            </option>
          );
        })}
      </select>
    </div>
  );
}

/** Method label, tier, validation summary and citations as reported by GET /methods. */
export function MethodSummary({ method }: { method: MethodInfo | undefined }) {
  const { t } = useTranslation();
  if (!method) return null;
  const validation = method.validation;
  const items = Array.isArray(validation)
    ? validation.map(describe)
    : validation && typeof validation === "object"
      ? Object.entries(validation as Record<string, unknown>).map(([k, v]) => `${k}: ${describe(v)}`)
      : validation !== undefined && validation !== null
        ? [describe(validation)]
        : [];
  return (
    <details className="method-summary">
      <summary>{t("compute.methodSummary", { label: method.label, tier: method.tier })}</summary>
      {method.description && <p lang="en">{method.description}</p>}
      <h4>{t("compute.validation")}</h4>
      {items.length > 0 ? (
        <ul lang="en">
          {items.map((x, i) => (
            <li key={i}>{x}</li>
          ))}
        </ul>
      ) : (
        <p className="note">{t("compute.noValidation")}</p>
      )}
      {method.citations.length > 0 && (
        <>
          <h4>{t("compute.citations")}</h4>
          <ul className="sources" lang="en">
            {method.citations.map((c, i) => (
              <li key={i}>{describe(c)}</li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}
