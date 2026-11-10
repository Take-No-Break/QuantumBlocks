import { describe, expect, it } from "vitest";
import { builderReducer, initialBuilder, type BuilderAction, type BuilderState } from "./useBuilder.js";

const run = (actions: BuilderAction[], start: BuilderState = initialBuilder) => actions.reduce(builderReducer, start);

describe("builder state", () => {
  it("bonds new atoms to the selected atom and keeps it selected", () => {
    const s = run([{ type: "set-tool", tool: 2 }, { type: "add-atom", Z: 6 }, { type: "add-atom", Z: 8 }, { type: "add-atom", Z: 8 }]);
    expect(s.molecule.atoms.map((a) => a.Z)).toEqual([6, 8, 8]);
    const [c, o1, o2] = s.molecule.atoms.map((a) => a.id);
    expect(s.molecule.bonds.map((b) => [b.a, b.b, b.order])).toEqual([
      [c, o1, 2],
      [c, o2, 2],
    ]);
    expect(s.selected).toBe(c);
  });

  it("bonds two clicked atoms and updates an existing bond instead of duplicating it", () => {
    let s = run([{ type: "add-atom", Z: 7 }, { type: "select", id: undefined }, { type: "add-atom", Z: 7 }, { type: "select", id: undefined }]);
    const [n1, n2] = s.molecule.atoms.map((a) => a.id) as [string, string];
    s = run([{ type: "click-atom", id: n1 }, { type: "click-atom", id: n2 }], s);
    expect(s.molecule.bonds).toHaveLength(1);
    s = run([{ type: "set-tool", tool: 3 }, { type: "click-atom", id: n2 }, { type: "click-atom", id: n1 }], s);
    expect(s.molecule.bonds).toHaveLength(1);
    expect(s.molecule.bonds[0]!.order).toBe(3);
  });

  it("removes an atom with its bonds, and reverses a dative bond", () => {
    let s = run([{ type: "set-tool", tool: "dative" }, { type: "add-atom", Z: 7 }, { type: "add-atom", Z: 5 }]);
    const [n, b] = s.molecule.atoms.map((a) => a.id) as [string, string];
    expect(s.molecule.bonds[0]).toMatchObject({ a: n, b, dative: true, order: 1 });
    s = run([{ type: "reverse-bond", id: s.molecule.bonds[0]!.id }], s);
    expect(s.molecule.bonds[0]).toMatchObject({ a: b, b: n });
    s = run([{ type: "remove-atom", id: n }], s);
    expect(s.molecule.atoms).toHaveLength(1);
    expect(s.molecule.bonds).toHaveLength(0);
  });

  it("sets and clears the requested multiplicity", () => {
    let s = run([{ type: "set-multiplicity", multiplicity: 3 }]);
    expect(s.molecule.multiplicity).toBe(3);
    s = run([{ type: "set-multiplicity", multiplicity: undefined }], s);
    expect("multiplicity" in s.molecule).toBe(false);
  });

  it("keeps a template caveat until the structure is edited", () => {
    const molecule = { atoms: [{ id: "o1", Z: 8, charge: 0 }, { id: "o2", Z: 8, charge: 0 }], bonds: [{ id: "b", a: "o1", b: "o2", order: 2 as const }] };
    let s = run([{ type: "replace", molecule, caveat: "o2Triplet" }]);
    expect(s.caveat).toBe("o2Triplet");
    s = run([{ type: "select", id: "o1" }, { type: "set-tool", tool: 1 }], s);
    expect(s.caveat).toBe("o2Triplet");
    s = run([{ type: "set-charge", id: "o1", charge: 1 }], s);
    expect(s.caveat).toBeUndefined();
  });
});
