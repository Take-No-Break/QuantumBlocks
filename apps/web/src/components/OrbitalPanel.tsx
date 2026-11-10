import type { ElementRecord, GlyphMode, Orbital } from "@quantumblocks/core";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { formatOrbitalLabel, spinArrow } from "../format.js";
import type { SizeMode } from "./OrbitalViewer.js";
import { TierBToggle, type TierBControls } from "./compute/TierBToggle.js";

export type ViewMode = "orbitals" | "glyph" | "split";

export interface ViewSettings {
  readonly view: ViewMode;
  readonly glyphMode: GlyphMode;
  readonly sizeMode: SizeMode;
  readonly fraction: number;
}

const FRACTIONS = [0.5, 0.9, 0.95] as const;

function Choice<T extends string | number>(props: {
  legend: string;
  name: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="choice">
      <legend>{props.legend}</legend>
      {props.options.map((o) => (
        <label key={String(o.value)}>
          <input type="radio" name={props.name} checked={props.value === o.value} onChange={() => props.onChange(o.value)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/** Checkbox that shows the mixed state when only some of its orbitals are visible. */
function GroupCheckbox(props: { label: string; orbitals: readonly Orbital[]; visible: ReadonlySet<string>; onToggle: (labels: string[], on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const shown = props.orbitals.filter((o) => props.visible.has(o.label)).length;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = shown > 0 && shown < props.orbitals.length;
  }, [shown, props.orbitals.length]);
  return (
    <label className="group-check">
      <input
        ref={ref}
        type="checkbox"
        checked={shown === props.orbitals.length}
        onChange={(e) => props.onToggle(props.orbitals.map((o) => o.label), e.target.checked)}
      />
      {props.label}
    </label>
  );
}

export function OrbitalPanel(props: {
  element: ElementRecord;
  settings: ViewSettings;
  onSettings: (settings: ViewSettings) => void;
  visible: ReadonlySet<string>;
  onVisible: (visible: ReadonlySet<string>) => void;
  /** Tier A / Tier B switch (shown when the compute service is reachable or being checked). */
  tierB?: TierBControls;
}) {
  const { t } = useTranslation();
  const { element, settings, visible } = props;
  const set = <K extends keyof ViewSettings>(key: K, value: ViewSettings[K]) => props.onSettings({ ...settings, [key]: value });

  const toggle = (labels: string[], on: boolean) => {
    const next = new Set(visible);
    for (const label of labels) {
      if (on) next.add(label);
      else next.delete(label);
    }
    props.onVisible(next);
  };

  const shells = [...new Set(element.orbitals.map((o) => o.n))].sort((a, b) => a - b);
  const valence = new Set(element.glyph.valence_subshells);

  return (
    <aside className="panel left" aria-label={t("panel.orbitals")}>
      {props.tierB && <TierBToggle {...props.tierB} />}
      <h2>{t("panel.view")}</h2>
      <Choice
        legend={t("view.display")}
        name="view"
        value={settings.view}
        options={(["orbitals", "glyph", "split"] as const).map((v) => ({ value: v, label: t(`view.${v}`) }))}
        onChange={(v) => set("view", v)}
      />
      <Choice
        legend={t("view.glyphMode")}
        name="glyph-mode"
        value={settings.glyphMode}
        options={(["valence", "slots"] as const).map((v) => ({ value: v, label: t(`glyph.mode.${v}`) }))}
        onChange={(v) => set("glyphMode", v)}
      />
      <Choice
        legend={t("view.size")}
        name="size"
        value={settings.sizeMode}
        options={(["schematic", "physical"] as const).map((v) => ({ value: v, label: t(`view.${v}`) }))}
        onChange={(v) => set("sizeMode", v)}
      />
      <Choice
        legend={t("view.fraction")}
        name="fraction"
        value={settings.fraction}
        options={FRACTIONS.map((f) => ({ value: f, label: `${Math.round(f * 100)} %` }))}
        onChange={(v) => set("fraction", v)}
      />

      <h2>{t("panel.orbitals")}</h2>
      <div className="quick-select">
        <button type="button" onClick={() => props.onVisible(new Set(element.orbitals.filter((o) => valence.has(o.subshell)).map((o) => o.label)))}>
          {t("orbitals.valence")}
        </button>
        <button type="button" onClick={() => props.onVisible(new Set(element.orbitals.map((o) => o.label)))}>
          {t("orbitals.all")}
        </button>
        <button type="button" onClick={() => props.onVisible(new Set())}>
          {t("orbitals.none")}
        </button>
      </div>
      <p className="note">{t("orbitals.hint")}</p>

      <ul className="orbital-tree">
        {shells.map((n) => {
          const inShell = element.orbitals.filter((o) => o.n === n);
          const subshells = [...new Set(inShell.map((o) => o.subshell))];
          return (
            <li key={n}>
              <GroupCheckbox label={t("orbitals.shell", { n })} orbitals={inShell} visible={visible} onToggle={toggle} />
              <ul>
                {subshells.map((subshell) => {
                  const inSubshell = inShell.filter((o) => o.subshell === subshell);
                  const electrons = inSubshell.reduce((s, o) => s + o.occupancy, 0);
                  return (
                    <li key={subshell}>
                      <GroupCheckbox label={`${subshell} (${electrons}e⁻)`} orbitals={inSubshell} visible={visible} onToggle={toggle} />
                      <ul>
                        {inSubshell.map((o) => {
                          const unpaired = o.occupancy === 1;
                          return (
                            <li key={o.label} className={unpaired ? "unpaired" : undefined}>
                              <label>
                                <input type="checkbox" checked={visible.has(o.label)} onChange={(e) => toggle([o.label], e.target.checked)} />
                                <span className="orbital-name">{formatOrbitalLabel(o.label)}</span>
                                <span className="spins" aria-label={t("orbitals.spins", { count: o.occupancy })}>
                                  {o.spins.map(spinArrow).join("")}
                                </span>
                                {unpaired && <span className="badge">{t("orbitals.unpaired")}</span>}
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
