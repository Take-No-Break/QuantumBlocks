// Adapters from the generated datasets to the core builder functions.
import type { AtomInfo, ElementRecord, LedgerTables, ThermochemistryData } from "@quantumblocks/core";
import { successiveIonizationEnergies } from "@quantumblocks/core";
import { useEffect, useState } from "react";
import thermochemistryJson from "../../../../data/thermochemistry.json";
import { loadElement } from "../data.js";
import { FALLBACK_RADIUS } from "./bondLength.js";

export function atomInfo(r: ElementRecord): AtomInfo {
  return {
    Z: r.Z,
    symbol: r.symbol,
    period: r.position.period,
    block: r.position.block,
    valenceElectrons: r.glyph.valence_electrons,
    groundStateUnpaired: r.ground_state.unpaired_electrons,
  };
}

// data/thermochemistry.json is produced by the data pipeline (a static import: a missing file fails the build).
const thermochemistry = thermochemistryJson as unknown as ThermochemistryData;

export const hasBondEnergies = thermochemistry.bond_energies.length > 0;

const bondTable = new Map(thermochemistry.bond_energies.map((b) => [`${b.a}|${b.b}|${b.order}`, b]));

export function ledgerTables(records: ReadonlyMap<number, ElementRecord>): LedgerTables {
  return {
    ionizationEnergies: (Z) =>
      ((r) => (r ? successiveIonizationEnergies(r.energies.ionization_eV) : undefined))(records.get(Z)),
    electronAffinity: (Z) => records.get(Z)?.energies.electron_affinity_eV?.value,
    bondEnergy: (a, b, order) => bondTable.get(`${a}|${b}|${order}`),
  };
}

export function covalentRadius(record: ElementRecord | undefined): number {
  const r = record?.covalent_radius_pm.single;
  return r !== undefined ? r / 100 : FALLBACK_RADIUS;
}

export interface RecordsState {
  readonly records: ReadonlyMap<number, ElementRecord>;
  /** Set when an element file could not be loaded. */
  readonly error: string | undefined;
  /** Loads the missing element files again. */
  readonly retry: () => void;
}

/** Loads the element records for a set of atomic numbers. */
export function useRecords(zs: readonly number[]): RecordsState {
  const [state, setState] = useState<Omit<RecordsState, "retry">>({ records: new Map(), error: undefined });
  const [attempt, setAttempt] = useState(0);
  const key = [...new Set(zs)].sort((a, b) => a - b).join(",");
  useEffect(() => {
    let current = true;
    const wanted = key ? key.split(",").map(Number) : [];
    Promise.all(wanted.map((z) => loadElement(z))).then(
      (list) => {
        if (current) setState({ records: new Map(list.map((r) => [r.Z, r])), error: undefined });
      },
      (reason: unknown) => {
        if (current) setState((s) => ({ ...s, error: String(reason) }));
      },
    );
    return () => {
      current = false;
    };
  }, [key, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}
