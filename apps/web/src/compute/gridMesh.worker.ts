// Meshes orbital grids from the compute service off the main thread (SPEC §8).
import { gridMesh } from "@quantumblocks/core";

export interface GridMeshRequest {
  readonly id: number;
  readonly size: number;
  readonly spacing: number;
  readonly origin: readonly [number, number, number];
  readonly values: Float32Array;
  readonly fraction: number;
}

export interface GridMeshResponse {
  readonly id: number;
  readonly positive?: { positions: Float32Array; normals: Float32Array };
  readonly negative?: { positions: Float32Array; normals: Float32Array };
  readonly level?: number;
  readonly gridProbability?: number;
  readonly bounds?: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  readonly error?: string;
}

self.onmessage = (event: MessageEvent<GridMeshRequest>) => {
  const { id, size, spacing, origin, values, fraction } = event.data;
  try {
    const mesh = gridMesh({ size, spacing, origin, values }, { fraction });
    const response: GridMeshResponse = {
      id,
      positive: mesh.positive,
      negative: mesh.negative,
      level: mesh.level,
      gridProbability: mesh.gridProbability,
      ...(mesh.bounds ? { bounds: mesh.bounds } : {}),
    };
    const buffers = [mesh.positive, mesh.negative].flatMap((s) => [s.positions.buffer, s.normals.buffer]);
    (self as unknown as Worker).postMessage(response, buffers as ArrayBuffer[]);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: String(error) } satisfies GridMeshResponse);
  }
};
