/**
 * Molecule model and Lewis electron accounting (docs/SPEC.md §4.4; ADR 0006).
 *
 * The builder never refuses a structure. Every check reports a status instead of throwing,
 * so unusual and unstable combinations can be built and inspected.
 *
 * Counting rules (all per atom):
 * - V: valence electrons of the neutral atom, by block (data/manifest.json, "valence-by-block").
 * - q: the atom's charge as set by the user. The atom then owns V − q valence electrons.
 *   q > V (core ionization, e.g. Na²⁺) is outside the Lewis valence model: the atom is reported
 *   as "charge-exceeds-valence", its spin is not assessed (spinModel "not-assessed", 0 unpaired)
 *   and it is never reported as over-bonded.
 * - Covalent bond of order k: the atom contributes k electrons and shares 2k.
 *   Dative bond: the donor contributes 2 electrons, the acceptor 0; one shared pair.
 * - Nonbonding electrons N = V − q − contributed.  N < 0 (with V − q ≥ 0) means the atom is over-bonded.
 * - Formal charge = V − N − shared/2  (equals q, +1 per dative bond donated, −1 per dative bond accepted).
 * - Nonbonding orbitals F = valence orbitals − orbitals used by bonds (a bond of order k uses k).
 * - Main-group atoms: the N electrons fill the F orbitals, first one pair in the lowest (s-like)
 *   orbital, then the rest by Hund's rule. This reproduces the ground-state spin of the free
 *   main-group atoms (C: 2 unpaired, B: 1) and of radicals such as CH, NH, OH and CH3. Known
 *   exception: CH2 is a triplet in reality, the rule gives a singlet.
 * - d-block atoms: bonds are assumed to use the s and p orbitals first, so the free (n−1)d
 *   orbitals are dFree = 5 − max(0, used − 4). N fills them first by Hund's rule (singly, then
 *   pairing); electrons beyond 2·dFree go to the free s/p orbitals by the main-group rule (an ns
 *   pair first, then Hund over p). This gives d¹⁰ Zn²⁺, Cu⁺ and Zn in ZnCl2 no unpaired electrons,
 *   Cu²⁺ (d⁹) one, Ni²⁺ (d⁸) two and Fe³⁺ (d⁵) five.
 * - f-block atoms: the same with (n−2)f first (fFree = 7 − max(0, used − 9)), then (n−1)d, then
 *   s/p (Gd³⁺: 4f⁷, seven unpaired).
 * - If N > 2F the extra electrons are counted as pairs (expanded valence shell).
 * - A free, uncharged atom without bonds takes its unpaired electrons from the ground-state data.
 * - d and f block atoms with bonds or a charge: the split into pairs and unpaired electrons is an
 *   estimate (spinModel "estimate"): high-spin, with no ligand-field splitting, so low-spin
 *   complexes are not described.
 *
 * Multiplicity parity is checked against the total electron count Σ(Z − q), all electrons.
 */

export interface AtomInfo {
  readonly Z: number;
  readonly symbol: string;
  readonly period: number;
  readonly block: "s" | "p" | "d" | "f";
  /** Valence electrons of the neutral atom (element.glyph.valence_electrons). */
  readonly valenceElectrons: number;
  /** Unpaired electrons of the free atom's ground state (element.ground_state.unpaired_electrons). */
  readonly groundStateUnpaired: number;
}

export type BondOrder = 1 | 2 | 3;

export interface MoleculeAtom {
  readonly id: string;
  readonly Z: number;
  /** Charge placed on this atom by the user; the molecule's charge is the sum. */
  readonly charge: number;
}

export interface MoleculeBond {
  readonly id: string;
  readonly a: string;
  readonly b: string;
  readonly order: BondOrder;
  /** Dative (coordinate) bond: both electrons come from atom `a` (the donor). Order is 1. */
  readonly dative?: boolean;
}

export interface Molecule {
  readonly atoms: readonly MoleculeAtom[];
  readonly bonds: readonly MoleculeBond[];
  /** Spin multiplicity 2S+1 requested by the user; undefined = use the Lewis/Hund estimate. */
  readonly multiplicity?: number;
}

export type ShellStatus =
  | "complete" // octet / duet / 18 electrons reached exactly
  | "deficient" // fewer electrons than the target (e.g. B in BF3)
  | "expanded" // more than the target, period ≥ 3 (e.g. S in SF6)
  | "exceeded" // more than the target in period 1–2: not possible for a real ground state
  | "empty" // no valence electrons left (e.g. Na⁺)
  | "not-assessed"; // f-block: no simple electron-count rule

export interface AtomAccount {
  readonly id: string;
  readonly symbol: string;
  readonly valenceElectrons: number;
  readonly charge: number;
  /** Electrons this atom puts into bonds. */
  readonly contributed: number;
  /** Electrons in bonds around this atom (2 per shared pair). */
  readonly shared: number;
  readonly nonbonding: number;
  readonly lonePairs: number;
  readonly unpaired: number;
  /** Empty places in the nonbonding orbitals (2 per empty orbital, 1 per half-filled orbital). */
  readonly emptySlots: number;
  readonly formalCharge: number;
  /** Electrons counted around the atom: nonbonding + shared. */
  readonly electronCount: number;
  readonly target: number | null;
  readonly status: ShellStatus;
  /** σ neighbours (one per bonded atom, whatever the bond order). */
  readonly neighbours: number;
  /** More electrons in bonds than the atom owns (V − q ≥ 0 but N < 0). */
  readonly overbonded: boolean;
  /** Charge above the valence electron count (q > V): core ionization, outside the Lewis model. */
  readonly chargeExceedsValence: boolean;
  /** How the pairs / unpaired split was obtained ("not-assessed" when q > V). */
  readonly spinModel: "ground-state-data" | "lewis-hund" | "estimate" | "not-assessed";
}

export interface MoleculeAccount {
  readonly atoms: readonly AtomAccount[];
  readonly charge: number;
  readonly totalValenceElectrons: number;
  /** All electrons, Σ(Z − q) over the atoms; the multiplicity parity is checked against it. */
  readonly totalElectrons: number;
  readonly unpairedElectrons: number;
  /** Multiplicity from the Lewis structure with Hund's rule on each atom (all unpaired spins parallel). */
  readonly lewisMultiplicity: number;
  readonly multiplicity: number;
  readonly multiplicitySource: "lewis-hund" | "user";
  readonly issues: readonly MoleculeIssue[];
}

export type MoleculeIssue =
  | { readonly kind: "overbonded"; readonly atom: string }
  | { readonly kind: "charge-exceeds-valence"; readonly atom: string }
  | { readonly kind: "multiplicity-parity"; readonly requested: number; readonly electrons: number }
  | { readonly kind: "multiplicity-needs-promotion"; readonly requested: number; readonly lewisUnpaired: number }
  | { readonly kind: "unknown-atom"; readonly atom: string }
  | { readonly kind: "bond-to-missing-atom"; readonly bond: string }
  | { readonly kind: "self-bond"; readonly bond: string }
  | { readonly kind: "duplicate-bond"; readonly bond: string }
  | { readonly kind: "disconnected"; readonly fragments: number };

/** Valence orbitals (s + p, plus d for the d block, plus f for the f block; 1s only in period 1). */
export function valenceOrbitals(info: AtomInfo): number {
  if (info.period === 1) return 1;
  if (info.block === "d") return 9;
  if (info.block === "f") return 16;
  return 4;
}

/** Electron count that closes the valence shell: 2 (H, He), 8 (s/p), 18 (d); f block not assessed. */
export function shellTarget(info: AtomInfo): number | null {
  if (info.period === 1) return 2;
  if (info.block === "d") return 18;
  if (info.block === "f") return null;
  return 8;
}

/** Bonds that are well formed (both atoms exist, not a self bond, first bond between a pair). */
export function validBonds(molecule: Molecule): MoleculeBond[] {
  const ids = new Set(molecule.atoms.map((a) => a.id));
  const seen = new Set<string>();
  return molecule.bonds.filter((b) => {
    if (!ids.has(b.a) || !ids.has(b.b) || b.a === b.b) return false;
    const key = [b.a, b.b].sort().join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Connected components of the bond graph, as lists of atom ids. */
export function fragments(molecule: Molecule): string[][] {
  const adjacency = new Map(molecule.atoms.map((a) => [a.id, [] as string[]]));
  for (const b of validBonds(molecule)) {
    adjacency.get(b.a)?.push(b.b);
    adjacency.get(b.b)?.push(b.a);
  }
  const seen = new Set<string>();
  const result: string[][] = [];
  for (const atom of molecule.atoms) {
    if (seen.has(atom.id)) continue;
    const stack = [atom.id];
    const component: string[] = [];
    seen.add(atom.id);
    while (stack.length > 0) {
      const id = stack.pop()!;
      component.push(id);
      for (const next of adjacency.get(id) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    result.push(component);
  }
  return result;
}

/** Unpaired electrons when n electrons fill k degenerate orbitals by Hund's rule (n ≤ 2k). */
function hundUnpaired(n: number, k: number): number {
  return Math.max(0, Math.min(n, 2 * k - n));
}

/** Main-group rule: one pair in the s-like orbital first, then Hund's rule over the other F − 1. */
function mainGroupUnpaired(n: number, F: number): number {
  if (n > 2 * F) return n % 2;
  if (n >= 2 && F >= 2) return hundUnpaired(n - 2, F - 1);
  return hundUnpaired(n, F);
}

/**
 * d and f block rule: bonds use the s and p orbitals first, then (n−1)d, then (n−2)f. The
 * nonbonding electrons fill the free (n−2)f orbitals (f block only), then the free (n−1)d
 * orbitals, each by Hund's rule, and the rest go to the free s/p orbitals by the main-group rule.
 */
function innerShellUnpaired(n: number, block: "d" | "f", orbitalsUsed: number): number {
  const spFree = Math.max(0, 4 - orbitalsUsed);
  const dFree = Math.max(0, 5 - Math.max(0, orbitalsUsed - 4));
  const fFree = block === "f" ? Math.max(0, 7 - Math.max(0, orbitalsUsed - 9)) : 0;
  if (n > 2 * (fFree + dFree + spFree)) return n % 2;
  const inF = Math.min(n, 2 * fFree);
  const inD = Math.min(n - inF, 2 * dFree);
  return hundUnpaired(inF, fFree) + hundUnpaired(inD, dFree) + mainGroupUnpaired(n - inF - inD, spFree);
}

export function accountAtom(
  atom: MoleculeAtom,
  info: AtomInfo,
  bonds: readonly MoleculeBond[],
): AtomAccount {
  let contributed = 0;
  let sharedPairs = 0;
  let orbitalsUsed = 0;
  let neighbours = 0;
  for (const bond of bonds) {
    if (bond.a !== atom.id && bond.b !== atom.id) continue;
    neighbours++;
    if (bond.dative) {
      contributed += bond.a === atom.id ? 2 : 0;
      sharedPairs += 1;
      orbitalsUsed += 1;
    } else {
      contributed += bond.order;
      sharedPairs += bond.order;
      orbitalsUsed += bond.order;
    }
  }
  const V = info.valenceElectrons;
  const chargeExceedsValence = atom.charge > V;
  const nonbondingRaw = V - atom.charge - contributed;
  const overbonded = !chargeExceedsValence && nonbondingRaw < 0;
  const N = Math.max(0, nonbondingRaw);
  const F = Math.max(0, valenceOrbitals(info) - orbitalsUsed);

  let unpaired: number;
  let spinModel: AtomAccount["spinModel"];
  if (chargeExceedsValence) {
    unpaired = 0;
    spinModel = "not-assessed";
  } else if (neighbours === 0 && atom.charge === 0) {
    unpaired = info.groundStateUnpaired;
    spinModel = "ground-state-data";
  } else if (info.block === "d" || info.block === "f") {
    unpaired = innerShellUnpaired(N, info.block, orbitalsUsed);
    spinModel = "estimate";
  } else {
    unpaired = mainGroupUnpaired(N, F);
    spinModel = "lewis-hund";
  }
  const emptySlots = Math.max(0, 2 * F - N);
  const lonePairs = (N - unpaired) / 2;
  const shared = 2 * sharedPairs;
  const electronCount = N + shared;
  const target = shellTarget(info);

  let status: ShellStatus;
  if (target === null) status = "not-assessed";
  else if (electronCount === 0) status = "empty";
  else if (electronCount === target) status = "complete";
  else if (electronCount < target) status = "deficient";
  else status = info.period >= 3 ? "expanded" : "exceeded";

  return {
    id: atom.id,
    symbol: info.symbol,
    valenceElectrons: V,
    charge: atom.charge,
    contributed,
    shared,
    nonbonding: N,
    lonePairs,
    unpaired,
    emptySlots,
    formalCharge: V - nonbondingRaw - sharedPairs,
    electronCount,
    target,
    status,
    neighbours,
    overbonded,
    chargeExceedsValence,
    spinModel,
  };
}

export function accountMolecule(molecule: Molecule, infoOf: (Z: number) => AtomInfo | undefined): MoleculeAccount {
  const issues: MoleculeIssue[] = [];
  const ids = new Set(molecule.atoms.map((a) => a.id));
  const seen = new Set<string>();
  for (const b of molecule.bonds) {
    if (!ids.has(b.a) || !ids.has(b.b)) issues.push({ kind: "bond-to-missing-atom", bond: b.id });
    else if (b.a === b.b) issues.push({ kind: "self-bond", bond: b.id });
    else {
      const key = [b.a, b.b].sort().join("|");
      if (seen.has(key)) issues.push({ kind: "duplicate-bond", bond: b.id });
      seen.add(key);
    }
  }
  const bonds = validBonds(molecule);

  const atoms: AtomAccount[] = [];
  for (const atom of molecule.atoms) {
    const info = infoOf(atom.Z);
    if (!info) {
      issues.push({ kind: "unknown-atom", atom: atom.id });
      continue;
    }
    const account = accountAtom(atom, info, bonds);
    if (account.chargeExceedsValence) issues.push({ kind: "charge-exceeds-valence", atom: atom.id });
    else if (account.overbonded) issues.push({ kind: "overbonded", atom: atom.id });
    atoms.push(account);
  }

  const parts = fragments(molecule);
  if (parts.length > 1) issues.push({ kind: "disconnected", fragments: parts.length });

  const charge = molecule.atoms.reduce((s, a) => s + a.charge, 0);
  const totalValenceElectrons = atoms.reduce((s, a) => s + a.valenceElectrons - a.charge, 0);
  const totalElectrons = molecule.atoms.reduce((s, a) => s + a.Z - a.charge, 0);
  // A charge above Z leaves a negative electron count: reported as charge-exceeds-valence above.
  const electronCountDefined = molecule.atoms.every((a) => a.charge <= a.Z);
  const unpairedElectrons = atoms.reduce((s, a) => s + a.unpaired, 0);
  // Core-ionized atoms (q > V) have no spin estimate, so a promotion cannot be judged.
  const spinAssessed = atoms.every((a) => a.spinModel !== "not-assessed");
  // When some spin is not assessed, the unpaired count can have the wrong parity; fall back to the
  // lowest multiplicity that matches the total electron count (1 for even, 2 for odd).
  const lewisMultiplicity =
    !spinAssessed && electronCountDefined && parity(unpairedElectrons) !== parity(totalElectrons)
      ? unpairedElectrons + 2
      : unpairedElectrons + 1;

  let multiplicity = lewisMultiplicity;
  let multiplicitySource: MoleculeAccount["multiplicitySource"] = "lewis-hund";
  if (molecule.multiplicity !== undefined) {
    multiplicity = molecule.multiplicity;
    multiplicitySource = "user";
    // 2S+1 − 1 = number of unpaired electrons must have the parity of the total electron count.
    if (electronCountDefined && parity(multiplicity - 1) !== parity(totalElectrons)) {
      issues.push({ kind: "multiplicity-parity", requested: multiplicity, electrons: totalElectrons });
    } else if (spinAssessed && multiplicity - 1 > unpairedElectrons) {
      issues.push({ kind: "multiplicity-needs-promotion", requested: multiplicity, lewisUnpaired: unpairedElectrons });
    }
  }

  return {
    atoms,
    charge,
    totalValenceElectrons,
    totalElectrons,
    unpairedElectrons,
    lewisMultiplicity,
    multiplicity,
    multiplicitySource,
    issues,
  };
}

/** 0 for even, 1 for odd, also for negative integers (JavaScript's % keeps the sign). */
function parity(n: number): number {
  return ((n % 2) + 2) % 2;
}

/** Hill-system molecular formula (C first, then H, then alphabetical; alphabetical if no C). */
export function molecularFormula(molecule: Molecule, symbolOf: (Z: number) => string): string {
  const counts = new Map<string, number>();
  for (const a of molecule.atoms) {
    const s = symbolOf(a.Z);
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const symbols = [...counts.keys()].sort();
  const ordered = counts.has("C")
    ? ["C", ...(counts.has("H") ? ["H"] : []), ...symbols.filter((s) => s !== "C" && s !== "H")]
    : symbols;
  return ordered.map((s) => s + (counts.get(s)! > 1 ? String(counts.get(s)) : "")).join("");
}
