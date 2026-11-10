/**
 * VSEPR shapes and 3D coordinates for the builder (docs/SPEC.md §10 Phase 3; ADR 0006).
 *
 * Electron domains around an atom: one per bonded neighbour (a multiple bond is one domain),
 * one per lone pair, and one for an unpaired electron. For d and f block atoms only the
 * neighbours count (their d / f electrons are not stereochemically active in this model).
 *
 * Domains are placed on the ideal polyhedron for their number (2 linear … 6 octahedral).
 * Lone pairs take the equatorial positions of a trigonal bipyramid and trans positions of an
 * octahedron. Angles are the IDEAL angles of the polyhedron; real molecules deviate
 * (H2O: 104.5° measured vs 109.47° ideal). Unpaired electrons count as a full domain, so CH3•
 * comes out pyramidal although it is planar in reality.
 *
 * Coordinates: a tree placement (fused-ring bonds first, then ring bonds, then chain bonds) aligns
 * each atom's polyhedron to its parent bond and twists it about that bond. Ring bonds get the
 * torsion that closes their smallest ring (cis where both atoms are flat, otherwise the alternating
 * crown twist: the chair for six, an envelope for five; fused rings trans), chain bonds are placed
 * trans, and each atom's handedness is chosen so fused and bridged rings can close. Several starts
 * (different roots; seeded variants with flipped ring phases, mirror choices and a small
 * deterministic perturbation) are relaxed (bond lengths, ideal angles between all domains,
 * non-bonded repulsion, planarity) and the lowest-energy start without close contacts is kept.
 * Lone pairs and unpaired electrons are carried as dummy points, so their directions come out of
 * the same relaxation. Disconnected fragments are relaxed separately and laid out side by side
 * along x. There are no torsion terms: conformations are model starts, not conformer searches.
 */

import type { AtomAccount, AtomInfo, Molecule } from "./molecule.js";
import { validBonds } from "./molecule.js";

export type Vec3 = readonly [number, number, number];

export type VseprShape =
  | "single-atom"
  | "terminal"
  | "linear"
  | "trigonal-planar"
  | "bent"
  | "tetrahedral"
  | "trigonal-pyramidal"
  | "trigonal-bipyramidal"
  | "seesaw"
  | "t-shaped"
  | "octahedral"
  | "square-pyramidal"
  | "square-planar"
  | "beyond-vsepr";

const s3 = 1 / Math.sqrt(3);
const TEMPLATES: Readonly<Record<number, readonly Vec3[]>> = {
  1: [[0, 0, 1]],
  2: [[0, 0, 1], [0, 0, -1]],
  3: [[1, 0, 0], [-0.5, Math.sqrt(3) / 2, 0], [-0.5, -Math.sqrt(3) / 2, 0]],
  4: [[s3, s3, s3], [s3, -s3, -s3], [-s3, s3, -s3], [-s3, -s3, s3]],
  // Trigonal bipyramid: equatorial slots first (lone pairs go there), then axial.
  5: [[1, 0, 0], [-0.5, Math.sqrt(3) / 2, 0], [-0.5, -Math.sqrt(3) / 2, 0], [0, 0, 1], [0, 0, -1]],
  // Octahedron as trans pairs, so lone pairs filling the first slots end up trans:
  // AX5E square pyramidal, AX4E2 square planar, AX3E3 T-shaped, AX2E4 linear.
  6: [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]],
};

const SHAPES: Readonly<Record<number, Readonly<Record<number, VseprShape>>>> = {
  2: { 0: "linear", 1: "terminal" },
  3: { 0: "trigonal-planar", 1: "bent", 2: "terminal" },
  4: { 0: "tetrahedral", 1: "trigonal-pyramidal", 2: "bent", 3: "terminal" },
  5: { 0: "trigonal-bipyramidal", 1: "seesaw", 2: "t-shaped", 3: "linear", 4: "terminal" },
  6: { 0: "octahedral", 1: "square-pyramidal", 2: "square-planar", 3: "t-shaped", 4: "linear", 5: "terminal" },
};

export interface DomainCount {
  readonly neighbours: number;
  readonly lonePairs: number;
  readonly radicals: number;
}

export function domainCount(account: AtomAccount, info: AtomInfo): DomainCount {
  if (info.block === "d" || info.block === "f") return { neighbours: account.neighbours, lonePairs: 0, radicals: 0 };
  return { neighbours: account.neighbours, lonePairs: account.lonePairs, radicals: account.unpaired > 0 ? 1 : 0 };
}

export function vseprShape({ neighbours, lonePairs, radicals }: DomainCount): VseprShape {
  const steric = neighbours + lonePairs + radicals;
  if (neighbours === 0) return "single-atom";
  if (neighbours === 1) return "terminal";
  if (steric > 6) return "beyond-vsepr";
  return SHAPES[steric]?.[steric - neighbours] ?? "beyond-vsepr";
}

/** Unit vectors for n domains: the VSEPR polyhedron, or a Fibonacci sphere beyond six. */
export function domainDirections(n: number): Vec3[] {
  const template = TEMPLATES[n];
  if (template) return template.map((v) => [...v] as unknown as Vec3);
  return Array.from({ length: n }, (_, i) => {
    const z = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - z * z);
    const phi = i * Math.PI * (3 - Math.sqrt(5));
    return [r * Math.cos(phi), r * Math.sin(phi), z] as Vec3;
  });
}

// ---------- small vector helpers ----------
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const n = norm(a);
  return n > 0 ? scale(a, 1 / n) : [0, 0, 1];
};
/** Component of `v` perpendicular to the unit vector `axis`. */
const perpendicular = (v: Vec3, axis: Vec3): Vec3 => sub(v, scale(axis, dot(v, axis)));
/** Signed angle from `a` to `b` about the unit vector `axis` (both perpendicular to it). */
const signedAngle = (a: Vec3, b: Vec3, axis: Vec3) => Math.atan2(dot(cross(a, b), axis), dot(a, b));
/** Rotates `v` (perpendicular to the unit vector `axis`) by `angle` about `axis`. */
const rotateAbout = (v: Vec3, axis: Vec3, angle: number): Vec3 => add(scale(v, Math.cos(angle)), scale(cross(axis, v), Math.sin(angle)));
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Angle in degrees between two vectors. */
export function angleBetween(a: Vec3, b: Vec3): number {
  return (Math.acos(Math.max(-1, Math.min(1, dot(unit(a), unit(b))))) * 180) / Math.PI;
}

/** Dihedral angle a–b–c–d in radians (IUPAC sign convention). */
function dihedral(a: Vec3, b: Vec3, c: Vec3, d: Vec3): number {
  const b1 = sub(b, a);
  const b2 = sub(c, b);
  const b3 = sub(d, c);
  const n1 = cross(b1, b2);
  const n2 = cross(b2, b3);
  return Math.atan2(norm(b2) * dot(b1, n2), dot(n1, n2));
}

/** Rotation matrix (rows) that maps unit vector `from` onto unit vector `to`. */
function rotationBetween(from: Vec3, to: Vec3): Vec3[] {
  const v = cross(from, to);
  const c = dot(from, to);
  if (c < -0.999999) {
    // 180°: rotate about any axis perpendicular to `from`.
    const axis = unit(Math.abs(from[0]) < 0.9 ? cross(from, [1, 0, 0]) : cross(from, [0, 1, 0]));
    return axisAngle(axis, Math.PI);
  }
  const k = 1 / (1 + c);
  return [
    [v[0] * v[0] * k + c, v[0] * v[1] * k - v[2], v[0] * v[2] * k + v[1]],
    [v[1] * v[0] * k + v[2], v[1] * v[1] * k + c, v[1] * v[2] * k - v[0]],
    [v[2] * v[0] * k - v[1], v[2] * v[1] * k + v[0], v[2] * v[2] * k + c],
  ];
}

function axisAngle(axis: Vec3, angle: number): Vec3[] {
  const [x, y, z] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    [t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c],
  ];
}

/** Reflection through the plane with unit normal `n`. */
function reflection(n: Vec3): Vec3[] {
  return [
    [1 - 2 * n[0] * n[0], -2 * n[0] * n[1], -2 * n[0] * n[2]],
    [-2 * n[1] * n[0], 1 - 2 * n[1] * n[1], -2 * n[1] * n[2]],
    [-2 * n[2] * n[0], -2 * n[2] * n[1], 1 - 2 * n[2] * n[2]],
  ];
}

const IDENTITY: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const apply = (m: Vec3[], v: Vec3): Vec3 => [dot(m[0]!, v), dot(m[1]!, v), dot(m[2]!, v)];
const compose = (a: Vec3[], b: Vec3[]): Vec3[] => {
  const columns: Vec3[] = [0, 1, 2].map((j) => [b[0]![j]!, b[1]![j]!, b[2]![j]!] as Vec3);
  return a.map((row) => columns.map((col) => dot(row, col)) as unknown as Vec3);
};

/** Deterministic hash of an integer to [0, 1): symmetry breaking without Math.random. */
function hash01(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const TETRAHEDRAL = Math.acos(-1 / 3);
const DEG = Math.PI / 180;

/**
 * Magnitude of the starting ring torsion for a saturated ring of `size` atoms. Rings of six or more
 * start as the crown (chair for six) with ideal tetrahedral angles, which closes exactly for even
 * sizes; odd rings use the next even size. Small rings use typical puckering values.
 */
function ringTwist(size: number): number {
  if (size <= 3) return 0;
  if (size === 4) return 20 * DEG;
  if (size === 5) return 35 * DEG;
  const n = size % 2 === 0 ? size : size + 1;
  const r = Math.sin(TETRAHEDRAL / 2) / Math.sin((2 * Math.PI) / n);
  const h = Math.sqrt(Math.max(0, 1 - 4 * r * r * Math.sin(Math.PI / n) ** 2));
  const p = (k: number): Vec3 => [r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n), k % 2 === 0 ? -h / 2 : h / 2];
  return Math.abs(dihedral(p(0), p(1), p(2), p(3)));
}

// ---------- geometry ----------

export type BondLength = (a: number, b: number, order: number) => number;

export interface VseprCenter {
  readonly id: string;
  readonly shape: VseprShape;
  readonly domains: DomainCount;
  /** Ideal angles (degrees) between bonded neighbours, distinct values rounded to 0.01°. */
  readonly idealAngles: readonly number[];
}

export interface PlacedPoint {
  readonly kind: "lone-pair" | "radical";
  readonly atom: string;
  readonly position: Vec3;
}

/** How trustworthy the drawn coordinates are. */
export interface GeometryQuality {
  /**
   * Non-bonded atom pairs (neither 1–2 nor 1–3 through the bond graph) closer than 0.6 × the mean
   * bond length: overlapping atoms in the drawing.
   */
  readonly closeContacts: readonly { readonly a: string; readonly b: string; readonly distance: number }[];
  /** Largest |measured − ideal| angle (degrees) between bonded neighbours over all atoms with ≥ 2 neighbours. */
  readonly maxAngleDeviation: number;
  /** The relaxation met its tolerance (false: it stopped at its iteration cap). */
  readonly converged: boolean;
}

export interface MoleculeGeometry {
  readonly positions: ReadonlyMap<string, Vec3>;
  /** Lone pairs and unpaired electrons as points near their atom (for drawing lobes and markers). */
  readonly electronDomains: readonly PlacedPoint[];
  readonly centers: readonly VseprCenter[];
  /** Root-mean-square deviation (Å or the caller's length unit) left after relaxation. */
  readonly residual: number;
  readonly quality: GeometryQuality;
}

/** Relaxation work caps: iterations per start, and energy-term evaluations over all starts of one build. */
const MAX_ITERATIONS_PER_START = 1500;
const MAX_TERM_EVALUATIONS = 1e7;
/** Every fragment's first start gets at least this many iterations, whatever the remaining budget. */
const MIN_ITERATIONS_FIRST_START = 200;
/** Start variants per root: seed 0 is the plain placement, later seeds mirror, re-phase and perturb it. */
const SEEDS = 6;
/** Stop after this many rounds of starts (one per root) without a better result, once the result is good. */
const PLATEAU_ROUNDS = 2;
/** Non-bonded atoms closer than this many mean bond lengths count as a close contact. */
const CLOSE_CONTACT = 0.6;
/** Non-bonded atoms of one fragment are pushed apart up to this many mean bond lengths. */
const REPULSION_RANGE = 1.6;
const REPULSION_WEIGHT = 0.1;
/** Gap between the bounding boxes of disconnected fragments, in mean bond lengths. */
const FRAGMENT_GAP = 2.5;

interface RingStep {
  /** The parent's neighbour on the ring (torsion reference). */
  readonly reference: number;
  /** The child's neighbour on the ring (the slot that is twisted). */
  readonly next: number;
  /** Target torsion reference–parent–child–next, radians. */
  readonly twist: number;
}

interface FragmentProblem {
  readonly atoms: readonly number[];
  /** Global point indices (atoms, then their lone-pair / radical dummies). */
  readonly points: Int32Array;
  readonly distI: Int32Array;
  readonly distJ: Int32Array;
  readonly distTarget: Float64Array;
  readonly distWeight: Float64Array;
  readonly planar: Int32Array;
  readonly repI: Int32Array;
  readonly repJ: Int32Array;
  readonly roots: readonly number[];
}

interface Relaxed {
  readonly x: Float64Array;
  readonly energy: number;
  readonly converged: boolean;
  readonly closeContacts: number;
}

/**
 * Builds coordinates for every atom. `accounts` must come from accountMolecule for the same molecule.
 * Disconnected fragments are placed side by side along x.
 */
export function buildGeometry(
  molecule: Molecule,
  accounts: readonly AtomAccount[],
  infoOf: (Z: number) => AtomInfo | undefined,
  bondLength: BondLength,
): MoleculeGeometry {
  const bonds = validBonds(molecule);
  const atomCount = molecule.atoms.length;
  const atomIndex = new Map(molecule.atoms.map((a, i) => [a.id, i]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));
  const pairKey = (i: number, j: number) => (i < j ? i * atomCount + j : j * atomCount + i);

  // ---------- topology ----------
  const neighbours: number[][] = molecule.atoms.map(() => []);
  const bondTarget = new Map<number, number>();
  let typicalBond = 0;
  for (const b of bonds) {
    const i = atomIndex.get(b.a)!;
    const j = atomIndex.get(b.b)!;
    neighbours[i]!.push(j);
    neighbours[j]!.push(i);
    const d = bondLength(molecule.atoms[i]!.Z, molecule.atoms[j]!.Z, b.dative ? 1 : b.order);
    bondTarget.set(pairKey(i, j), d);
    typicalBond += d;
  }
  typicalBond = bonds.length > 0 ? typicalBond / bonds.length : 1.5;
  const dummyLength = 0.45 * typicalBond;

  // ---------- domains: which template slot each neighbour / lone pair / radical takes ----------
  const pointAtom: number[] = molecule.atoms.map((_, i) => i);
  const pointKind: ("atom" | "lone-pair" | "radical")[] = molecule.atoms.map(() => "atom");
  const members: number[][] = [];
  const slots: Vec3[][] = [];
  const centers: VseprCenter[] = [];
  molecule.atoms.forEach((atom, i) => {
    const account = accountById.get(atom.id);
    const info = infoOf(atom.Z);
    const nbs = neighbours[i]!;
    const domains = account && info ? domainCount(account, info) : { neighbours: nbs.length, lonePairs: 0, radicals: 0 };
    // Lone pairs and radicals take the first slots (equatorial / trans), neighbours the rest.
    const list: number[] = [];
    for (let k = 0; k < domains.lonePairs; k++) {
      list.push(pointAtom.length);
      pointAtom.push(i);
      pointKind.push("lone-pair");
    }
    if (domains.radicals > 0) {
      list.push(pointAtom.length);
      pointAtom.push(i);
      pointKind.push("radical");
    }
    list.push(...nbs);
    const directions = domainDirections(Math.max(list.length, 1));
    members.push(list);
    slots.push(list.map((_, k) => directions[k]!));

    const angles = new Set<number>();
    const first = list.length - nbs.length;
    for (let p = first; p < list.length; p++) {
      for (let q = p + 1; q < list.length; q++) angles.add(Math.round(angleBetween(directions[p]!, directions[q]!) * 100) / 100);
    }
    centers.push({ id: atom.id, shape: vseprShape(domains), domains, idealAngles: [...angles].sort((x, y) => x - y) });
  });
  const pointCount = pointAtom.length;
  const slotOf = (atom: number, member: number): Vec3 => slots[atom]![members[atom]!.indexOf(member)]!;
  const threeDomain = (atom: number) => members[atom]!.length === 3;
  const memberLength = (atom: number, member: number) => (member >= atomCount ? dummyLength : bondTarget.get(pairKey(atom, member))!);

  // 1–2 and 1–3 atom pairs through the bond graph (they have distance terms; everything else is non-bonded).
  const near = new Uint8Array(atomCount * atomCount);
  for (let i = 0; i < atomCount; i++) {
    const nbs = neighbours[i]!;
    for (let p = 0; p < nbs.length; p++) {
      near[i * atomCount + nbs[p]!] = 1;
      for (let q = 0; q < nbs.length; q++) if (p !== q) near[nbs[p]! * atomCount + nbs[q]!] = 1;
    }
  }

  // ---------- rings: the smallest ring through every bond, in a canonical order ----------
  const rings: number[][] = [];
  {
    const seen = new Set<string>();
    const previous = new Int32Array(atomCount);
    for (const b of bonds) {
      const start = atomIndex.get(b.b)!;
      const goal = atomIndex.get(b.a)!;
      previous.fill(-1);
      previous[start] = start;
      const queue = [start];
      for (let head = 0; head < queue.length && previous[goal] === -1; head++) {
        const u = queue[head]!;
        for (const v of neighbours[u]!) {
          if (previous[v] !== -1 || (u === start && v === goal)) continue;
          previous[v] = u;
          queue.push(v);
        }
      }
      if (previous[goal] === -1) continue; // bridge: not in any ring
      const path = [goal];
      while (path[path.length - 1] !== start) path.push(previous[path[path.length - 1]!]!);
      const key = [...path].sort((p, q) => p - q).join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      // Canonical order: start at the lowest index, continue towards its lower-index ring neighbour.
      const n = path.length;
      const at = path.indexOf(Math.min(...path));
      const forward = path[(at + 1) % n]! < path[(at - 1 + n) % n]!;
      rings.push(Array.from({ length: n }, (_, k) => path[(at + (forward ? k : -k) + n * n) % n]!));
    }
    rings.sort((p, q) => p.length - q.length);
  }
  interface RingBond {
    readonly ring: readonly number[];
    readonly id: number;
    readonly position: number;
  }
  const ringsOfBond = new Map<number, RingBond[]>();
  rings.forEach((ring, id) => {
    ring.forEach((a, k) => {
      const key = pairKey(a, ring[(k + 1) % ring.length]!);
      const list = ringsOfBond.get(key) ?? [];
      list.push({ ring, id, position: k });
      ringsOfBond.set(key, list);
    });
  });
  // Phase of each ring's twist alternation. Rings sharing a bond get opposite twists there, which is
  // the trans fusion of chairs (trans-decalin, steroid skeletons); seeded starts flip phases to explore.
  // Odd rings cannot alternate all the way round: one bond gets no twist (envelope for five, chair for
  // seven and nine). It is a bond of this ring only, so fused bonds keep their pucker.
  const zeroPosition = rings.map((ring) => {
    if (ring.length % 2 === 0) return -1;
    for (let k = ring.length - 1; k >= 0; k--) if (ringsOfBond.get(pairKey(ring[k]!, ring[(k + 1) % ring.length]!))!.length === 1) return k;
    return ring.length - 1;
  });
  const zeroTwist = (id: number, position: number) => zeroPosition[id] === position;
  /** Alternating twist sign around a ring, starting after its zero-twist bond. */
  const alternation = (id: number, position: number) => {
    const n = rings[id]!.length;
    return ((position - zeroPosition[id]! - 1 + 2 * n) % n) % 2 === 0 ? 1 : -1;
  };
  const ringPhase = new Int8Array(rings.length);
  rings.forEach((_, first) => {
    if (ringPhase[first] !== 0) return;
    ringPhase[first] = 1;
    const queue = [first];
    for (let head = 0; head < queue.length; head++) {
      const id = queue[head]!;
      const ring = rings[id]!;
      ring.forEach((a, k) => {
        for (const other of ringsOfBond.get(pairKey(a, ring[(k + 1) % ring.length]!)) ?? []) {
          if (ringPhase[other.id] !== 0) continue;
          ringPhase[other.id] =
            zeroTwist(id, k) || zeroTwist(other.id, other.position) ? 1 : -ringPhase[id]! * alternation(id, k) * alternation(other.id, other.position);
          queue.push(other.id);
        }
      });
    }
  });
  const ringAtomBonds = new Int32Array(atomCount);
  for (const ring of rings) for (const a of ring) ringAtomBonds[a] = ringAtomBonds[a]! + 2;
  /**
   * Torsion for placing `child` from `parent` across a ring bond: cis for flat bonds, alternating
   * crown twists otherwise. Seeded starts flip the phase of the alternation per ring, which changes
   * the relative pucker of fused and bridged rings (cis / trans fusion, cages such as adamantane).
   */
  const ringStep = ({ ring, id, position }: RingBond, parent: number, child: number, seed: number): RingStep => {
    const n = ring.length;
    const forward = ring[position] === parent;
    const before = ring[(position - 1 + n) % n]!;
    const after = ring[(position + 2) % n]!;
    const flat = n === 3 || (threeDomain(parent) && threeDomain(child));
    const phase = ringPhase[id]! * (seed > 0 && hash01(id * 31 + seed * 1009) < 0.5 ? -1 : 1);
    const twist = flat || zeroTwist(id, position) ? 0 : phase * alternation(id, position) * ringTwist(n);
    return forward ? { reference: before, next: after, twist } : { reference: after, next: before, twist };
  };
  /** Torsion reference / twisted slot for a chain bond: a branching atom first, then any atom, then a dummy. */
  const preferredMember = (atom: number, exclude: number): number | undefined => {
    let best: number | undefined;
    let bestRank = Infinity;
    for (const m of members[atom]!) {
      if (m === exclude) continue;
      const rank = m >= atomCount ? 2 : neighbours[m]!.length > 1 ? 0 : 1;
      if (rank < bestRank) {
        best = m;
        bestRank = rank;
      }
    }
    return best;
  };

  // ---------- fragments and their relaxation terms ----------
  const fragmentOf = new Int32Array(atomCount).fill(-1);
  const fragmentAtoms: number[][] = [];
  for (let i = 0; i < atomCount; i++) {
    if (fragmentOf[i] !== -1) continue;
    const list = [i];
    fragmentOf[i] = fragmentAtoms.length;
    for (let head = 0; head < list.length; head++) {
      for (const v of neighbours[list[head]!]!) {
        if (fragmentOf[v] !== -1) continue;
        fragmentOf[v] = fragmentAtoms.length;
        list.push(v);
      }
    }
    list.sort((p, q) => p - q);
    fragmentAtoms.push(list);
  }

  const problems: FragmentProblem[] = fragmentAtoms.map((atoms) => {
    const points: number[] = [...atoms];
    for (const a of atoms) for (const m of members[a]!) if (m >= atomCount) points.push(m);
    const local = new Map(points.map((p, k) => [p, k]));
    const L = (p: number) => local.get(p)!;
    const distI: number[] = [];
    const distJ: number[] = [];
    const distTarget: number[] = [];
    const distWeight: number[] = [];
    const term = (i: number, j: number, target: number, weight: number) => {
      distI.push(L(i));
      distJ.push(L(j));
      distTarget.push(target);
      distWeight.push(weight);
    };
    const planar: number[] = [];
    for (const a of atoms) {
      const list = members[a]!;
      for (let p = 0; p < list.length; p++) {
        const mp = list[p]!;
        // Bond (once per pair) or dummy distance.
        if (mp >= atomCount || mp > a) term(a, mp, memberLength(a, mp), 1);
        // 1–3 distances from the ideal angles between all domains.
        for (let q = p + 1; q < list.length; q++) {
          const mq = list[q]!;
          const da = memberLength(a, mp);
          const db = memberLength(a, mq);
          const cos = dot(slots[a]![p]!, slots[a]![q]!);
          term(mp, mq, Math.sqrt(Math.max(0, da * da + db * db - 2 * da * db * cos)), 0.5);
        }
      }
      // Atoms with three domains are planar. Angle terms alone hold planarity only to second order,
      // so a term on the volume spanned by the three domains keeps them flat.
      if (list.length === 3) planar.push(L(a), L(list[0]!), L(list[1]!), L(list[2]!));
    }
    // A bond between two three-domain atoms (C=C, C=O, aromatic rings) keeps all their domains in one
    // plane, as in ethylene or benzene: one volume term per pair of substituents across the bond.
    for (const a of atoms) {
      if (!threeDomain(a)) continue;
      for (const b of neighbours[a]!) {
        if (b < a || !threeDomain(b)) continue;
        for (const A of members[a]!) {
          if (A === b) continue;
          for (const D of members[b]!) if (D !== a) planar.push(L(a), L(A), L(b), L(D));
        }
      }
    }
    // Non-bonded atom pairs of this fragment (repulsion and close-contact check).
    const repI: number[] = [];
    const repJ: number[] = [];
    for (let p = 0; p < atoms.length; p++) {
      for (let q = p + 1; q < atoms.length; q++) {
        if (near[atoms[p]! * atomCount + atoms[q]!]) continue;
        repI.push(p);
        repJ.push(q);
      }
    }
    // Starting roots: the first atom, a most-connected atom, a most-fused ring atom and the non-terminal
    // atom farthest from the first one through the bond graph (another end of the molecule).
    const byDegree = atoms.reduce((best, a) => (neighbours[a]!.length > neighbours[best]!.length ? a : best), atoms[0]!);
    const byRing = atoms.reduce((best, a) => (ringAtomBonds[a]! > ringAtomBonds[best]! ? a : best), atoms[0]!);
    const reached = new Set([atoms[0]!]);
    const order = [atoms[0]!]; // breadth-first, so the last atoms are the farthest
    for (let head = 0; head < order.length; head++) {
      for (const v of neighbours[order[head]!]!) {
        if (reached.has(v)) continue;
        reached.add(v);
        order.push(v);
      }
    }
    const inner = order.filter((a) => neighbours[a]!.length > 1);
    const farthest = inner.length > 0 ? inner[inner.length - 1]! : order[order.length - 1]!;
    const roots = [...new Set([atoms[0]!, byDegree, ...(ringAtomBonds[byRing]! > 0 ? [byRing] : []), farthest])];
    return {
      atoms,
      points: Int32Array.from(points),
      distI: Int32Array.from(distI),
      distJ: Int32Array.from(distJ),
      distTarget: Float64Array.from(distTarget),
      distWeight: Float64Array.from(distWeight),
      planar: Int32Array.from(planar),
      repI: Int32Array.from(repI),
      repJ: Int32Array.from(repJ),
      roots,
    };
  });

  // ---------- placement ----------
  /**
   * How far an orientation of `atom` is from allowing the ring torsions of its fused bonds to atoms not
   * placed yet. Across a bond shared by rings A and B, the torsions differ by the angle between the
   * atom's ring-A and ring-B neighbours (fixed by its handedness) and the corresponding angle on the
   * far atom (±, its choice); trans-fused chairs need the right handedness on both bridgeheads.
   */
  const fusedMisfit = (atom: number, rot: Vec3[], visited: Uint8Array, seed: number): number => {
    let misfit = 0;
    for (const far of neighbours[atom]!) {
      const list = ringsOfBond.get(pairKey(atom, far));
      if (visited[far] || !list || list.length < 2) continue;
      const a = ringStep(list[0]!, atom, far, seed);
      const b = ringStep(list[1]!, atom, far, seed);
      if (a.reference === b.reference || a.next === b.next) continue;
      const axis = unit(apply(rot, slotOf(atom, far)));
      const near = signedAngle(
        unit(perpendicular(apply(rot, slotOf(atom, a.reference)), axis)),
        unit(perpendicular(apply(rot, slotOf(atom, b.reference)), axis)),
        axis,
      );
      const back = slotOf(far, atom);
      const farAngle = angleBetween(perpendicular(slotOf(far, a.next), back), perpendicular(slotOf(far, b.next), back)) * DEG;
      const needed = wrapAngle(b.twist - a.twist + near);
      misfit += Math.min(Math.abs(wrapAngle(needed - farAngle)), Math.abs(wrapAngle(needed + farAngle)));
    }
    return misfit;
  };

  /** Orientation of `child` placed from `parent` along `axis`: its parent slot points back, then the torsion. */
  const childOrientation = (parent: number, parentRot: Vec3[], child: number, axis: Vec3, visited: Uint8Array, seed: number): Vec3[] => {
    let rot = rotationBetween(slotOf(child, parent), scale(axis, -1));
    const ringList = ringsOfBond.get(pairKey(parent, child)) ?? [];
    let reference: number | undefined;
    let next: number | undefined;
    let twist = Math.PI; // chain bonds: trans (zigzag chains, planar conjugated chains)
    if (ringList.length > 0) ({ reference, next, twist } = ringStep(ringList[0]!, parent, child, seed));
    else {
      reference = preferredMember(parent, child);
      next = preferredMember(child, parent);
    }
    if (next === undefined) return rot;
    // Reference: a bond of the parent, else one of its lone pairs (keeps O=O, N=O planar instead of
    // starting at the 90° twist, where the planarity term has no gradient).
    const referencePerp = perpendicular(apply(parentRot, reference !== undefined ? slotOf(parent, reference) : [0, 0, 1]), axis);
    const havePerp = perpendicular(apply(rot, slotOf(child, next)), axis);
    if (norm(referencePerp) < 1e-6 || norm(havePerp) < 1e-6) return rot;
    const want = rotateAbout(unit(referencePerp), axis, twist);
    rot = compose(axisAngle(axis, signedAngle(unit(havePerp), want, axis)), rot);

    // Handedness: the mirror image through the plane of the bond and the twisted slot keeps both in
    // place and swaps the remaining slots. Fused rings pick it: a second ring through this bond, and
    // rings fused at the child's other bonds. Without rings, seeded starts pick it at random.
    const normal = cross(axis, apply(rot, slotOf(child, next)));
    if (norm(normal) < 1e-6 || members[child]!.length < 4) return rot;
    const mirrored = compose(reflection(unit(normal)), rot);
    const constraints = ringList.slice(1).map((entry) => ringStep(entry, parent, child, seed)).filter((s) => s.next !== next);
    const misfit = (m: Vec3[]) =>
      constraints.reduce((sum, s) => {
        const ref = unit(perpendicular(apply(parentRot, slotOf(parent, s.reference)), axis));
        const got = unit(perpendicular(apply(m, slotOf(child, s.next)), axis));
        return sum + Math.abs(wrapAngle(signedAngle(ref, got, axis) - s.twist));
      }, 0) + fusedMisfit(child, m, visited, seed);
    const plain = misfit(rot);
    const flipped = misfit(mirrored);
    if (Math.abs(plain - flipped) > 1e-6) return flipped < plain ? mirrored : rot;
    return seed > 0 && hash01(child * 7919 + seed) < 0.5 ? mirrored : rot;
  };

  const place = (problem: FragmentProblem, root: number, seed: number): Float64Array => {
    const position: (Vec3 | undefined)[] = new Array(pointCount);
    const orientation: (Vec3[] | undefined)[] = new Array(atomCount);
    const visited = new Uint8Array(atomCount);
    // Edges out of the placed part, expanded fused-ring bonds first, then ring bonds, then chain bonds,
    // so that every fusion bond is placed as a tree edge (its torsion is set for both rings).
    const frontier: { parent: number; child: number; priority: number }[] = [];
    const settle = (id: number) => {
      visited[id] = 1;
      const rot = orientation[id]!;
      const here = position[id]!;
      members[id]!.forEach((member, k) => {
        if (member >= atomCount) position[member] = add(here, scale(apply(rot, slots[id]![k]!), dummyLength));
        else if (!visited[member]) frontier.push({ parent: id, child: member, priority: ringsOfBond.get(pairKey(id, member))?.length ?? 0 });
      });
    };
    position[root] = [0, 0, 0];
    // The root's handedness matters when it is a bridgehead of fused rings.
    const rootMirror = compose(reflection([0, 0, 1]), IDENTITY);
    orientation[root] = fusedMisfit(root, rootMirror, visited, seed) < fusedMisfit(root, IDENTITY, visited, seed) - 1e-6 ? rootMirror : IDENTITY;
    settle(root);
    for (;;) {
      let pick = -1;
      for (let e = 0; e < frontier.length; e++) {
        if (visited[frontier[e]!.child]) continue;
        if (pick === -1 || frontier[e]!.priority > frontier[pick]!.priority) pick = e;
      }
      if (pick === -1) break;
      const { parent, child } = frontier[pick]!;
      const dir = apply(orientation[parent]!, slotOf(parent, child));
      position[child] = add(position[parent]!, scale(dir, memberLength(parent, child)));
      orientation[child] = childOrientation(parent, orientation[parent]!, child, unit(dir), visited, seed);
      settle(child); // ring closures among already placed atoms are fixed by the relaxation
    }
    const x = new Float64Array(problem.points.length * 3);
    problem.points.forEach((p, k) => {
      const v = position[p] ?? [0, 0, 0];
      for (let axis = 0; axis < 3; axis++) {
        // Seeded starts get a small deterministic perturbation that breaks symmetric saddle points.
        const jitter = seed > 0 ? 0.1 * typicalBond * (2 * hash01((3 * k + axis) * 104729 + seed) - 1) : 0;
        x[3 * k + axis] = v[axis]! + jitter;
      }
    });
    return x;
  };

  // ---------- relaxation ----------
  const planarWeight = 1 / typicalBond ** 4;
  const repulsionRange = REPULSION_RANGE * typicalBond;
  const contactRange = CLOSE_CONTACT * typicalBond;
  const energyOf = (problem: FragmentProblem, x: Float64Array) => {
    const { distI, distJ, distTarget, distWeight, planar, repI, repJ } = problem;
    return (gradient: Float64Array): number => {
      gradient.fill(0);
      let energy = 0;
      const pair = (i: number, j: number, target: number, weight: number, onlyIfShorter: boolean) => {
        const dx = x[3 * i]! - x[3 * j]!;
        const dy = x[3 * i + 1]! - x[3 * j + 1]!;
        const dz = x[3 * i + 2]! - x[3 * j + 2]!;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        const diff = d - target;
        if (onlyIfShorter && diff >= 0) return;
        energy += weight * diff * diff;
        const g = (2 * weight * diff) / d;
        gradient[3 * i] = gradient[3 * i]! + g * dx;
        gradient[3 * i + 1] = gradient[3 * i + 1]! + g * dy;
        gradient[3 * i + 2] = gradient[3 * i + 2]! + g * dz;
        gradient[3 * j] = gradient[3 * j]! - g * dx;
        gradient[3 * j + 1] = gradient[3 * j + 1]! - g * dy;
        gradient[3 * j + 2] = gradient[3 * j + 2]! - g * dz;
      };
      for (let t = 0; t < distI.length; t++) pair(distI[t]!, distJ[t]!, distTarget[t]!, distWeight[t]!, false);
      for (let t = 0; t < repI.length; t++) pair(repI[t]!, repJ[t]!, repulsionRange, REPULSION_WEIGHT, true);
      for (let t = 0; t < planar.length; t += 4) {
        const c = 3 * planar[t]!;
        const a = 3 * planar[t + 1]!;
        const b = 3 * planar[t + 2]!;
        const d = 3 * planar[t + 3]!;
        const ux = x[a]! - x[c]!, uy = x[a + 1]! - x[c + 1]!, uz = x[a + 2]! - x[c + 2]!;
        const vx = x[b]! - x[c]!, vy = x[b + 1]! - x[c + 1]!, vz = x[b + 2]! - x[c + 2]!;
        const wx = x[d]! - x[c]!, wy = x[d + 1]! - x[c + 1]!, wz = x[d + 2]! - x[c + 2]!;
        // Gradients of the volume u·(v×w) with respect to the three outer points.
        const gax = vy * wz - vz * wy, gay = vz * wx - vx * wz, gaz = vx * wy - vy * wx;
        const gbx = wy * uz - wz * uy, gby = wz * ux - wx * uz, gbz = wx * uy - wy * ux;
        const gdx = uy * vz - uz * vy, gdy = uz * vx - ux * vz, gdz = ux * vy - uy * vx;
        const volume = ux * gax + uy * gay + uz * gaz;
        energy += planarWeight * volume * volume;
        const k = 2 * planarWeight * volume;
        gradient[a] = gradient[a]! + k * gax;
        gradient[a + 1] = gradient[a + 1]! + k * gay;
        gradient[a + 2] = gradient[a + 2]! + k * gaz;
        gradient[b] = gradient[b]! + k * gbx;
        gradient[b + 1] = gradient[b + 1]! + k * gby;
        gradient[b + 2] = gradient[b + 2]! + k * gbz;
        gradient[d] = gradient[d]! + k * gdx;
        gradient[d + 1] = gradient[d + 1]! + k * gdy;
        gradient[d + 2] = gradient[d + 2]! + k * gdz;
        gradient[c] = gradient[c]! - k * (gax + gbx + gdx);
        gradient[c + 1] = gradient[c + 1]! - k * (gay + gby + gdy);
        gradient[c + 2] = gradient[c + 2]! - k * (gaz + gbz + gdz);
      }
      return energy;
    };
  };
  const countContacts = (problem: FragmentProblem, x: Float64Array) => {
    let count = 0;
    for (let t = 0; t < problem.repI.length; t++) {
      const i = 3 * problem.repI[t]!;
      const j = 3 * problem.repJ[t]!;
      if (Math.hypot(x[i]! - x[j]!, x[i + 1]! - x[j + 1]!, x[i + 2]! - x[j + 2]!) < contactRange) count++;
    }
    return count;
  };
  const tolerance: RelaxOptions = {
    gradientTolerance: 1e-7 * typicalBond,
    energyFloor: 1e-20 * typicalBond * typicalBond,
    relativeEnergyChange: 1e-12,
    maxIterations: MAX_ITERATIONS_PER_START,
  };

  let work = MAX_TERM_EVALUATIONS;
  const relaxFragment = (problem: FragmentProblem): Relaxed => {
    // A strain-free result (residual below 1e-5 bond lengths) without close contacts ends the search.
    const goodEnough = (1e-5 * typicalBond) ** 2 * Math.max(1, problem.distI.length);
    // Below this (residual 2 % of a bond length: Kekulé bond lengths, crowded hydrogens) further starts
    // rarely help, so a plateau ends the search; strained results keep trying until the budget is spent.
    const plateauEnergy = (0.02 * typicalBond) ** 2 * Math.max(1, problem.distI.length);
    const termsPerEvaluation = problem.distI.length + problem.repI.length + problem.planar.length / 4 + 1;
    const starts: [number, number][] = [];
    for (let seed = 0; seed < SEEDS; seed++) for (const root of problem.roots) starts.push([root, seed]);
    let best: Relaxed | undefined;
    let sinceImprovement = 0;
    for (const [root, seed] of starts) {
      const affordable = Math.floor(work / termsPerEvaluation / 2); // about two evaluations per iteration
      const settled = best !== undefined && best.closeContacts === 0 && best.energy <= plateauEnergy && sinceImprovement >= PLATEAU_ROUNDS * problem.roots.length;
      if (best && (affordable < 1 || settled)) break;
      const x = place(problem, root, seed);
      const maxIterations = Math.min(MAX_ITERATIONS_PER_START, best ? affordable : Math.max(affordable, MIN_ITERATIONS_FIRST_START));
      const result = relax(x, energyOf(problem, x), { ...tolerance, maxIterations });
      work -= result.evaluations * termsPerEvaluation;
      const candidate: Relaxed = { x, energy: result.energy, converged: result.converged, closeContacts: countContacts(problem, x) };
      const better =
        !best ||
        candidate.closeContacts < best.closeContacts ||
        (candidate.closeContacts === best.closeContacts && candidate.energy < best.energy - 1e-12 * typicalBond * typicalBond);
      const clearlyBetter = !best || candidate.closeContacts < best.closeContacts || candidate.energy < 0.999 * best.energy;
      if (better) best = candidate;
      sinceImprovement = clearlyBetter ? 0 : sinceImprovement + 1;
      if (best!.closeContacts === 0 && best!.energy <= goodEnough) break;
    }
    return best!;
  };

  const results = problems.map(relaxFragment);

  // ---------- lay fragments out side by side along x ----------
  const coordinates = new Float64Array(pointCount * 3);
  let cursor = 0;
  problems.forEach((problem, f) => {
    const { x } = results[f]!;
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < problem.points.length; k++) {
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis]!, x[3 * k + axis]!);
        max[axis] = Math.max(max[axis]!, x[3 * k + axis]!);
      }
    }
    const shift =
      problems.length === 1
        ? [0, 0, 0]
        : [cursor - min[0]!, -(min[1]! + max[1]!) / 2, -(min[2]! + max[2]!) / 2];
    cursor += max[0]! - min[0]! + FRAGMENT_GAP * typicalBond;
    problem.points.forEach((p, k) => {
      for (let axis = 0; axis < 3; axis++) coordinates[3 * p + axis] = x[3 * k + axis]! + shift[axis]!;
    });
  });
  const point = (p: number): Vec3 => [coordinates[3 * p]!, coordinates[3 * p + 1]!, coordinates[3 * p + 2]!];

  // ---------- result and quality ----------
  const positions = new Map(molecule.atoms.map((a, i) => [a.id, point(i)] as const));
  const electronDomains: PlacedPoint[] = [];
  for (let p = atomCount; p < pointCount; p++) {
    electronDomains.push({ kind: pointKind[p] as "lone-pair" | "radical", atom: molecule.atoms[pointAtom[p]!]!.id, position: point(p) });
  }
  const totalEnergy = results.reduce((sum, r) => sum + r.energy, 0);
  const totalTerms = problems.reduce((sum, p) => sum + p.distI.length, 0);
  const residual = Math.sqrt(totalEnergy / Math.max(1, totalTerms));

  const closeContacts: { a: string; b: string; distance: number }[] = [];
  for (let i = 0; i < atomCount; i++) {
    for (let j = i + 1; j < atomCount; j++) {
      if (near[i * atomCount + j]) continue;
      const distance = norm(sub(point(i), point(j)));
      if (distance < contactRange) closeContacts.push({ a: molecule.atoms[i]!.id, b: molecule.atoms[j]!.id, distance });
    }
  }
  let maxAngleDeviation = 0;
  for (let i = 0; i < atomCount; i++) {
    const nbs = neighbours[i]!;
    for (let p = 0; p < nbs.length; p++) {
      for (let q = p + 1; q < nbs.length; q++) {
        const ideal = angleBetween(slotOf(i, nbs[p]!), slotOf(i, nbs[q]!));
        const measured = angleBetween(sub(point(nbs[p]!), point(i)), sub(point(nbs[q]!), point(i)));
        maxAngleDeviation = Math.max(maxAngleDeviation, Math.abs(measured - ideal));
      }
    }
  }
  const quality: GeometryQuality = { closeContacts, maxAngleDeviation, converged: results.every((r) => r.converged) };
  return { positions, electronDomains, centers, residual, quality };
}

interface RelaxOptions {
  /** Stop when the root-mean-square gradient component falls below this. */
  readonly gradientTolerance: number;
  /** Stop when the energy falls below this (an exactly satisfied structure). */
  readonly energyFloor: number;
  /** Stop when an accepted step lowers the energy by less than this fraction. */
  readonly relativeEnergyChange: number;
  readonly maxIterations: number;
}

interface RelaxResult {
  readonly energy: number;
  readonly converged: boolean;
  readonly iterations: number;
  readonly evaluations: number;
}

/**
 * L-BFGS with a backtracking (Armijo) line search. Minimizes `x` in place.
 * `evaluate` reads the current contents of `x`, writes the gradient into its argument and returns the energy.
 */
function relax(x: Float64Array, evaluate: (gradient: Float64Array) => number, options: RelaxOptions): RelaxResult {
  const n = x.length;
  const memory = 8;
  const sList = Array.from({ length: memory }, () => new Float64Array(n));
  const yList = Array.from({ length: memory }, () => new Float64Array(n));
  const rho = new Float64Array(memory);
  const alpha = new Float64Array(memory);
  let stored = 0; // number of valid (s, y) pairs
  let newest = -1; // ring-buffer index of the newest pair
  const g = new Float64Array(n);
  const gNew = new Float64Array(n);
  const direction = new Float64Array(n);
  const xOld = new Float64Array(n);
  const dotN = (a: Float64Array, b: Float64Array) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
    return s;
  };
  let evaluations = 0;
  const evaluateCounted = (gradient: Float64Array) => {
    evaluations++;
    return evaluate(gradient);
  };
  let f = evaluateCounted(g);
  let converged = false;
  let iterations = 0;
  for (; iterations < options.maxIterations; iterations++) {
    if (n === 0 || f <= options.energyFloor || Math.sqrt(dotN(g, g) / n) <= options.gradientTolerance) {
      converged = true;
      break;
    }
    // Two-loop recursion: direction = −H·g.
    direction.set(g);
    for (let k = 0; k < stored; k++) {
      const m = (newest - k + memory) % memory;
      alpha[m] = rho[m]! * dotN(sList[m]!, direction);
      const y = yList[m]!;
      for (let i = 0; i < n; i++) direction[i] = direction[i]! - alpha[m]! * y[i]!;
    }
    if (stored > 0) {
      const gamma = dotN(sList[newest]!, yList[newest]!) / dotN(yList[newest]!, yList[newest]!);
      for (let i = 0; i < n; i++) direction[i] = direction[i]! * gamma;
    }
    for (let k = stored - 1; k >= 0; k--) {
      const m = (newest - k + memory) % memory;
      const beta = rho[m]! * dotN(yList[m]!, direction);
      const s = sList[m]!;
      for (let i = 0; i < n; i++) direction[i] = direction[i]! + s[i]! * (alpha[m]! - beta);
    }
    for (let i = 0; i < n; i++) direction[i] = -direction[i]!;
    let slope = dotN(g, direction);
    if (!(slope < 0)) {
      // Not a descent direction: restart with steepest descent.
      for (let i = 0; i < n; i++) direction[i] = -g[i]!;
      slope = dotN(g, direction);
      stored = 0;
    }
    let step = stored === 0 ? 1 / Math.max(1, Math.sqrt(dotN(g, g))) : 1;
    let fNew = Infinity;
    xOld.set(x);
    for (let tries = 0; tries < 40; tries++) {
      for (let i = 0; i < n; i++) x[i] = xOld[i]! + step * direction[i]!;
      fNew = evaluateCounted(gNew);
      if (fNew <= f + 1e-4 * step * slope) break;
      step *= 0.5;
    }
    if (!(fNew < f)) {
      x.set(xOld);
      if (stored > 0) {
        stored = 0; // retry once with steepest descent (g still belongs to x)
        continue;
      }
      // No decrease even along the gradient: the energy is at its floating-point resolution.
      converged = Math.sqrt(dotN(g, g) / n) <= 1e3 * options.gradientTolerance;
      break;
    }
    newest = (newest + 1) % memory;
    const s = sList[newest]!;
    const y = yList[newest]!;
    for (let i = 0; i < n; i++) {
      s[i] = x[i]! - xOld[i]!;
      y[i] = gNew[i]! - g[i]!;
    }
    const sy = dotN(s, y);
    if (sy > 1e-16) {
      rho[newest] = 1 / sy;
      stored = Math.min(stored + 1, memory);
    } else {
      // Discard the pair. With a full memory its slot held the oldest pair, which is gone as well.
      newest = (newest - 1 + memory) % memory;
      if (stored === memory) stored--;
    }
    g.set(gNew);
    const decrease = f - fNew;
    f = fNew;
    if (decrease <= options.relativeEnergyChange * f) {
      converged = true;
      iterations++;
      break;
    }
  }
  // x always holds the last accepted point, whose energy is f.
  return { energy: f, converged, iterations, evaluations };
}

/**
 * L-BFGS minimizer (see relax). Minimizes in place; returns the final energy.
 * `evaluate` reads the current contents of `x`, writes the gradient into its argument and returns the energy.
 */
export function minimize(x: Float64Array, evaluate: (gradient: Float64Array) => number, maxIterations = 5000): number {
  return relax(x, evaluate, { gradientTolerance: 1e-14, energyFloor: 1e-24, relativeEnergyChange: 0, maxIterations }).energy;
}

/** Angles (degrees) at each atom between its bonded neighbours in a built geometry. */
export function measuredAngles(molecule: Molecule, geometry: MoleculeGeometry, centre: string): number[] {
  const here = geometry.positions.get(centre);
  if (!here) return [];
  const neighbours = validBonds(molecule)
    .filter((b) => b.a === centre || b.b === centre)
    .map((b) => geometry.positions.get(b.a === centre ? b.b : b.a)!);
  const result: number[] = [];
  for (let i = 0; i < neighbours.length; i++) {
    for (let j = i + 1; j < neighbours.length; j++) result.push(angleBetween(sub(neighbours[i]!, here), sub(neighbours[j]!, here)));
  }
  return result;
}
