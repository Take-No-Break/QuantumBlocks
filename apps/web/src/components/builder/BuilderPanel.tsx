import { moleculeFromTemplate, proposeBonds, TEMPLATES, type AtomInfo, type ElementRecord } from "@quantumblocks/core";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BondTool, BuilderAction, BuilderState } from "../../builder/useBuilder.js";
import { elementIndex } from "../../data.js";

const zOf = (symbol: string) => elementIndex.elements.find((e) => e.symbol === symbol)?.Z;
const TOOLS: readonly BondTool[] = [1, 2, 3, "dative"];
const MULTIPLICITIES = [1, 2, 3, 4, 5, 6, 7] as const;

export function BuilderPanel(props: {
  state: BuilderState;
  act: (action: BuilderAction) => void;
  records: ReadonlyMap<number, ElementRecord>;
  /** True when every atom's element record has loaded (the proposal needs them). */
  ready: boolean;
  infoOf: (Z: number) => AtomInfo | undefined;
  showEnergy: boolean;
  onShowEnergy: (show: boolean) => void;
}) {
  const { t } = useTranslation();
  const { state, act, records } = props;
  const { molecule, selected } = state;
  const [templateId, setTemplateId] = useState(TEMPLATES[1]!.id);
  const symbol = (Z: number) => records.get(Z)?.symbol ?? "…";
  const atomLabel = (id: string) => {
    const index = molecule.atoms.findIndex((a) => a.id === id);
    const atom = molecule.atoms[index];
    return atom ? `${symbol(atom.Z)}${index + 1}` : "?";
  };
  const selectedAtom = molecule.atoms.find((a) => a.id === selected);
  // Removing or deselecting unmounts the focused control; keep keyboard focus in the panel (WCAG 2.4.3).
  const atomsHeading = useRef<HTMLHeadingElement>(null);
  const bondsHeading = useRef<HTMLHeadingElement>(null);
  const signedCharge = (q: number) => (q > 0 ? `+${q}` : q < 0 ? `−${-q}` : "0");

  return (
    <aside className="panel left" aria-label={t("builder.panel")}>
      <h2>{t("builder.templates")}</h2>
      <div className="row">
        <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} aria-label={t("builder.templates")}>
          {TEMPLATES.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {t(`templates.${tpl.id}`)}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => {
            const tpl = TEMPLATES.find((x) => x.id === templateId);
            const m = tpl && moleculeFromTemplate(tpl, zOf, `t${state.nextId}_`);
            if (m) act({ type: "replace", molecule: m, ...(tpl.caveat ? { caveat: tpl.caveat } : {}) });
          }}
        >
          {t("builder.load")}
        </button>
      </div>

      <h2>{t("builder.tools")}</h2>
      <p className="note">{t("builder.howTo")}</p>
      <fieldset className="choice">
        <legend>{t("builder.bondTool")}</legend>
        {TOOLS.map((tool) => (
          <label key={String(tool)}>
            <input type="radio" name="bond-tool" checked={state.tool === tool} onChange={() => act({ type: "set-tool", tool })} />
            {t(`builder.bond.${tool}`)}
          </label>
        ))}
      </fieldset>
      <div className="row wrap">
        <button
          type="button"
          disabled={molecule.atoms.length < 2 || !props.ready}
          onClick={() => act({ type: "set-bonds", bonds: proposeBonds(molecule, props.infoOf) })}
          title={t("builder.proposeHint")}
        >
          {t("builder.propose")}
        </button>
        <button type="button" disabled={molecule.atoms.length === 0} onClick={() => act({ type: "clear" })}>
          {t("builder.clear")}
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={props.showEnergy} onChange={(e) => props.onShowEnergy(e.target.checked)} />
        {t("builder.showEnergy")}
      </label>

      <fieldset className="choice">
        <legend>{t("builder.multiplicity")}</legend>
        <select
          value={molecule.multiplicity ?? "auto"}
          onChange={(e) => act({ type: "set-multiplicity", multiplicity: e.target.value === "auto" ? undefined : Number(e.target.value) })}
          aria-label={t("builder.multiplicity")}
        >
          <option value="auto">{t("builder.multiplicityAuto")}</option>
          {MULTIPLICITIES.map((m) => (
            <option key={m} value={m}>
              {m} ({t(`builder.spinName.${m}`)})
            </option>
          ))}
        </select>
      </fieldset>

      {selectedAtom && (
        <section className="selected-atom" aria-label={t("builder.selectedAtom")}>
          <h2>
            {t("builder.selectedAtom")}: {atomLabel(selectedAtom.id)}
          </h2>
          <div className="row">
            <span>{t("builder.charge")}</span>
            <button type="button" aria-label={t("builder.chargeDown")} onClick={() => act({ type: "set-charge", id: selectedAtom.id, charge: selectedAtom.charge - 1 })}>
              −
            </button>
            <output aria-live="polite">{signedCharge(selectedAtom.charge)}</output>
            <button type="button" aria-label={t("builder.chargeUp")} onClick={() => act({ type: "set-charge", id: selectedAtom.id, charge: selectedAtom.charge + 1 })}>
              +
            </button>
          </div>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                act({ type: "remove-atom", id: selectedAtom.id });
                atomsHeading.current?.focus();
              }}
            >
              {t("builder.removeAtom")}
            </button>
            <button
              type="button"
              onClick={() => {
                act({ type: "select", id: undefined });
                atomsHeading.current?.focus();
              }}
            >
              {t("builder.deselect")}
            </button>
          </div>
        </section>
      )}

      <h2 ref={atomsHeading} tabIndex={-1}>
        {t("builder.atoms", { count: molecule.atoms.length })}
      </h2>
      <ul className="atom-list">
        {molecule.atoms.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              aria-pressed={selected === a.id}
              aria-label={a.charge !== 0 ? t("builder.atomWithCharge", { atom: atomLabel(a.id), charge: signedCharge(a.charge) }) : atomLabel(a.id)}
              onClick={() => act({ type: "click-atom", id: a.id })}
            >
              {atomLabel(a.id)}
              {a.charge !== 0 && <span className="charge-badge">{a.charge > 0 ? `${a.charge > 1 ? a.charge : ""}+` : `${a.charge < -1 ? -a.charge : ""}−`}</span>}
            </button>
          </li>
        ))}
      </ul>
      <p className="note">{t("builder.atomListHint")}</p>

      <h2 ref={bondsHeading} tabIndex={-1}>
        {t("builder.bonds", { count: molecule.bonds.length })}
      </h2>
      <ul className="bond-list">
        {molecule.bonds.map((b) => (
          <li key={b.id}>
            <span>
              {atomLabel(b.a)} {b.dative ? "→" : "–"} {atomLabel(b.b)}
            </span>
            <select
              aria-label={t("builder.bondOrderOf", { a: atomLabel(b.a), b: atomLabel(b.b) })}
              value={b.dative ? "dative" : String(b.order)}
              onChange={(e) =>
                act({ type: "set-bond", id: b.id, order: e.target.value === "dative" ? 1 : (Number(e.target.value) as 1 | 2 | 3), dative: e.target.value === "dative" })
              }
            >
              {TOOLS.map((tool) => (
                <option key={String(tool)} value={String(tool)}>
                  {t(`builder.bond.${tool}`)}
                </option>
              ))}
            </select>
            {b.dative && (
              <button type="button" aria-label={t("builder.reverseDative")} title={t("builder.reverseDative")} onClick={() => act({ type: "reverse-bond", id: b.id })}>
                ⇄
              </button>
            )}
            <button
              type="button"
              aria-label={t("builder.removeBondOf", { a: atomLabel(b.a), b: atomLabel(b.b) })}
              onClick={() => {
                act({ type: "remove-bond", id: b.id });
                bondsHeading.current?.focus();
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}
