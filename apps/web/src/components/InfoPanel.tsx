import type { ElementRecord, HalfLife, Nuclide } from "@quantumblocks/core";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { citationFor } from "../data.js";
import { formatConfiguration, formatTerm, spinArrow } from "../format.js";

const L_LETTERS = "spdf";

/** NUBASE time units; "m" (minute) is shown as "min" to avoid confusion with metres. */
const UNIT_SYMBOL: Record<string, string> = { m: "min", us: "μs" };

function SourceTag({ id }: { id: string }) {
  const citation = citationFor(id);
  return (
    <a className="source-tag" href={`#source-${id}`} title={citation?.name ?? id}>
      {citation?.name.split(/[(,]/)[0]?.trim() ?? id}
    </a>
  );
}

function StatusTag({ status }: { status: string }) {
  const { t } = useTranslation();
  return <span className={`status-tag status-${status}`}>{t(`status.${status}`)}</span>;
}

function halfLifeText(h: HalfLife, t: (key: string) => string): string {
  switch (h.kind) {
    case "stable":
      return t("isotopes.stable");
    case "unknown":
      return t("isotopes.unknownHalfLife");
    case "particle-unstable":
    case "radioactive": {
      if (h.value === undefined) return t(`isotopes.${h.kind}`);
      const relation = h.relation ? `${h.relation} ` : "";
      const uncertainty = h.uncertainty_text ?? (h.uncertainty !== undefined ? `± ${h.uncertainty}` : "");
      const unit = UNIT_SYMBOL[h.unit ?? ""] ?? h.unit ?? "";
      return `${relation}${h.value} ${uncertainty} ${unit}`.replace(/\s+/g, " ").trim() + (h.status === "systematics" ? " #" : "");
    }
  }
}

/** B/A in MeV (AME2020); estimates carry "#", as in the AME table. */
function bindingText(nuclide: Nuclide): string {
  const b = nuclide.binding_energy_per_nucleon_keV;
  if (!b) return "—";
  const mev = b.value / 1000;
  return b.status === "systematics" ? `${mev.toFixed(2)}#` : mev.toFixed(3);
}

function NuclideRow({ nuclide, symbol }: { nuclide: Nuclide; symbol: string }) {
  const { t } = useTranslation();
  const abundance = nuclide.natural_abundance_percent;
  return (
    <tr>
      <th scope="row">
        <sup>{nuclide.A}</sup>
        {symbol}
      </th>
      <td>{abundance ? `${abundance.value}${abundance.uncertainty !== undefined ? ` ± ${abundance.uncertainty}` : ""}` : "—"}</td>
      <td>{halfLifeText(nuclide.half_life, t)}</td>
      <td>{bindingText(nuclide)}</td>
      <td>{nuclide.spin_parity ?? "—"}</td>
      <td>{nuclide.decay_modes?.map((d) => d.raw).join("; ") || "—"}</td>
    </tr>
  );
}

function NuclideTable({ nuclides, symbol }: { nuclides: readonly Nuclide[]; symbol: string }) {
  const { t } = useTranslation();
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{t("isotopes.nuclide")}</th>
            <th scope="col">{t("isotopes.abundance")}</th>
            <th scope="col">{t("isotopes.halfLife")}</th>
            <th scope="col">
              <abbr title={t("isotopes.bindingTitle")}>{t("isotopes.binding")}</abbr>
            </th>
            <th scope="col">{t("isotopes.spinParity")}</th>
            <th scope="col">{t("isotopes.decay")}</th>
          </tr>
        </thead>
        <tbody>
          {nuclides.map((n) => (
            <NuclideRow key={n.A} nuclide={n} symbol={symbol} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** `actions`: controls shown under the element header (the export button). */
export function InfoPanel({ element, actions }: { element: ElementRecord; actions?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { ground_state: gs, standard_atomic_weight: weight, isotopes, energies } = element;
  const natural = isotopes.nuclides.filter((n) => n.natural_abundance_percent || n.half_life.kind === "stable");
  const sources = [...new Set([...element.provenance.sources])];

  return (
    <aside className="panel right" aria-label={t("panel.properties")}>
      <header className="element-header">
        <span className="big-symbol">{element.symbol}</span>
        <div>
          <h2>
            {i18n.resolvedLanguage === "en" ? (
              <>
                {element.name.en}{" "}
                <span className="muted" lang="ja">
                  {element.name.ja}
                </span>
              </>
            ) : (
              <>
                {element.name.ja}{" "}
                <span className="muted" lang="en">
                  {element.name.en}
                </span>
              </>
            )}
          </h2>
          <p>
            Z = {element.Z} · {t(`category.${element.category}`)} · {t("info.period", { period: element.position.period })}
            {element.position.group !== undefined && ` · ${t("info.group", { group: element.position.group })}`} ·{" "}
            {t("info.block", { block: element.position.block })}
          </p>
        </div>
      </header>
      {actions && <div className="panel-actions">{actions}</div>}

      {gs.status !== "evaluated" && (
        <p className="warning" role="note">
          {t(`info.warning.${gs.status}`)}
        </p>
      )}

      <section>
        <h3>
          {t("info.weight")} <SourceTag id={weight.source} />
        </h3>
        <p>
          {weight.kind === "none" ? t("info.noWeight") : weight.text}
          {weight.abridged && weight.kind !== "none" && <span className="muted"> ({t("info.abridged")} {weight.abridged.text})</span>}
        </p>
      </section>

      <section>
        <h3>
          {t("info.configuration")} <SourceTag id={gs.source} /> <StatusTag status={gs.status} />
        </h3>
        <p className="configuration">{formatConfiguration(gs.configuration)}</p>
        <dl className="facts">
          <dt>{t("info.term")}</dt>
          <dd>{gs.term ? `${formatTerm(gs.term)}${gs.term.coupling !== "LS" ? ` (${gs.term.coupling})` : ""}` : t("info.noTerm")}</dd>
          <dt>{t("info.unpaired")}</dt>
          <dd>{gs.unpaired_electrons}</dd>
          <dt>{t("info.totalSpin")}</dt>
          <dd>
            S = {gs.total_spin_S} · {t("info.multiplicity")} 2S+1 = {gs.multiplicity}{" "}
            <span className="muted">({t(`info.spinSource.${gs.spin_source}`)})</span>
          </dd>
        </dl>
        {gs.electron_assignment !== "hund" && <p className="note">{t("info.spinAdjusted")}</p>}
        <details>
          <summary>{t("info.electrons", { count: gs.electrons.length })}</summary>
          <div className="table-scroll">
            <table className="compact">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">n</th>
                  <th scope="col">l</th>
                  <th scope="col">mₗ</th>
                  <th scope="col">mₛ</th>
                </tr>
              </thead>
              <tbody>
                {gs.electrons.map((e, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    <td>{e.n}</td>
                    <td>
                      {e.l} ({L_LETTERS[e.l]})
                    </td>
                    <td>{e.ml}</td>
                    <td>
                      {e.ms > 0 ? "+½" : "−½"} {spinArrow(e.ms)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="note">{t("info.electronNote")}</p>
        </details>
      </section>

      <section>
        <h3>
          {t("info.zeff")} <SourceTag id="slater-1930" />
        </h3>
        <p className="zeff">
          {element.effective_nuclear_charge.map((z) => (
            <span key={z.subshell}>
              {z.subshell}: {z.value}
            </span>
          ))}
        </p>
      </section>

      <section>
        <h3>
          {t("info.ionization")} {energies.ionization_source && <SourceTag id={energies.ionization_source} />}
        </h3>
        {energies.ionization_eV.length === 0 ? (
          <p>{t("info.noIonization")}</p>
        ) : (
          <details>
            <summary>
              {t("info.firstIonization")}:{" "}
              {energies.ionization_eV.find((e) => e.stage === 1)?.value ?? "—"} eV ({t("info.stages", { count: energies.ionization_eV.length })})
            </summary>
            <div className="table-scroll">
              <table className="compact">
                <thead>
                  <tr>
                    <th scope="col">{t("info.stage")}</th>
                    <th scope="col">eV</th>
                    <th scope="col">±</th>
                    <th scope="col">{t("info.status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {energies.ionization_eV.map((e) => (
                    <tr key={e.stage}>
                      <td>
                        {e.stage} ({element.symbol}
                        {e.ion_charge > 0 ? `${e.ion_charge}+` : ""} → {e.ion_charge + 1}+)
                      </td>
                      <td>{e.value}</td>
                      <td>{e.uncertainty ?? "—"}</td>
                      <td>
                        <StatusTag status={e.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        <p className="note">{t("info.missingEnergies")}</p>
      </section>

      <section>
        <h3>
          {t("info.isotopes")} <SourceTag id={isotopes.source} /> <SourceTag id={isotopes.mass_source} />
        </h3>
        <p>{isotopes.has_stable_isotope ? t("isotopes.hasStable") : t("isotopes.noStable")}</p>
        {natural.length > 0 && <NuclideTable nuclides={natural} symbol={element.symbol} />}
        <details>
          <summary>{t("isotopes.all", { count: isotopes.nuclides.length })}</summary>
          <NuclideTable nuclides={isotopes.nuclides} symbol={element.symbol} />
          <p className="note">{t("isotopes.note")}</p>
        </details>
      </section>

      <section>
        <h3>{t("info.sources")}</h3>
        <ul className="sources">
          {sources.map((id) => {
            const c = citationFor(id);
            return (
              <li key={id} id={`source-${id}`}>
                <strong>{c?.name ?? id}</strong> — {c?.citation}
                {c?.doi && (
                  <>
                    {" "}
                    <a href={`https://doi.org/${c.doi}`} target="_blank" rel="noreferrer">
                      doi:{c.doi}
                    </a>
                  </>
                )}
                {c?.terms && <div className="muted">{c.terms}</div>}
              </li>
            );
          })}
        </ul>
      </section>
    </aside>
  );
}
