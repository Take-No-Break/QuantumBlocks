// JobRequest building from the builder's molecule (ADR 0007, "JobRequest").
import type { Molecule } from "@quantumblocks/core";
import { describe, expect, it } from "vitest";
import { builderReducer, initialBuilder, type BuilderAction } from "../builder/useBuilder.js";
import { buildAtomRequest, buildMoleculeRequest, methodProblem } from "./request.js";
import type { MethodInfo, Vec3 } from "./types.js";

const records = new Map([
  [1, { symbol: "H", ground_state: { multiplicity: 2 } }],
  [8, { symbol: "O", ground_state: { multiplicity: 3 } }],
]) as unknown as Parameters<typeof buildMoleculeRequest>[0]["records"];

/** Water built as the user would: O, then two H bonded to it. */
function water(): Molecule {
  // A new atom bonds to the selected one, which stays selected (useBuilder).
  const actions: BuilderAction[] = [
    { type: "add-atom", Z: 8 },
    { type: "add-atom", Z: 1 },
    { type: "add-atom", Z: 1 },
  ];
  return actions.reduce(builderReducer, initialBuilder).molecule;
}

describe("buildMoleculeRequest", () => {
  const molecule = water();
  const [o, h1, h2] = molecule.atoms.map((a) => a.id) as [string, string, string];
  const positions = new Map<string, Vec3>([
    [o, [0, 0, 0.1173]],
    [h1, [0, 0.7572, -0.4692]],
    [h2, [0, -0.7572, -0.4692]],
  ]);
  const account = { charge: 0, multiplicity: 1, issues: [] };

  it("adds a barrier search only when asked (ADR 0010)", () => {
    const plain = buildMoleculeRequest({ molecule, positions, account, records, method: "hf/def2-svp", tasks: { optimize: true, frequencies: false } });
    expect(plain.ok && "saddle" in plain.request).toBe(false);
    const saddle = buildMoleculeRequest({ molecule, positions, account, records, method: "hf/def2-svp", tasks: { optimize: true, frequencies: false }, saddle: { start: "mode", mode: 1 } });
    expect(saddle.ok && saddle.request.saddle).toEqual({ start: "mode", mode: 1 });
  });

  it("sends symbols with VSEPR positions in atom order, charge, multiplicity and free-atom multiplicities", () => {
    const built = buildMoleculeRequest({ molecule, positions, account, records, method: "b3lyp/def2-svp", tasks: { optimize: true, frequencies: false } });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.atomIds).toEqual([o, h1, h2]);
    expect(built.request).toEqual({
      kind: "molecule",
      molecule: {
        atoms: [
          { symbol: "O", position: [0, 0, 0.1173] },
          { symbol: "H", position: [0, 0.7572, -0.4692] },
          { symbol: "H", position: [0, -0.7572, -0.4692] },
        ],
        charge: 0,
        multiplicity: 1,
      },
      method: "b3lyp/def2-svp",
      tasks: { optimize: true, frequencies: false, ledger: true },
      atom_multiplicities: { O: 3, H: 2 },
      time_limit_s: 600,
    });
  });

  it("takes charge and multiplicity from the accounting", () => {
    const built = buildMoleculeRequest({ molecule, positions, account: { charge: 1, multiplicity: 2, issues: [] }, records, method: "hf/def2-svp", tasks: { optimize: false, frequencies: true } });
    expect(built.ok && built.request.molecule).toMatchObject({ charge: 1, multiplicity: 2 });
    expect(built.ok && built.request.tasks).toEqual({ optimize: false, frequencies: true, ledger: true });
  });

  it("refuses input the service would reject", () => {
    const base = { molecule, positions, account, records, method: "b3lyp/def2-svp", tasks: { optimize: true, frequencies: false } };
    expect(buildMoleculeRequest({ ...base, molecule: { atoms: [], bonds: [] } })).toEqual({ ok: false, problem: "empty" });
    expect(buildMoleculeRequest({ ...base, positions: new Map([[o, [0, 0, 0] as Vec3]]) })).toEqual({ ok: false, problem: "missing-position" });
    expect(buildMoleculeRequest({ ...base, positions: undefined })).toEqual({ ok: false, problem: "missing-position" });
    expect(buildMoleculeRequest({ ...base, account: undefined })).toEqual({ ok: false, problem: "missing-record" });
    expect(buildMoleculeRequest({ ...base, records: new Map() })).toEqual({ ok: false, problem: "missing-record" });
    expect(
      buildMoleculeRequest({ ...base, account: { charge: 0, multiplicity: 2, issues: [{ kind: "multiplicity-parity", requested: 2, electrons: 10 }] } }),
    ).toEqual({ ok: false, problem: "multiplicity-parity" });
  });
});

describe("buildAtomRequest", () => {
  it("asks for one neutral atom in its ground-state multiplicity", () => {
    expect(buildAtomRequest({ symbol: "O", ground_state: { multiplicity: 3 } } as Parameters<typeof buildAtomRequest>[0], "b3lyp/def2-svp")).toEqual({
      kind: "atom",
      molecule: { atoms: [{ symbol: "O", position: [0, 0, 0] }], charge: 0, multiplicity: 3 },
      method: "b3lyp/def2-svp",
      tasks: { optimize: false, frequencies: false, ledger: false },
      atom_multiplicities: { O: 3 },
      time_limit_s: 600,
    });
  });
});

describe("methodProblem", () => {
  const method: MethodInfo = { id: "b3lyp/def2-svp", label: "B3LYP/def2-SVP", tier: "B", citations: [], available: true, max_z: 86 };
  it("reports unknown, unavailable and uncovered elements", () => {
    expect(methodProblem(method, [1, 8, 86])).toBeUndefined();
    expect(methodProblem(undefined, [1])).toEqual({ reason: "unknown" });
    expect(methodProblem({ ...method, available: false }, [1])).toEqual({ reason: "unavailable" });
    expect(methodProblem(method, [1, 92, 87, 92])).toEqual({ reason: "element", detail: "Z = 87, Z = 92" });
    expect(methodProblem({ ...method, supported_z: [1, 6] }, [1, 8])).toEqual({ reason: "element", detail: "Z = 8" });
  });
});
