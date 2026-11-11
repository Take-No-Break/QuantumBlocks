// Computed energy ledger (ADR 0007): free ground-state atoms → the molecule as computed.
import { useTranslation } from "react-i18next";
import { HARTREE_KJ_MOL, type ComputeResult } from "../../compute/types.js";

/** Closure tolerance from ADR 0007, kJ/mol. */
export const CLOSURE_TOLERANCE_KJ = 1e-6;

const KNOWN_ENTRIES = new Set(["electronic", "zero-point", "thermal-298"]);

export function kJ(value: number, digits = 1): string {
  const text = Math.abs(value).toFixed(digits);
  return Number(text) === 0 ? text : `${value < 0 ? "−" : "+"}${text}`;
}

export function ComputedLedger({ ledger, methodLabel, charge }: { ledger: NonNullable<ComputeResult["ledger"]>; methodLabel: string; charge: number }) {
  const { t } = useTranslation();
  const closed = Math.abs(ledger.closure_error_kJ) <= CLOSURE_TOLERANCE_KJ;
  return (
    <section className="computed-ledger" aria-labelledby="computed-ledger-title">
      <h3 id="computed-ledger-title">{t("compute.ledger.title")}</h3>
      <p className="note">{t("compute.ledger.process")}</p>
      <div className="table-scroll">
        <table>
          <caption className="note">{t("compute.methodTag", { method: methodLabel })}</caption>
          <thead>
            <tr>
              <th scope="col">{t("compute.ledger.entry")}</th>
              <th scope="col">{t("compute.ledger.value")}</th>
            </tr>
          </thead>
          <tbody>
            {ledger.entries.map((e, i) => (
              <tr key={i}>
                <th scope="row">
                  {KNOWN_ENTRIES.has(e.kind) ? t(`compute.ledger.kind.${e.kind}`) : <span lang="en">{e.kind}</span>}
                  {/* The service words the details in English (ADR 0007); they are shown as sent. */}
                  {e.detail && (
                    <span className="note block" lang="en">
                      {e.detail}
                    </span>
                  )}
                </th>
                <td className="number">{kJ(e.value_kJ)}</td>
              </tr>
            ))}
            <tr className="total">
              <th scope="row">{t("compute.ledger.total")}</th>
              <td className="number">{kJ(ledger.total_kJ)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className={closed ? "check-ok" : "warning"}>
        {closed ? "✓ " : "✗ "}
        {t(closed ? "compute.ledger.closureOk" : "compute.ledger.closureFail", { error: ledger.closure_error_kJ.toExponential(1), tolerance: "1e-6" })}
      </p>
      <p className="note">{t("compute.ledger.noBondSplit")}</p>
      {charge !== 0 && <p className="note">{t("compute.ledger.charged")}</p>}
      {ledger.atoms.length > 0 && (
        <details>
          <summary>{t("compute.ledger.atoms")}</summary>
          <table>
            <thead>
              <tr>
                <th scope="col">{t("compute.ledger.atom")}</th>
                <th scope="col">{t("compute.ledger.multiplicity")}</th>
                <th scope="col">{t("compute.ledger.energy")}</th>
              </tr>
            </thead>
            <tbody>
              {ledger.atoms.map((a, i) => (
                // One row per atom of the molecule, so symbols repeat (H, H in H₂O).
                <tr key={i}>
                  <td>{a.symbol}</td>
                  <td className="number">{a.multiplicity}</td>
                  <td className="number">{a.energy_hartree.toFixed(6)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="note">{t("compute.ledger.units", { factor: HARTREE_KJ_MOL.toFixed(4) })}</p>
        </details>
      )}
    </section>
  );
}
