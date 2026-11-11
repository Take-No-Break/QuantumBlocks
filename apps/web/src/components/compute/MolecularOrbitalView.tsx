// Isosurface of a computed orbital (Tier B), drawn like Tier A: orange positive phase, blue
// negative phase with mesh lines so the phase is not carried by color alone (SPEC §9).
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import type { ComputedOrbitalMesh } from "../../compute/orbitalMeshes.js";

export const POSITIVE = "#e8743b";
export const NEGATIVE = "#3b7de8";

function useSurfaceGeometry(surface: { positions: Float32Array; normals: Float32Array } | undefined): THREE.BufferGeometry | undefined {
  const geometry = useMemo(() => {
    if (!surface || surface.positions.length === 0) return undefined;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(surface.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(surface.normals, 3));
    return g;
  }, [surface]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  return geometry;
}

/**
 * Renders both phases of one computed orbital. Mesh coordinates are in Å (as the service's grid);
 * `scale` and `position` place them in the caller's scene.
 */
export function MolecularOrbitalSurface({
  mesh,
  opacity = 0.6,
  scale = 1,
  position = [0, 0, 0],
}: {
  mesh: ComputedOrbitalMesh;
  opacity?: number;
  scale?: number;
  position?: readonly [number, number, number];
}) {
  const positive = useSurfaceGeometry(mesh.positive);
  const negative = useSurfaceGeometry(mesh.negative);
  const transparent = opacity < 1;
  return (
    <group scale={scale} position={[position[0], position[1], position[2]]}>
      {positive && (
        <mesh geometry={positive} renderOrder={2}>
          <meshStandardMaterial color={POSITIVE} side={THREE.DoubleSide} transparent={transparent} opacity={opacity} depthWrite={!transparent} roughness={0.5} />
        </mesh>
      )}
      {negative && (
        <>
          <mesh geometry={negative} renderOrder={2}>
            <meshStandardMaterial color={NEGATIVE} side={THREE.DoubleSide} transparent={transparent} opacity={opacity} depthWrite={!transparent} roughness={0.5} />
          </mesh>
          <mesh geometry={negative} renderOrder={3}>
            <meshBasicMaterial color="#0b2a5c" wireframe transparent opacity={0.18} />
          </mesh>
        </>
      )}
    </group>
  );
}

/** Largest distance from `centre` to the mesh bounds, in the mesh's unit (Å). */
export function meshRadius(mesh: ComputedOrbitalMesh, centre: readonly [number, number, number]): number {
  const b = mesh.bounds;
  if (!b) return 0;
  let r = 0;
  for (const x of [b.min[0], b.max[0]])
    for (const y of [b.min[1], b.max[1]])
      for (const z of [b.min[2], b.max[2]]) r = Math.max(r, Math.hypot(x - centre[0], y - centre[1], z - centre[2]));
  return r;
}
