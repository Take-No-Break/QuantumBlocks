import { BINDING_BINS, bindingEnergyOfElement, type ElementIndexEntry } from "@quantumblocks/core";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { elementIndex } from "../data.js";
import { formatConfiguration } from "../format.js";

export type TableColorMode = "block" | "category" | "stability" | "quality" | "binding";

const COLOR_MODES: readonly TableColorMode[] = ["block", "category", "stability", "quality", "binding"];

interface Cell {
  readonly element: ElementIndexEntry;
  readonly row: number;
  readonly column: number;
}

/** Grid position: periods 1–7 in rows 1–7, f rows (La–Yb, Ac–No) in rows 9–10 under groups 3–16. */
function cellOf(element: ElementIndexEntry): Cell {
  const { period, group, f_row_index } = element.position;
  if (group !== undefined) return { element, row: period, column: group };
  return { element, row: period + 3, column: 3 + (f_row_index ?? 0) };
}

/** Value that drives the tile color, and the short text marker that carries the same information. */
function classify(element: ElementIndexEntry, mode: TableColorMode): { key: string; marker: string } {
  switch (mode) {
    case "block":
      return { key: element.position.block, marker: element.position.block };
    case "category":
      return { key: element.category, marker: "" };
    case "stability":
      return element.has_stable_isotope ? { key: "stable", marker: "" } : { key: "radioactive", marker: "☢" };
    case "quality":
      return { key: element.configuration_status, marker: element.configuration_status === "evaluated" ? "" : "*" };
    case "binding": {
      const b = bindingEnergyOfElement(element);
      // Every element has a value in the current data; "none" keeps the tile neutral otherwise.
      return b ? { key: b.bin, marker: b.estimated ? "*" : "" } : { key: "none", marker: "" };
    }
  }
}

function legendKeys(mode: TableColorMode): string[] {
  switch (mode) {
    case "block":
      return ["s", "p", "d", "f"];
    case "category":
      return [...new Set(elementIndex.elements.map((e) => e.category))];
    case "stability":
      return ["stable", "radioactive"];
    case "quality":
      return ["evaluated", "theoretical", "predicted"];
    case "binding":
      return [...BINDING_BINS];
  }
}

const DIRECTIONS: Record<string, readonly [number, number]> = {
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
};

export function PeriodicTable(props: { selectedZ: number; mode: "element" | "builder"; onSelect: (z: number) => void }) {
  const { t, i18n } = useTranslation();
  const [mode, setMode] = useState<TableColorMode>("block");
  const [hovered, setHovered] = useState<ElementIndexEntry | undefined>();
  const [focusZ, setFocusZ] = useState(props.selectedZ);
  const buttons = useRef(new Map<number, HTMLButtonElement>());

  const cells = useMemo(() => elementIndex.elements.map(cellOf), []);
  const lookup = useMemo(() => new Map(cells.map((c) => [`${c.row}/${c.column}`, c])), [cells]);
  const byZ = useMemo(() => new Map(cells.map((c) => [c.element.Z, c])), [cells]);

  const move = (event: KeyboardEvent, cell: Cell) => {
    let target: Cell | undefined;
    const direction = DIRECTIONS[event.key];
    if (direction) {
      const [dr, dc] = direction;
      for (let step = 1; step <= 18 && !target; step++) {
        const row = cell.row + dr * step;
        if (dc !== 0) {
          target = lookup.get(`${row}/${cell.column + dc * step}`);
        } else {
          // Up / down: the nearest occupied column in the next row that has any element.
          for (let offset = 0; offset <= 17 && !target; offset++) {
            target = lookup.get(`${row}/${cell.column - offset}`) ?? lookup.get(`${row}/${cell.column + offset}`);
          }
        }
      }
    } else if (event.key === "Home") {
      target = byZ.get(1);
    } else if (event.key === "End") {
      target = byZ.get(118);
    }
    if (target) {
      event.preventDefault();
      setFocusZ(target.element.Z);
      buttons.current.get(target.element.Z)?.focus();
    }
  };

  const name = (e: ElementIndexEntry) => (i18n.language === "en" ? e.name.en : e.name.ja);
  const shown = hovered ?? byZ.get(props.selectedZ)?.element;

  return (
    <section className="table-dock" aria-label={t("panel.periodicTable")}>
      <div className="dock-header">
        <h2>{t("panel.periodicTable")}</h2>
        <label>
          {t("table.colorBy")}{" "}
          <select value={mode} onChange={(e) => setMode(e.target.value as TableColorMode)}>
            {COLOR_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`table.mode.${m}`)}
              </option>
            ))}
          </select>
        </label>
        <ul className="legend" aria-label={t("table.legend")}>
          {legendKeys(mode).map((key) => (
            <li key={key}>
              <span className={`swatch c-${mode}-${key}`} aria-hidden="true" />
              {t(`table.value.${mode}.${key}`)}
            </li>
          ))}
        </ul>
        <p className="hover-card" aria-live="polite">
          {shown && (
            <>
              <strong>
                {shown.Z} {shown.symbol}
              </strong>{" "}
              {i18n.resolvedLanguage === "en" ? `${shown.name.en} / ${shown.name.ja}` : `${shown.name.ja} / ${shown.name.en}`} · {t("table.weight")}{" "}
              {shown.abridged_atomic_weight?.text ?? t("table.noWeight")} · {formatConfiguration(shown.configuration)}
              {shown.configuration_status !== "evaluated" && ` (${t(`status.${shown.configuration_status}`)})`}
              {mode === "binding" && <BindingLine element={shown} />}
            </>
          )}
        </p>
      </div>

      {mode === "binding" && <p className="note dock-hint">{t("table.binding.note")}</p>}
      <p className="note dock-hint">{t(props.mode === "builder" ? "table.builderHint" : "table.elementHint")}</p>
      <div className="periodic-grid" role="group" aria-label={t(props.mode === "builder" ? "table.builderHint" : "table.keyboardHint")}>
        {cells.map((cell) => {
          const { element } = cell;
          const { key, marker } = classify(element, mode);
          const selected = props.mode === "element" && element.Z === props.selectedZ;
          return (
            <button
              key={element.Z}
              ref={(node) => {
                if (node) buttons.current.set(element.Z, node);
                else buttons.current.delete(element.Z);
              }}
              type="button"
              className={`tile c-${mode}-${key}`}
              style={{ gridRow: cell.row, gridColumn: cell.column }}
              aria-pressed={selected}
              aria-label={`${element.Z} ${element.symbol} ${name(element)}, ${key === "none" ? t("table.noWeight") : t(`table.value.${mode}.${key}`)}${marker === "*" && mode === "binding" ? `, ${t("table.binding.estimated")}` : ""}`}
              tabIndex={element.Z === focusZ ? 0 : -1}
              draggable={props.mode === "builder"}
              onDragStart={(event) => {
                event.dataTransfer.setData("application/x-quantumblocks-z", String(element.Z));
                event.dataTransfer.effectAllowed = "copy";
              }}
              onClick={() => {
                setFocusZ(element.Z);
                props.onSelect(element.Z);
              }}
              onKeyDown={(event) => move(event, cell)}
              onMouseEnter={() => setHovered(element)}
              onMouseLeave={() => setHovered(undefined)}
              onFocus={() => setHovered(element)}
              onBlur={() => setHovered(undefined)}
            >
              <span className="tile-z">{element.Z}</span>
              {marker && <span className="tile-marker">{marker}</span>}
              <span className="tile-symbol">{element.symbol}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** "Binding energy 8.790 MeV per nucleon (56Fe, most abundant isotope, AME2020)" for the hover card. */
function BindingLine({ element }: { element: ElementIndexEntry }) {
  const { t } = useTranslation();
  const b = bindingEnergyOfElement(element);
  if (!b) return null;
  // Measured values to 1 keV; AME estimates are given to about 1 keV of uncertainty, so 0.01 MeV.
  const value = b.estimated ? b.mev.toFixed(2) : b.mev.toFixed(3);
  return (
    <>
      {" · "}
      {t("table.binding.hover", { value, nuclide: b.nuclide, basis: t(`table.binding.basis.${b.basis}`) })}
      {b.estimated && ` (${t("table.binding.estimated")})`}
    </>
  );
}
