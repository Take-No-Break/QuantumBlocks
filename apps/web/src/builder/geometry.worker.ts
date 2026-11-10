// Builds molecule geometries off the main thread (SPEC §9: the UI never blocks during computation).
import { buildGeometry, type AtomAccount, type AtomInfo, type Molecule, type MoleculeGeometry } from "@quantumblocks/core";
import { radiusFor, type RadiusTable } from "./bondLength.js";

export interface GeometryRequest {
  readonly id: number;
  readonly molecule: Molecule;
  readonly accounts: readonly AtomAccount[];
  readonly infos: readonly AtomInfo[];
  readonly radii: RadiusTable;
}

export type SerializedGeometry = Omit<MoleculeGeometry, "positions"> & { readonly positions: readonly (readonly [string, readonly [number, number, number]])[] };

export interface GeometryResponse {
  readonly id: number;
  readonly geometry?: SerializedGeometry;
  readonly error?: string;
}

self.onmessage = (event: MessageEvent<GeometryRequest>) => {
  const { id, molecule, accounts, infos, radii } = event.data;
  try {
    const infoByZ = new Map(infos.map((i) => [i.Z, i]));
    const geometry = buildGeometry(molecule, accounts, (Z) => infoByZ.get(Z), (a, b, order) => radiusFor(radii, a, order) + radiusFor(radii, b, order));
    const response: GeometryResponse = { id, geometry: { ...geometry, positions: [...geometry.positions.entries()] } };
    (self as unknown as Worker).postMessage(response);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: String(error) } satisfies GeometryResponse);
  }
};
