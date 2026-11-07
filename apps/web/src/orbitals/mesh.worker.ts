// Builds orbital isosurfaces off the main thread (SPEC §8: meshing in a Web Worker).
import { orbitalMesh } from "@quantumblocks/core";

export interface MeshRequest {
  readonly id: number;
  readonly n: number;
  readonly l: number;
  readonly m: number;
  readonly fraction: number;
  readonly size: number;
}

export interface MeshResponse {
  readonly id: number;
  readonly positive: { positions: Float32Array; normals: Float32Array };
  readonly negative: { positions: Float32Array; normals: Float32Array };
  readonly extent: number;
  readonly gridProbability: number;
  readonly error?: string;
}

self.onmessage = (event: MessageEvent<MeshRequest>) => {
  const { id, n, l, m, fraction, size } = event.data;
  try {
    // Z_eff = 1: the shape only scales with Z_eff (r → r / Z_eff), so one mesh serves every element.
    const mesh = orbitalMesh({ n, l, m, zeff: 1 }, { fraction, size });
    const response: MeshResponse = {
      id,
      positive: mesh.positive,
      negative: mesh.negative,
      extent: mesh.extent,
      gridProbability: mesh.gridProbability,
    };
    const buffers = [mesh.positive, mesh.negative].flatMap((s) => [s.positions.buffer, s.normals.buffer]);
    (self as unknown as Worker).postMessage(response, buffers as ArrayBuffer[]);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: String(error) });
  }
};
