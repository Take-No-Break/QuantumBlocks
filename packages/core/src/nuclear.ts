// Per-element nuclear binding energy for display (data from AME2020 via data/elements.json).
import type { ElementIndexEntry } from "./element.js";

/** Lower edges (MeV per nucleon) of the display bins; the last bin is open-ended. */
export const BINDING_BIN_EDGES_MEV = [0, 6, 7.5, 8, 8.5, 8.7] as const;

/**
 * Bin keys, in order: "0to6", "6to7_5", …, "8_7up". Usable as CSS class and i18n key parts (no dots,
 * which i18next treats as key separators).
 */
export const BINDING_BINS: readonly string[] = BINDING_BIN_EDGES_MEV.map((lo, i) => {
  const hi = BINDING_BIN_EDGES_MEV[i + 1];
  const id = (x: number) => String(x).replace(".", "_");
  return hi === undefined ? `${id(lo)}up` : `${id(lo)}to${id(hi)}`;
});

export interface BindingEnergyOfElement {
  /** B/A in MeV per nucleon. */
  readonly mev: number;
  readonly uncertaintyMev: number | undefined;
  /** AME2020 status: "systematics" values are estimates, not measurements. */
  readonly estimated: boolean;
  readonly nuclide: string;
  readonly basis: "most-abundant" | "longest-lived";
  readonly bin: string;
}

/** The display bin of a B/A value in MeV per nucleon. */
export function bindingBin(mev: number): string {
  let index = 0;
  for (let i = 0; i < BINDING_BIN_EDGES_MEV.length; i++) if (mev >= BINDING_BIN_EDGES_MEV[i]!) index = i;
  return BINDING_BINS[index]!;
}

/** B/A of the element's representative nuclide, or undefined when the data has none. */
export function bindingEnergyOfElement(entry: ElementIndexEntry): BindingEnergyOfElement | undefined {
  const r = entry.representative_nuclide;
  if (!r) return undefined;
  const b = r.binding_energy_per_nucleon_keV;
  const mev = b.value / 1000;
  return {
    mev,
    uncertaintyMev: b.uncertainty === undefined ? undefined : b.uncertainty / 1000,
    estimated: b.status === "systematics",
    nuclide: r.nuclide,
    basis: r.basis,
    bin: bindingBin(mev),
  };
}
