import { measuredAngles, type EnergyLedger, type Molecule, type MoleculeAccount, type MoleculeGeometry } from "@quantumblocks/core";
import { useTranslation } from "react-i18next";
import { citationFor } from "../../data.js";

function signed(n: number): string {
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0";
}

function kj(value: number | null): string {
  return value === null ? "—" : `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toFixed(0)}`;
}

export function MoleculeInfo(props: {
  molecule: Molecule;
  formula: string;
  account: MoleculeAccount | undefined;
  geometry: MoleculeGeometry | undefined;
  ledger: EnergyLedger | undefined;
  hasBondEnergies: boolean;
  /** Caveat of the loaded template, as an i18n key suffix. */
  caveat: string | undefined;
  atomLabel: (id: string) => string;
}) {
  const { t } = useTranslation();
  const { molecule, account, geometry, ledger, atomLabel } = props;

  if (molecule.atoms.length === 0) {
    return (
      <aside className="panel right" aria-label={t("builder.info")}>
        <h2>{t("builder.info")}</h2>
        <p className="note">{t("builder.emptyInfo")}</p>
      </aside>
    );
  }

  return (
    <aside className="panel right" aria-label={t("builder.info")}>
      <header className="element-header">
        <span className="big-symbol formula">{props.formula}</span>
      </header>
      {account && (
        <section>
          <dl className="facts">
            <dt>{t("builder.totalCharge")}</dt>
            <dd>{signed(account.charge)}</dd>
            <dt>{t("builder.valenceElectrons")}</dt>
            <dd>{account.totalValenceElectrons}</dd>
            <dt>{t("builder.unpairedTotal")}</dt>
            <dd>{account.unpairedElectrons}</dd>
            <dt>{t("builder.multiplicity")}</dt>
            <dd>
              {account.multiplicity} <span className="muted">({t(`builder.multiplicitySource.${account.multiplicitySource}`)})</span>
            </dd>
          </dl>
          {props.caveat && (
            <p className="warning" role="note">
              {t(`builder.caveat.${props.caveat}`)}
            </p>
          )}
          {account.issues.length > 0 && (
            <ul className="issues" role="note">
              {account.issues.map((issue, i) => (
                <li key={i} className="warning">
                  {t(`builder.issue.${issue.kind}`, {
                    atom: "atom" in issue ? atomLabel(issue.atom) : "",
                    requested: "requested" in issue ? issue.requested : "",
                    electrons: "electrons" in issue ? issue.electrons : "",
                    unpaired: "lewisUnpaired" in issue ? issue.lewisUnpaired : "",
                    fragments: "fragments" in issue ? issue.fragments : "",
                  })}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {account && (
        <section>
          <h3>{t("builder.accounting")}</h3>
          <div className="table-scroll">
            <table className="compact">
              <thead>
                <tr>
                  <th scope="col">{t("builder.col.atom")}</th>
                  <th scope="col" title={t("builder.col.valenceTitle")}>V</th>
                  <th scope="col" title={t("builder.col.bondTitle")}>{t("builder.col.bond")}</th>
                  <th scope="col">{t("builder.col.lonePairs")}</th>
                  <th scope="col">{t("builder.col.unpaired")}</th>
                  <th scope="col">{t("builder.col.slots")}</th>
                  <th scope="col" title={t("builder.col.formalTitle")}>{t("builder.col.formal")}</th>
                  <th scope="col">{t("builder.col.shell")}</th>
                </tr>
              </thead>
              <tbody>
                {account.atoms.map((a) => (
                  <tr key={a.id}>
                    <th scope="row">{atomLabel(a.id)}</th>
                    <td>{a.valenceElectrons}</td>
                    <td>{a.contributed}</td>
                    <td>{a.lonePairs}</td>
                    <td className={a.unpaired > 0 ? "highlight" : undefined}>{a.unpaired}</td>
                    <td>{a.emptySlots}</td>
                    <td>{signed(a.formalCharge)}</td>
                    <td>
                      <span className={`status-tag shell-${a.status}`}>
                        {a.target !== null ? `${a.electronCount}/${a.target} ` : ""}
                        {t(`builder.shell.${a.status}`)}
                      </span>
                      {a.spinModel === "estimate" && <span className="muted"> *</span>}
                      {a.spinModel === "not-assessed" && <span className="muted"> †</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">{t("builder.accountingNote")}</p>
          {account.atoms.some((a) => a.spinModel === "estimate") && <p className="note">{t("builder.spinEstimate")}</p>}
          {account.atoms.some((a) => a.spinModel === "not-assessed") && <p className="note">{t("builder.spinNotAssessed")}</p>}
        </section>
      )}

      {geometry && (
        <section>
          <h3>{t("builder.shapes")}</h3>
          <ul className="shapes">
            {geometry.centers
              .filter((c) => c.domains.neighbours >= 2)
              .map((c) => {
                const measured = measuredAngles(molecule, geometry, c.id);
                const range = measured.length ? `${Math.min(...measured).toFixed(1)}–${Math.max(...measured).toFixed(1)}°` : "";
                return (
                  <li key={c.id}>
                    <strong>{atomLabel(c.id)}</strong>: {t(`shape.${c.shape}`)} ({t("builder.domains", { neighbours: c.domains.neighbours, lonePairs: c.domains.lonePairs, radicals: c.domains.radicals })}) · {t("builder.idealAngles")}{" "}
                    {c.idealAngles.map((a) => `${a}°`).join(", ")}
                    {range && (
                      <span className="muted">
                        {" "}
                        · {t("builder.builtAngles")} {range}
                      </span>
                    )}
                  </li>
                );
              })}
          </ul>
          {geometry.quality.closeContacts.length > 0 && (
            <p className="warning" role="note">
              {t("builder.closeContacts", {
                pairs: geometry.quality.closeContacts
                  .slice(0, 3)
                  .map((c) => `${atomLabel(c.a)}…${atomLabel(c.b)} ${c.distance.toFixed(2)} Å`)
                  .join(", "),
              })}
            </p>
          )}
          {geometry.quality.maxAngleDeviation > 10 && (
            <p className="warning" role="note">
              {t("builder.angleStrain", { deviation: geometry.quality.maxAngleDeviation.toFixed(0) })}
            </p>
          )}
          <p className="note">{t("builder.shapeNote")}</p>
        </section>
      )}

      <section>
        <h3>
          {t("builder.ledger")} <span className="status-tag status-predicted">{t("builder.approximate")}</span>
        </h3>
        {!props.hasBondEnergies && <p className="warning">{t("builder.noBondTable")}</p>}
        {ledger && (
          <>
            <div className="table-scroll">
              <table className="compact">
                <thead>
                  <tr>
                    <th scope="col">{t("builder.col.step")}</th>
                    <th scope="col">{t("builder.col.direction")}</th>
                    <th scope="col">kJ/mol</th>
                    <th scope="col">{t("builder.col.source")}</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.entries.map((e, i) => (
                    <tr key={i}>
                      <td>
                        {t(`builder.entry.${e.kind}`)} {e.label}
                        {e.kind === "bond" && <span className="muted"> ({e.kind === "bond" && "atoms" in e ? `${atomLabel(e.atoms[0])}–${atomLabel(e.atoms[1])}` : ""})</span>}
                      </td>
                      <td>{e.value_kJ === null ? "—" : e.value_kJ > 0 ? t("builder.in") : t("builder.out")}</td>
                      <td className="number">{kj(e.value_kJ)}</td>
                      <td>
                        {e.value_kJ === null ? (
                          <span className="muted">{t("builder.noValue")}</span>
                        ) : (
                          <span title={e.kind === "bond" ? e.derivation : undefined}>{citationFor(e.source)?.name.split(/[(,]/)[0]?.trim() ?? e.source}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">{t("builder.total")}</th>
                    <td>{ledger.missing === ledger.entries.length ? "—" : ledger.total_kJ > 0 ? t("builder.netIn") : t("builder.netOut")}</td>
                    <td className="number">
                      <strong>{kj(ledger.total_kJ)}</strong>
                    </td>
                    <td>{ledger.complete ? "" : t("builder.incomplete", { count: ledger.missing })}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="note">
              {t("builder.ledgerSums", { energyIn: kj(ledger.energyIn_kJ), energyOut: kj(ledger.energyOut_kJ), closure: ledger.closureError_kJ.toExponential(1) })}
            </p>
            <p className="note">{t("builder.ledgerNote")}</p>
          </>
        )}
      </section>
    </aside>
  );
}
