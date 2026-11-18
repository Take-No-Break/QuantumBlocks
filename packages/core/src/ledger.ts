/**
 * Table-based energy estimate for a built molecule (docs/SPEC.md §4.5, §10 Phase 3; ADR 0006).
 *
 * Process: free neutral atoms in their ground states (gas, 0 K) → the molecule as built.
 * All entries are energies at 0 K in kJ/mol; positive = energy put IN, negative = energy released.
 *
 * - Ionization (in): an atom that carries the positive charge of its fragment is ionized first,
 *   with the NIST ionization energies (successive stages).
 * - Electron attachment (out): an atom that carries the negative charge of its fragment takes an
 *   electron, with the electron affinity derived from NASA Glenn data. Only one electron per atom
 *   is covered; there is no table value for a second attachment.
 *   Charges that cancel inside one fragment (formal charges such as C⁻≡O⁺) are bookkeeping, not
 *   ionization, and get no entry.
 * - Bond formation (out): −E for each bond, with an AVERAGE bond energy derived from atomization
 *   energies of reference molecules (data/thermochemistry.json). Promotion and hybridization
 *   energies are included in these averages, so there is no separate promotion entry.
 *   A dative bond is counted as a single bond between the two elements.
 * - Strain, repulsion and spin coupling have no table values; they are listed as not estimated.
 *
 * The total is the sum of the entries, so the ledger always closes; when an entry has no value the
 * total is marked incomplete. This is a rough estimate: average bond energies can differ from a
 * specific bond by tens of kJ/mol.
 */

import type { AtomInfo, Molecule } from "./molecule.js";
import { fragments, validBonds } from "./molecule.js";

/**
 * Successive ionization energies (eV) for the ledger: stage 1, 2, 3, … without gaps. The data has
 * no record for some stages (for example Mt starts at stage 5, Rf–Hs stop after a gap), so only the
 * contiguous run from stage 1 is returned; a later stage after a gap is never used as an earlier
 * one. Fixed after the GPT review of Phase 3.
 */
export function successiveIonizationEnergies(records: readonly { readonly stage: number; readonly value: number }[]): number[] {
  const byStage = new Map(records.map((r) => [r.stage, r.value]));
  const out: number[] = [];
  for (let stage = 1; byStage.has(stage); stage++) out.push(byStage.get(stage)!);
  return out;
}

/** 1 eV in kJ/mol: e · N_A, exact in the 2019 SI. */
export const EV_TO_KJ_PER_MOL = 96.485332123310018;

export interface BondEnergyValue {
  readonly value_kJ: number;
  readonly derived_from: string;
  readonly derivation: string;
}

export interface LedgerTables {
  /** Successive ionization energies in eV, index 0 = first. */
  readonly ionizationEnergies: (Z: number) => readonly number[] | undefined;
  /** Electron affinity in eV, if a table value exists. */
  readonly electronAffinity: (Z: number) => number | undefined;
  readonly bondEnergy: (symbolA: string, symbolB: string, order: number) => BondEnergyValue | undefined;
}

export type LedgerEntry =
  | {
      readonly kind: "ionization";
      readonly atom: string;
      readonly label: string;
      readonly electrons: number;
      readonly value_kJ: number | null;
      readonly source: "nist-asd";
    }
  | {
      readonly kind: "attachment";
      readonly atom: string;
      readonly label: string;
      readonly electrons: number;
      readonly value_kJ: number | null;
      readonly source: "nasa-glenn-thermo";
    }
  | {
      readonly kind: "bond";
      readonly bond: string;
      readonly atoms: readonly [string, string];
      readonly label: string;
      readonly order: number;
      readonly dative: boolean;
      readonly value_kJ: number | null;
      readonly source: "nasa-glenn-thermo";
      readonly derivation?: string;
    };

export interface EnergyLedger {
  readonly entries: readonly LedgerEntry[];
  /** Sum of the entries that have a value, kJ/mol. */
  readonly total_kJ: number;
  readonly energyIn_kJ: number;
  readonly energyOut_kJ: number;
  /** False when at least one entry has no table value. */
  readonly complete: boolean;
  readonly missing: number;
  /** |Σ entries − total|, kept as an explicit closure check (SPEC §4.5). */
  readonly closureError_kJ: number;
  readonly notEstimated: readonly ("promotion-included" | "strain" | "repulsion" | "spin-coupling")[];
}

const BOND_SYMBOL = ["", "–", "=", "≡"];

export function energyLedger(
  molecule: Molecule,
  infoOf: (Z: number) => AtomInfo | undefined,
  tables: LedgerTables,
): EnergyLedger {
  const entries: LedgerEntry[] = [];
  const atomById = new Map(molecule.atoms.map((a) => [a.id, a]));
  const symbol = (id: string) => infoOf(atomById.get(id)!.Z)?.symbol ?? "?";

  for (const fragment of fragments(molecule)) {
    const atoms = fragment.map((id) => atomById.get(id)!);
    let net = atoms.reduce((s, a) => s + a.charge, 0);
    if (net === 0) continue;
    // Put the fragment's net charge on the atoms that carry charge of the same sign, in input order.
    for (const atom of molecule.atoms.filter((a) => fragment.includes(a.id))) {
      if (net === 0) break;
      if (Math.sign(atom.charge) !== Math.sign(net)) continue;
      const take = Math.sign(net) * Math.min(Math.abs(atom.charge), Math.abs(net));
      net -= take;
      const sym = symbol(atom.id);
      if (take > 0) {
        const ies = tables.ionizationEnergies(atom.Z);
        const stages = ies && ies.length >= take ? ies.slice(0, take) : undefined;
        entries.push({
          kind: "ionization",
          atom: atom.id,
          label: `${sym} → ${sym}${take > 1 ? take : ""}⁺ + ${take > 1 ? take : ""}e⁻`,
          electrons: take,
          value_kJ: stages ? stages.reduce((s, e) => s + e, 0) * EV_TO_KJ_PER_MOL : null,
          source: "nist-asd",
        });
      } else {
        const n = -take;
        const ea = n === 1 ? tables.electronAffinity(atom.Z) : undefined;
        entries.push({
          kind: "attachment",
          atom: atom.id,
          label: `${sym} + ${n > 1 ? n : ""}e⁻ → ${sym}${n > 1 ? n : ""}⁻`,
          electrons: n,
          value_kJ: ea !== undefined ? -ea * EV_TO_KJ_PER_MOL : null,
          source: "nasa-glenn-thermo",
        });
      }
    }
  }

  for (const bond of validBonds(molecule)) {
    const order = bond.dative ? 1 : bond.order;
    const a = symbol(bond.a);
    const b = symbol(bond.b);
    const [first, second] = [a, b].sort();
    const table = tables.bondEnergy(first!, second!, order);
    entries.push({
      kind: "bond",
      bond: bond.id,
      atoms: [bond.a, bond.b],
      label: bond.dative ? `${a} → ${b}` : `${a}${BOND_SYMBOL[order]}${b}`,
      order,
      dative: bond.dative ?? false,
      value_kJ: table ? -table.value_kJ : null,
      source: "nasa-glenn-thermo",
      ...(table ? { derivation: `${table.derivation} (${table.derived_from})` } : {}),
    });
  }

  const known = entries.filter((e) => e.value_kJ !== null).map((e) => e.value_kJ!);
  const total = known.reduce((s, v) => s + v, 0);
  const energyIn = known.filter((v) => v > 0).reduce((s, v) => s + v, 0);
  const energyOut = known.filter((v) => v < 0).reduce((s, v) => s + v, 0);
  const missing = entries.length - known.length;
  return {
    entries,
    total_kJ: total,
    energyIn_kJ: energyIn,
    energyOut_kJ: energyOut,
    complete: missing === 0,
    missing,
    closureError_kJ: Math.abs(energyIn + energyOut - total),
    notEstimated: ["promotion-included", "strain", "repulsion", "spin-coupling"],
  };
}
