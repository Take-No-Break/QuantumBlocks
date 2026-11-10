/**
 * Builder helpers: bond proposal and starting templates (docs/SPEC.md §4.4).
 */

import type { AtomInfo, BondOrder, Molecule, MoleculeBond } from "./molecule.js";

/**
 * Usual number of covalent bonds of a main-group atom with e valence electrons (after its charge):
 * min(e, 8 − e) in periods 2–7, min(e, 2 − e) in period 1. d and f block atoms get no proposal.
 */
export function typicalValence(info: AtomInfo, charge: number): number | null {
  if (info.block === "d" || info.block === "f") return null;
  const e = info.valenceElectrons - charge;
  const shell = info.period === 1 ? 2 : 8;
  if (e < 0 || e > shell) return 0;
  return Math.min(e, shell - e);
}

interface Heavy {
  readonly id: string;
  readonly Z: number;
  readonly valence: number;
}

interface TreeEdge {
  readonly host: number;
  readonly atom: number;
}

/** Skeleton trees examined before the search settles for the best one found (keeps the UI responsive). */
const TREE_SEARCH_LIMIT = 20000;

/**
 * Proposes bonds for the atoms of a molecule, ignoring its current bonds.
 *
 * Deterministic and labelled as a heuristic in the UI. Atoms are classed by their typical valence
 * (typicalValence): 0 or no value (noble gases, closed-shell ions, d and f block) stay unbonded;
 * 1 are monovalent (H, halogens, O⁻); ≥ 2 are heavy atoms.
 * 1. Skeleton. The heavy atoms are taken in order of typical valence (largest first, ties by input
 *    order) and each bonds to one heavy atom already placed that has free valence left:
 *    - a host with higher typical valence is preferred (heteroatoms bond to carbon, not to each other);
 *    - an atom of the same valence (chain growth, e.g. C to C) prefers the host with the most free
 *      valence, so carbon chains grow at their ends;
 *    - a substituent of lower valence (O or N on carbon) prefers a host that already carries the
 *      same element, then the host with the fewest substituents, then the host with the least free
 *      valence (an inner atom): CH3–C(=O)–OH, (CH3)2C=O, H2N–CH2–COOH.
 *    If no placed atom has free valence, the atom starts a new fragment.
 * 2. Multiple bonds. With S the free valence left on the skeleton and M the number of monovalent
 *    atoms, π = ⌊(S − M)/2⌋ bond-order raises leave exactly M free valences (M + 1 when S − M is
 *    odd: one radical is unavoidable). Raises go first to the bond whose ends have the smallest
 *    typical-valence sum (C=O before C=N before C=C, ties by skeleton order), and a raise is kept
 *    only if the remaining raises still fit. The most raises a skeleton can take is computed
 *    exactly by leaf peeling (maximum b-matching on a forest).
 * 3. If a skeleton cannot take all π raises, the choices of step 1 are revisited in their order of
 *    preference (depth first, at most TREE_SEARCH_LIMIT skeletons); the first skeleton that takes
 *    them all wins, otherwise the first one that takes the most.
 * 4. Monovalent atoms, in input order, bond to the skeleton atoms with free valence left, in
 *    skeleton order. Monovalent atoms left over bond to each other in pairs (H–H, H–Cl, Na–Cl).
 * Rings are never closed, so benzene and other cyclic molecules should start from a template.
 */
export function proposeBonds(molecule: Molecule, infoOf: (Z: number) => AtomInfo | undefined): MoleculeBond[] {
  const heavy: Heavy[] = [];
  const monovalent: string[] = [];
  for (const atom of molecule.atoms) {
    const info = infoOf(atom.Z);
    const valence = info ? typicalValence(info, atom.charge) : null;
    if (valence === null || valence <= 0) continue;
    if (valence === 1) monovalent.push(atom.id);
    else heavy.push({ id: atom.id, Z: atom.Z, valence });
  }
  // Array.prototype.sort is stable: ties keep the input order.
  heavy.sort((a, b) => b.valence - a.valence);

  const skeleton = bestSkeleton(heavy, monovalent.length);
  const free = heavy.map((h) => h.valence);
  for (const e of skeleton.edges) {
    free[e.host]!--;
    free[e.atom]!--;
  }
  const orders = skeleton.edges.map(() => 1);
  placeMultipleBonds(heavy, skeleton.edges, free, orders, skeleton.raises);

  const bonds: { a: string; b: string; order: BondOrder }[] = skeleton.edges.map((e, k) => ({
    a: heavy[e.host]!.id,
    b: heavy[e.atom]!.id,
    order: orders[k] as BondOrder,
  }));
  const left = [...monovalent];
  heavy.forEach((h, index) => {
    while (free[index]! > 0 && left.length > 0) {
      bonds.push({ a: h.id, b: left.shift()!, order: 1 });
      free[index]!--;
    }
  });
  while (left.length >= 2) bonds.push({ a: left.shift()!, b: left.shift()!, order: 1 });
  return bonds.map((b, i) => ({ id: `p${i + 1}`, ...b }));
}

/** π raises wanted for a skeleton: ⌊(S − M)/2⌋, S = free valence left, M = monovalent atoms. */
function wantedRaises(heavy: readonly Heavy[], edges: number, monovalent: number): number {
  const free = heavy.reduce((s, h) => s + h.valence, 0) - 2 * edges;
  return Math.max(0, Math.floor((free - monovalent) / 2));
}

/**
 * Depth-first search over skeletons in order of preference (see proposeBonds). Returns the first
 * skeleton that takes all wanted π raises, or the first one that takes the most.
 */
function bestSkeleton(heavy: readonly Heavy[], monovalent: number): { edges: TreeEdge[]; raises: number } {
  const n = heavy.length;
  const free = heavy.map((h) => h.valence);
  const neighbours: number[][] = heavy.map(() => []);
  const edges: TreeEdge[] = [];
  let best: { edges: TreeEdge[]; raises: number } | undefined;
  let examined = 0;
  let done = false;

  const visit = (i: number): void => {
    if (i === n) {
      examined++;
      const wanted = wantedRaises(heavy, edges.length, monovalent);
      const raises = Math.min(wanted, maxRaises(n, edges, free));
      if (!best || raises > best.raises) best = { edges: [...edges], raises };
      if (raises === wanted || examined >= TREE_SEARCH_LIMIT) done = true;
      return;
    }
    const hosts = hostPreference(heavy, i, free, neighbours);
    if (hosts.length === 0) {
      visit(i + 1); // starts a new fragment
      return;
    }
    for (const host of hosts) {
      edges.push({ host, atom: i });
      free[host]!--;
      free[i]!--;
      neighbours[host]!.push(i);
      neighbours[i]!.push(host);
      visit(i + 1);
      neighbours[i]!.pop();
      neighbours[host]!.pop();
      free[i]!++;
      free[host]!++;
      edges.pop();
      if (done) return;
    }
  };
  visit(0);
  return best ?? { edges: [], raises: 0 };
}

/** Placed heavy atoms (index < i) with free valence left, most preferred host first. */
function hostPreference(heavy: readonly Heavy[], i: number, free: readonly number[], neighbours: readonly (readonly number[])[]): number[] {
  const atom = heavy[i]!;
  const substituents = (h: number) => neighbours[h]!.filter((x) => heavy[x]!.valence < heavy[h]!.valence).length;
  const sameElement = (h: number) => neighbours[h]!.filter((x) => heavy[x]!.Z === atom.Z).length;
  const hosts: number[] = [];
  for (let h = 0; h < i; h++) if (free[h]! > 0) hosts.push(h);
  return hosts.sort((x, y) => {
    const vx = heavy[x]!.valence;
    const vy = heavy[y]!.valence;
    if (vx !== vy) return vy - vx;
    if (atom.valence >= vx) return free[y]! - free[x]! || x - y;
    return sameElement(y) - sameElement(x) || substituents(x) - substituents(y) || free[x]! - free[y]! || x - y;
  });
}

/**
 * Most bond-order raises a forest can take, each bond up to order 3 and each atom up to its free
 * valence: exact maximum b-matching by leaf peeling (saturating a leaf's only bond is optimal).
 */
function maxRaises(n: number, edges: readonly TreeEdge[], free: readonly number[], orders?: readonly number[]): number {
  const left = [...free];
  const incident: number[][] = Array.from({ length: n }, () => []);
  edges.forEach((e, k) => {
    incident[e.host]!.push(k);
    incident[e.atom]!.push(k);
  });
  const degree = incident.map((list) => list.length);
  const removed = edges.map(() => false);
  const leaves: number[] = [];
  for (let v = 0; v < n; v++) if (degree[v] === 1) leaves.push(v);
  let total = 0;
  while (leaves.length > 0) {
    const v = leaves.pop()!;
    if (degree[v] !== 1) continue;
    const k = incident[v]!.find((e) => !removed[e])!;
    const edge = edges[k]!;
    const u = edge.host === v ? edge.atom : edge.host;
    const raise = Math.max(0, Math.min(3 - (orders?.[k] ?? 1), left[v]!, left[u]!));
    total += raise;
    left[v]! -= raise;
    left[u]! -= raise;
    removed[k] = true;
    degree[v]!--;
    degree[u]!--;
    if (degree[u] === 1) leaves.push(u);
  }
  return total;
}

/**
 * Raises bond orders `raises` times, preferring bonds whose ends have the smallest typical-valence
 * sum; a raise is kept only if the remaining raises still fit (checked with maxRaises).
 */
function placeMultipleBonds(heavy: readonly Heavy[], edges: readonly TreeEdge[], free: number[], orders: number[], raises: number): void {
  const ranked = edges
    .map((e, k) => ({ k, weight: heavy[e.host]!.valence + heavy[e.atom]!.valence }))
    .sort((x, y) => x.weight - y.weight || x.k - y.k)
    .map((x) => x.k);
  for (let placed = 0; placed < raises; placed++) {
    let raised = false;
    for (const k of ranked) {
      const e = edges[k]!;
      if (orders[k]! >= 3 || free[e.host]! < 1 || free[e.atom]! < 1) continue;
      orders[k]!++;
      free[e.host]!--;
      free[e.atom]!--;
      if (maxRaises(heavy.length, edges, free, orders) >= raises - placed - 1) {
        raised = true;
        break;
      }
      orders[k]!--;
      free[e.host]!++;
      free[e.atom]!++;
    }
    if (!raised) return;
  }
}

export interface MoleculeTemplate {
  readonly id: string;
  /** Element symbols of the atoms, in order. */
  readonly atoms: readonly string[];
  /** Bonds as "i-j" (single), "i=j" (double), "i#j" (triple) or "i>j" (dative, i donates). */
  readonly bonds: readonly string[];
  /** Charges by atom index. */
  readonly charges?: Readonly<Record<number, number>>;
  /** Short note on what the Lewis model gets wrong for this molecule, as an i18n key suffix. */
  readonly caveat?: string;
}

const ring6 = ["0-1", "1=2", "2-3", "3=4", "4-5", "5=0"];

export const TEMPLATES: readonly MoleculeTemplate[] = [
  { id: "H2", atoms: ["H", "H"], bonds: ["0-1"] },
  { id: "H2O", atoms: ["O", "H", "H"], bonds: ["0-1", "0-2"] },
  { id: "CO2", atoms: ["C", "O", "O"], bonds: ["0=1", "0=2"] },
  { id: "CH4", atoms: ["C", "H", "H", "H", "H"], bonds: ["0-1", "0-2", "0-3", "0-4"] },
  { id: "NH3", atoms: ["N", "H", "H", "H"], bonds: ["0-1", "0-2", "0-3"] },
  { id: "O2", atoms: ["O", "O"], bonds: ["0=1"], caveat: "o2Triplet" },
  { id: "N2", atoms: ["N", "N"], bonds: ["0#1"] },
  {
    id: "C6H6",
    atoms: ["C", "C", "C", "C", "C", "C", "H", "H", "H", "H", "H", "H"],
    bonds: [...ring6, "0-6", "1-7", "2-8", "3-9", "4-10", "5-11"],
    caveat: "benzeneKekule",
  },
  { id: "C2H4", atoms: ["C", "C", "H", "H", "H", "H"], bonds: ["0=1", "0-2", "0-3", "1-4", "1-5"] },
  { id: "C2H2", atoms: ["C", "C", "H", "H"], bonds: ["0#1", "0-2", "1-3"] },
  { id: "CH2O", atoms: ["C", "O", "H", "H"], bonds: ["0=1", "0-2", "0-3"] },
  { id: "HCN", atoms: ["C", "N", "H"], bonds: ["0#1", "0-2"] },
  { id: "CO", atoms: ["C", "O"], bonds: ["0#1"], charges: { 0: -1, 1: 1 } },
  { id: "HCl", atoms: ["Cl", "H"], bonds: ["0-1"] },
  { id: "BF3", atoms: ["B", "F", "F", "F"], bonds: ["0-1", "0-2", "0-3"] },
  { id: "H3NBF3", atoms: ["N", "B", "H", "H", "H", "F", "F", "F"], bonds: ["0>1", "0-2", "0-3", "0-4", "1-5", "1-6", "1-7"] },
  { id: "SF6", atoms: ["S", "F", "F", "F", "F", "F", "F"], bonds: ["0-1", "0-2", "0-3", "0-4", "0-5", "0-6"] },
  { id: "XeF4", atoms: ["Xe", "F", "F", "F", "F"], bonds: ["0-1", "0-2", "0-3", "0-4"] },
  { id: "NH4+", atoms: ["N", "H", "H", "H", "H"], bonds: ["0-1", "0-2", "0-3", "0-4"], charges: { 0: 1 } },
  { id: "OH-", atoms: ["O", "H"], bonds: ["0-1"], charges: { 0: -1 } },
  { id: "CH3", atoms: ["C", "H", "H", "H"], bonds: ["0-1", "0-2", "0-3"], caveat: "methylPlanar" },
  { id: "NO", atoms: ["N", "O"], bonds: ["0=1"] },
  { id: "NaCl", atoms: ["Na", "Cl"], bonds: [], charges: { 0: 1, 1: -1 } },
];

/** Turns a template into a molecule; returns undefined if a symbol is unknown. */
export function moleculeFromTemplate(template: MoleculeTemplate, zOf: (symbol: string) => number | undefined, prefix = "t"): Molecule | undefined {
  const atoms = [];
  for (const [i, symbol] of template.atoms.entries()) {
    const Z = zOf(symbol);
    if (Z === undefined) return undefined;
    atoms.push({ id: `${prefix}${i}`, Z, charge: template.charges?.[i] ?? 0 });
  }
  const bonds: MoleculeBond[] = template.bonds.map((text, i) => {
    const match = /^(\d+)([-=#>])(\d+)$/.exec(text);
    if (!match) throw new Error(`Bad bond "${text}" in template ${template.id}`);
    const [, a, op, b] = match as unknown as [string, string, string, string];
    return {
      id: `${prefix}b${i}`,
      a: `${prefix}${a}`,
      b: `${prefix}${b}`,
      order: (op === "=" ? 2 : op === "#" ? 3 : 1) as BondOrder,
      ...(op === ">" ? { dative: true } : {}),
    };
  });
  return { atoms, bonds };
}
