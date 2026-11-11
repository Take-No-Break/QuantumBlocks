import { meanRadius, type Orbital } from "@quantumblocks/core";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { ComputedOrbitalMesh } from "../compute/orbitalMeshes.js";
import { BOHR_ANGSTROM, type Vec3 } from "../compute/types.js";
import { unitMesh, type UnitMesh } from "../orbitals/meshPool.js";
import { MolecularOrbitalSurface, meshRadius } from "./compute/MolecularOrbitalView.js";

export type SizeMode = "schematic" | "physical";

/**
 * Scale applied to the Z_eff = 1 mesh.
 * physical: r → r / Z_eff (bohr).
 * schematic: ⟨r⟩ of the orbital → n, so every shell is visible around the inner ones.
 */
export function orbitalScale(orbital: Pick<Orbital, "n" | "l" | "zeff">, mode: SizeMode): number {
  return mode === "physical" ? 1 / orbital.zeff.value : orbital.n / meanRadius(orbital.n, orbital.l, 1);
}

const POSITIVE = "#e8743b";
const NEGATIVE = "#3b7de8";

function useGeometry(surface: UnitMesh["positive"] | undefined): THREE.BufferGeometry | undefined {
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

function OrbitalSurface({ mesh, scale, opacity }: { mesh: UnitMesh; scale: number; opacity: number }) {
  const positive = useGeometry(mesh.positive);
  const negative = useGeometry(mesh.negative);
  const transparent = opacity < 1;
  return (
    <group scale={scale}>
      {positive && (
        <mesh geometry={positive}>
          <meshStandardMaterial color={POSITIVE} side={THREE.DoubleSide} transparent={transparent} opacity={opacity} depthWrite={!transparent} roughness={0.5} />
        </mesh>
      )}
      {negative && (
        <>
          <mesh geometry={negative}>
            <meshStandardMaterial color={NEGATIVE} side={THREE.DoubleSide} transparent={transparent} opacity={opacity} depthWrite={!transparent} roughness={0.5} />
          </mesh>
          {/* The mesh lines are a pattern, so the phase is not shown by color alone (SPEC §9). */}
          <mesh geometry={negative}>
            <meshBasicMaterial color="#0b2a5c" wireframe transparent opacity={0.18} />
          </mesh>
        </>
      )}
    </group>
  );
}

function Controls({ distance }: { distance: number }) {
  const { camera, gl } = useThree();
  const controls = useRef<OrbitControls | null>(null);
  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = true;
    controls.current = c;
    return () => c.dispose();
  }, [camera, gl]);
  useEffect(() => {
    const direction = camera.position.clone().normalize();
    if (direction.lengthSq() === 0) direction.set(1, 0.8, 1).normalize();
    camera.position.copy(direction.multiplyScalar(distance));
    camera.near = distance / 100;
    camera.far = distance * 100;
    camera.updateProjectionMatrix();
    controls.current?.update();
  }, [camera, distance]);
  useFrame(() => controls.current?.update());
  return null;
}

function AxisLabel({ text, position }: { text: string; position: [number, number, number] }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#8a93a0";
      context.font = "bold 44px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(text, 32, 34);
    }
    return new THREE.CanvasTexture(canvas);
  }, [text]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position={position} scale={0.08 * Math.hypot(...position)}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}

function Axes({ length }: { length: number }) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-length, 0, 0, length, 0, 0, 0, -length, 0, 0, length, 0, 0, 0, -length, 0, 0, length], 3),
    );
    return g;
  }, [length]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <>
      <lineSegments geometry={geometry}>
        <lineBasicMaterial color="#8a93a0" transparent opacity={0.6} />
      </lineSegments>
      <AxisLabel text="x" position={[length * 1.08, 0, 0]} />
      <AxisLabel text="y" position={[0, length * 1.08, 0]} />
      <AxisLabel text="z" position={[0, 0, length * 1.08]} />
    </>
  );
}

/** Tier B orbitals from the compute service, shown instead of Tier A (ADR 0007). */
export interface ComputedOrbitals {
  readonly meshes: readonly { readonly label: string; readonly mesh: ComputedOrbitalMesh }[];
  /** Atom position in the service's coordinates, Å; the scene is centred on it. */
  readonly centre: Vec3;
  /** Selected orbitals whose meshes are still being fetched or built. */
  readonly pending: number;
  readonly error: string | undefined;
}

export interface OrbitalViewerProps {
  readonly orbitals: readonly Orbital[];
  readonly sizeMode: SizeMode;
  readonly fraction: number;
  readonly computed?: ComputedOrbitals | undefined;
}

export function OrbitalViewer({ orbitals, sizeMode, fraction, computed }: OrbitalViewerProps) {
  const { t } = useTranslation();
  const [meshes, setMeshes] = useState(new Map<string, UnitMesh>());
  const [failed, setFailed] = useState<string | undefined>();
  const keyOf = (o: Orbital) => `${o.n}/${o.l}/${o.ml}/${fraction}`;

  useEffect(() => {
    let cancelled = false;
    for (const o of orbitals) {
      const key = keyOf(o);
      unitMesh(o.n, o.l, o.ml, fraction).then(
        (mesh) => {
          if (!cancelled) setMeshes((current) => (current.has(key) ? current : new Map(current).set(key, mesh)));
        },
        (error: unknown) => {
          if (!cancelled) setFailed(String(error));
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [orbitals, fraction]); // keyOf depends only on fraction

  const ready = computed ? [] : orbitals.filter((o) => meshes.has(keyOf(o)));
  // Tier B meshes are in Å around the atom; the scene is in bohr (physical size).
  const toBohr = 1 / BOHR_ANGSTROM;
  const extent = computed
    ? Math.max(0.5, ...computed.meshes.map((m) => meshRadius(m.mesh, computed.centre) * toBohr * 0.75))
    : Math.max(
        sizeMode === "physical" ? 0.5 : 1,
        ...ready.map((o) => (meshes.get(keyOf(o))?.extent ?? 0) * orbitalScale(o, sizeMode) * 0.75),
      );
  const shownCount = computed ? computed.meshes.length : orbitals.length;
  const opacity = shownCount > 1 ? 0.55 : 0.9;

  return (
    <div className="orbital-viewer">
      <Canvas camera={{ position: [1, 0.8, 1], fov: 40 }} aria-label={t("viewer.canvasLabel")}>
        <ambientLight intensity={0.7} />
        <directionalLight position={[3, 5, 4]} intensity={1.6} />
        <directionalLight position={[-4, -2, -3]} intensity={0.5} />
        <Controls distance={extent * 4.2} />
        {/* Chemistry convention: z up. three.js is y-up, so rotate the scene about x. */}
        <group rotation={[-Math.PI / 2, 0, 0]}>
          <Axes length={extent * 1.1} />
          {ready.map((o) => (
            <OrbitalSurface key={o.label} mesh={meshes.get(keyOf(o))!} scale={orbitalScale(o, sizeMode)} opacity={opacity} />
          ))}
          {computed?.meshes.map((m) => (
            <MolecularOrbitalSurface
              key={m.label}
              mesh={m.mesh}
              scale={toBohr}
              position={[-computed.centre[0] * toBohr, -computed.centre[1] * toBohr, -computed.centre[2] * toBohr]}
              opacity={opacity}
            />
          ))}
        </group>
      </Canvas>
      <div className="viewer-status" aria-live="polite">
        {computed
          ? computed.error
            ? t("viewer.failed", { error: computed.error })
            : computed.pending > 0
              ? t("viewer.computing", { done: computed.meshes.length, total: computed.meshes.length + computed.pending })
              : orbitals.length === 0
                ? t("viewer.nothingSelected")
                : null
          : failed
          ? t("viewer.failed", { error: failed })
          : ready.length < orbitals.length
            ? t("viewer.computing", { done: ready.length, total: orbitals.length })
            : orbitals.length === 0
              ? t("viewer.nothingSelected")
              : null}
      </div>
      <ul className="viewer-legend">
        <li>
          <span className="swatch phase-positive" aria-hidden="true" /> {t("viewer.positive")}
        </li>
        <li>
          <span className="swatch phase-negative" aria-hidden="true" /> {t("viewer.negative")}
        </li>
        <li>{computed ? t("compute.tierB.scale") : t(sizeMode === "physical" ? "viewer.scalePhysical" : "viewer.scaleSchematic")}</li>
      </ul>
    </div>
  );
}
