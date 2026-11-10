// Builder state: atoms, bonds, charges, multiplicity, selection and the active bond tool.
import type { BondOrder, Molecule, MoleculeAtom, MoleculeBond } from "@quantumblocks/core";
import { useCallback, useReducer } from "react";

export type BondTool = BondOrder | "dative";

export interface BuilderState {
  readonly molecule: Molecule;
  readonly selected: string | undefined;
  readonly tool: BondTool;
  readonly nextId: number;
  /** Caveat of the loaded template (i18n key suffix); cleared as soon as the structure is edited. */
  readonly caveat?: string;
}

export type BuilderAction =
  | { type: "add-atom"; Z: number }
  | { type: "click-atom"; id: string }
  | { type: "select"; id: string | undefined }
  | { type: "remove-atom"; id: string }
  | { type: "set-charge"; id: string; charge: number }
  | { type: "set-bond"; id: string; order: BondOrder; dative: boolean }
  | { type: "remove-bond"; id: string }
  | { type: "reverse-bond"; id: string }
  | { type: "set-tool"; tool: BondTool }
  | { type: "set-multiplicity"; multiplicity: number | undefined }
  | { type: "replace"; molecule: Molecule; caveat?: string }
  | { type: "set-bonds"; bonds: readonly MoleculeBond[] }
  | { type: "clear" };

const empty: Molecule = { atoms: [], bonds: [] };

export const initialBuilder: BuilderState = { molecule: empty, selected: undefined, tool: 1, nextId: 1 };

function withMultiplicity(m: Molecule, multiplicity: number | undefined): Molecule {
  const { multiplicity: _old, ...rest } = m;
  return multiplicity === undefined ? rest : { ...rest, multiplicity };
}

/** Adds a bond between a and b with the tool's order, or updates the existing bond between them. */
function connect(state: BuilderState, a: string, b: string): BuilderState {
  const dative = state.tool === "dative";
  const order: BondOrder = dative ? 1 : (state.tool as BondOrder);
  const existing = state.molecule.bonds.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  const bond: MoleculeBond = { id: existing?.id ?? `b${state.nextId}`, a, b, order, ...(dative ? { dative: true } : {}) };
  const bonds = existing ? state.molecule.bonds.map((x) => (x === existing ? bond : x)) : [...state.molecule.bonds, bond];
  return { ...state, molecule: { ...state.molecule, bonds }, selected: undefined, nextId: state.nextId + (existing ? 0 : 1) };
}

export function builderReducer(state: BuilderState, action: BuilderAction): BuilderState {
  const next = reduce(state, action);
  if (action.type === "replace") {
    const { caveat: _old, ...rest } = next;
    return action.caveat ? { ...rest, caveat: action.caveat } : rest;
  }
  if (next.molecule !== state.molecule && next.caveat !== undefined) {
    const { caveat: _old, ...rest } = next;
    return rest;
  }
  return next;
}

function reduce(state: BuilderState, action: BuilderAction): BuilderState {
  const m = state.molecule;
  switch (action.type) {
    case "add-atom": {
      const atom: MoleculeAtom = { id: `a${state.nextId}`, Z: action.Z, charge: 0 };
      const next = { ...state, molecule: { ...m, atoms: [...m.atoms, atom] }, nextId: state.nextId + 1 };
      // With an atom selected, the new atom is bonded to it and the selection stays, so several
      // substituents can be added in a row (select C, add O, add O → O=C=O with the double-bond tool).
      // Without a selection, the new atom becomes selected.
      return state.selected ? { ...connect(next, state.selected, atom.id), selected: state.selected } : { ...next, selected: atom.id };
    }
    case "click-atom":
      if (state.selected && state.selected !== action.id) return connect(state, state.selected, action.id);
      return { ...state, selected: state.selected === action.id ? undefined : action.id };
    case "select":
      return { ...state, selected: action.id };
    case "remove-atom":
      return {
        ...state,
        molecule: { ...m, atoms: m.atoms.filter((a) => a.id !== action.id), bonds: m.bonds.filter((b) => b.a !== action.id && b.b !== action.id) },
        selected: undefined,
      };
    case "set-charge":
      return { ...state, molecule: { ...m, atoms: m.atoms.map((a) => (a.id === action.id ? { ...a, charge: action.charge } : a)) } };
    case "set-bond":
      return {
        ...state,
        molecule: {
          ...m,
          bonds: m.bonds.map((b) => {
            if (b.id !== action.id) return b;
            const { dative: _d, ...rest } = b;
            return action.dative ? { ...rest, order: 1, dative: true } : { ...rest, order: action.order };
          }),
        },
      };
    case "remove-bond":
      return { ...state, molecule: { ...m, bonds: m.bonds.filter((b) => b.id !== action.id) } };
    case "reverse-bond":
      return { ...state, molecule: { ...m, bonds: m.bonds.map((b) => (b.id === action.id ? { ...b, a: b.b, b: b.a } : b)) } };
    case "set-tool":
      return { ...state, tool: action.tool };
    case "set-multiplicity":
      return { ...state, molecule: withMultiplicity(m, action.multiplicity) };
    case "replace":
      return { ...state, molecule: action.molecule, selected: undefined, nextId: state.nextId + action.molecule.atoms.length + action.molecule.bonds.length };
    case "set-bonds":
      return { ...state, molecule: { ...m, bonds: action.bonds.map((b, i) => ({ ...b, id: `b${state.nextId + i}` })) }, nextId: state.nextId + action.bonds.length };
    case "clear":
      return { ...state, molecule: empty, selected: undefined };
  }
}

export function useBuilder() {
  const [state, dispatch] = useReducer(builderReducer, initialBuilder);
  const act = useCallback((action: BuilderAction) => dispatch(action), []);
  return [state, act] as const;
}
