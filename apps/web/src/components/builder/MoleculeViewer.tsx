import type { ElementRecord, EnergyLedger, Molecule, MoleculeGeometry, Vec3 } from "@quantumblocks/core";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { covalentRadius } from "../../builder/chemistry.js";
import type { ComputedOrbitalMesh } from "../../compute/orbitalMeshes.js";
import { MolecularOrbitalSurface, meshRadius } from "../compute/MolecularOrbitalView.js";

/**
 * Atom colors: a project palette for the most common elements, block colors for the rest.
 * The symbol is always drawn on the atom, so color is not the only carrier (SPEC §9).
 */
const ELEMENT_COLORS: Record<string, string> = {
  H: "#f2f2f2",
  C: "#4a4f57",
  N: "#3c63d6",
  O: "#d8443c",
  F: "#7cc46a",
  Cl: "#3fae4c",
  Br: "#9a4a2a",
  I: "#7a3fa0",
  S: "#e2c23a",
  P: "#e08a2c",
  B: "#e3a39a",
  Na: "#9a6fd6",
  Xe: "#4aa8b8",
};
const BLOCK_COLORS = { s: "#c28bd6", p: "#d9b56a", d: "#8fb3e0", f: "#b6a3e6" } as const;

function colorOf(record: ElementRecord | undefined): string {
  if (!record) return "#999999";
  return ELEMENT_COLORS[record.symbol] ?? BLOCK_COLORS[record.position.block];
}

const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);

function Label({ text, position, size, color = "#111111" }: { text: string; position: THREE.Vector3; size: number; color?: string }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.font = "bold 44px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.lineWidth = 6;
      context.strokeStyle = "rgba(255,255,255,0.85)";
      context.strokeText(text, 64, 34);
      context.fillStyle = color;
      context.fillText(text, 64, 34);
    }
    return new THREE.CanvasTexture(canvas);
  }, [text, color]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <sprite position={position} scale={[size * 2, size, 1]} renderOrder={10}>
      <spriteMaterial map={texture} transparent depthTest={false} />
    </sprite>
  );
}

function Cylinder({ from, to, radius, color, onClick }: { from: THREE.Vector3; to: THREE.Vector3; radius: number; color: string; onClick?: (e: ThreeEvent<MouseEvent>) => void }) {
  const mid = from.clone().add(to).multiplyScalar(0.5);
  const direction = to.clone().sub(from);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  return (
    <mesh position={mid} quaternion={quaternion} {...(onClick ? { onClick } : {})}>
      <cylinderGeometry args={[radius, radius, direction.length(), 12]} />
      <meshStandardMaterial color={color} roughness={0.6} />
    </mesh>
  );
}

function Arrow({ from, to, color }: { from: THREE.Vector3; to: THREE.Vector3; color: string }) {
  const direction = to.clone().sub(from);
  const length = direction.length();
  if (length < 1e-6) return null;
  const head = Math.min(0.35 * length, 0.25);
  const shaftEnd = from.clone().add(direction.clone().multiplyScalar((length - head) / length));
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  return (
    <group>
      <Cylinder from={from} to={shaftEnd} radius={0.03} color={color} />
      <mesh position={shaftEnd.clone().add(direction.clone().normalize().multiplyScalar(head / 2))} quaternion={quaternion}>
        <coneGeometry args={[0.09, head, 12]} />
        <meshStandardMaterial color={color} />
      </mesh>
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
    camera.position.copy(direction.multiplyScalar(distance));
    camera.near = distance / 100;
    camera.far = distance * 100;
    camera.updateProjectionMatrix();
  }, [camera, distance]);
  useFrame(() => controls.current?.update());
  return null;
}

export const ENERGY_IN = "#d8443c";
export const ENERGY_OUT = "#2f9e5a";

export interface MoleculeViewerProps {
  readonly molecule: Molecule;
  /** VSEPR geometry, or the computed one (Tier B, no electron domains). Positions in Å. */
  readonly geometry: Pick<MoleculeGeometry, "positions" | "electronDomains"> | undefined;
  /** A new geometry is being computed in the worker. */
  readonly computing: boolean;
  readonly records: ReadonlyMap<number, ElementRecord>;
  readonly selected: string | undefined;
  readonly ledger: EnergyLedger | undefined;
  readonly showEnergy: boolean;
  readonly onAtomClick: (id: string) => void;
  readonly onDropElement: (Z: number) => void;
  /** Computed molecular orbital (Tier B) drawn over a computed geometry; coordinates in Å. */
  readonly orbital?: ComputedOrbitalMesh | undefined;
  /** Computed ledger total (kJ/mol): one arrow for the molecule as a whole (ADR 0007). */
  readonly moleculeEnergyKJ?: number | undefined;
  /** Method label when the computed geometry is shown; replaces the VSEPR legend line. */
  readonly computedLabel?: string | undefined;
}

export function MoleculeViewer(props: MoleculeViewerProps) {
  const { t } = useTranslation();
  const { molecule, geometry, records, selected, ledger, showEnergy } = props;
  const recordOf = (id: string) => records.get(molecule.atoms.find((a) => a.id === id)?.Z ?? -1);

  // Centre the molecule.
  const centre = useMemo(() => {
    const c = new THREE.Vector3();
    if (!geometry || geometry.positions.size === 0) return c;
    for (const p of geometry.positions.values()) c.add(v3(p));
    return c.multiplyScalar(1 / geometry.positions.size);
  }, [geometry]);
  const pos = (id: string) => {
    const p = geometry?.positions.get(id);
    return p ? v3(p).sub(centre) : undefined;
  };
  let extent = 1.5;
  for (const p of geometry?.positions.values() ?? []) extent = Math.max(extent, v3(p).sub(centre).length() + 1);
  if (props.orbital) extent = Math.max(extent, meshRadius(props.orbital, [centre.x, centre.y, centre.z]));

  // Energy arrows: bonds release energy (arrow outward from the bond), ionization takes energy in (arrow into the atom).
  const maxEnergy = Math.max(1, ...(ledger?.entries.map((e) => Math.abs(e.value_kJ ?? 0)) ?? []));
  const arrowLength = (value: number) => 0.4 + 0.9 * Math.sqrt(Math.abs(value) / maxEnergy);

  return (
    <div
      className="molecule-viewer"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-quantumblocks-z")) e.preventDefault();
      }}
      onDrop={(e) => {
        const z = Number(e.dataTransfer.getData("application/x-quantumblocks-z"));
        if (z > 0) {
          e.preventDefault();
          props.onDropElement(z);
        }
      }}
    >
      {molecule.atoms.length === 0 ? (
        <p className="empty-hint">{t("builder.emptyHint")}</p>
      ) : (
        <Canvas camera={{ position: [0.3, 0.4, 1], fov: 40 }} aria-label={t("builder.canvasLabel")}>
          <ambientLight intensity={0.8} />
          <directionalLight position={[3, 5, 4]} intensity={1.5} />
          <directionalLight position={[-4, -2, -3]} intensity={0.5} />
          <Controls distance={extent * 3} />
          {geometry &&
            molecule.bonds.map((b) => {
              const a = pos(b.a);
              const c = pos(b.b);
              if (!a || !c) return null;
              const axis = c.clone().sub(a).normalize();
              const side = new THREE.Vector3(0, 0, 1).cross(axis);
              if (side.lengthSq() < 1e-6) side.set(1, 0, 0).cross(axis);
              side.normalize().multiplyScalar(0.09);
              const count = b.dative ? 1 : b.order;
              const offsets = count === 1 ? [0] : count === 2 ? [-0.5, 0.5] : [-1, 0, 1];
              return (
                <group key={b.id}>
                  {offsets.map((o) => (
                    <Cylinder
                      key={o}
                      from={a.clone().add(side.clone().multiplyScalar(o * 1.6))}
                      to={c.clone().add(side.clone().multiplyScalar(o * 1.6))}
                      radius={count === 1 ? 0.07 : 0.045}
                      color={b.dative ? "#c98a2b" : "#9aa1ab"}
                    />
                  ))}
                  {b.dative && <Arrow from={a.clone().lerp(c, 0.35)} to={a.clone().lerp(c, 0.65)} color="#c98a2b" />}
                </group>
              );
            })}
          {geometry &&
            molecule.atoms.map((atom) => {
              const p = pos(atom.id);
              const record = records.get(atom.Z);
              if (!p) return null;
              const r = 0.35 * covalentRadius(record) + 0.12;
              const isSelected = selected === atom.id;
              return (
                <group key={atom.id}>
                  <mesh
                    position={p}
                    onClick={(e) => {
                      e.stopPropagation();
                      // A click that ends a rotation drag is not a selection (R3F still fires onClick).
                      if (e.delta > 4) return;
                      props.onAtomClick(atom.id);
                    }}
                  >
                    <sphereGeometry args={[r, 32, 16]} />
                    <meshStandardMaterial color={colorOf(record)} roughness={0.45} emissive={isSelected ? "#2f6fdb" : "#000000"} emissiveIntensity={isSelected ? 0.6 : 0} />
                  </mesh>
                  <Label
                    text={`${record?.symbol ?? "?"}${atom.charge ? (atom.charge > 0 ? `${atom.charge > 1 ? atom.charge : ""}+` : `${atom.charge < -1 ? -atom.charge : ""}−`) : ""}`}
                    position={p.clone().add(new THREE.Vector3(0, 0, 0))}
                    size={0.32}
                  />
                </group>
              );
            })}
          {geometry?.electronDomains.map((d, i) => {
            const atomPos = pos(d.atom);
            if (!atomPos) return null;
            const p = v3(d.position).sub(centre);
            const direction = p.clone().sub(atomPos).normalize();
            const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
            const r = 0.35 * covalentRadius(recordOf(d.atom)) + 0.12;
            const tip = atomPos.clone().add(direction.clone().multiplyScalar(r + 0.28));
            return d.kind === "lone-pair" ? (
              <mesh key={i} position={tip} quaternion={quaternion} scale={[0.13, 0.24, 0.13]}>
                <sphereGeometry args={[1, 16, 12]} />
                <meshStandardMaterial color="#7b8ce0" transparent opacity={0.55} />
              </mesh>
            ) : (
              <mesh key={i} position={tip}>
                <sphereGeometry args={[0.07, 12, 8]} />
                <meshStandardMaterial color="#f0a020" emissive="#f0a020" emissiveIntensity={0.5} />
              </mesh>
            );
          })}
          {showEnergy &&
            ledger?.entries.map((entry, i) => {
              if (entry.value_kJ === null) return null;
              const length = arrowLength(entry.value_kJ);
              if (entry.kind === "bond") {
                const a = pos(entry.atoms[0]);
                const c = pos(entry.atoms[1]);
                if (!a || !c) return null;
                const mid = a.clone().lerp(c, 0.5);
                const out = mid.clone().normalize();
                if (out.lengthSq() < 1e-6) out.copy(new THREE.Vector3(0, 0, 1).cross(c.clone().sub(a)).normalize());
                if (out.lengthSq() < 1e-6) out.set(0, 1, 0);
                return <Arrow key={i} from={mid.clone().add(out.clone().multiplyScalar(0.15))} to={mid.clone().add(out.clone().multiplyScalar(0.15 + length))} color={ENERGY_OUT} />;
              }
              const p = pos(entry.atom);
              if (!p) return null;
              const up = new THREE.Vector3(0, 1, 0);
              const into = entry.value_kJ > 0;
              const start = p.clone().add(up.clone().multiplyScalar(into ? 0.5 + length : 0.5));
              const end = p.clone().add(up.clone().multiplyScalar(into ? 0.5 : 0.5 + length));
              return <Arrow key={i} from={start} to={end} color={into ? ENERGY_IN : ENERGY_OUT} />;
            })}
          {props.orbital && <MolecularOrbitalSurface mesh={props.orbital} position={[-centre.x, -centre.y, -centre.z]} opacity={0.55} />}
          {showEnergy && props.moleculeEnergyKJ !== undefined && props.moleculeEnergyKJ !== 0 && (
            // Energy out (bound, negative total): arrow away from the molecule; energy in: arrow into it.
            <Arrow
              from={new THREE.Vector3(0, props.moleculeEnergyKJ < 0 ? extent * 0.7 : extent * 0.7 + 1.2, 0)}
              to={new THREE.Vector3(0, props.moleculeEnergyKJ < 0 ? extent * 0.7 + 1.2 : extent * 0.7, 0)}
              color={props.moleculeEnergyKJ < 0 ? ENERGY_OUT : ENERGY_IN}
            />
          )}
        </Canvas>
      )}
      {props.computing && molecule.atoms.length > 0 && (
        <p className="viewer-status" aria-live="polite">
          {t("builder.computingGeometry")}
        </p>
      )}
      <ul className="viewer-legend">
        <li>
          <span className="legend-dot lone-pair" aria-hidden="true" /> {t("builder.legendLonePair")}
        </li>
        <li>
          <span className="legend-dot radical" aria-hidden="true" /> {t("builder.legendRadical")}
        </li>
        {showEnergy && (
          <>
            <li>
              <span className="legend-line energy-in" aria-hidden="true" /> {t("builder.legendEnergyIn")}
            </li>
            <li>
              <span className="legend-line energy-out" aria-hidden="true" /> {t("builder.legendEnergyOut")}
            </li>
          </>
        )}
        {props.orbital && (
          <>
            <li>
              <span className="swatch phase-positive" aria-hidden="true" /> {t("viewer.positive")}
            </li>
            <li>
              <span className="swatch phase-negative" aria-hidden="true" /> {t("viewer.negative")}
            </li>
          </>
        )}
        <li>{props.computedLabel ? t("compute.legendComputed", { method: props.computedLabel }) : t("builder.legendGeometry")}</li>
      </ul>
    </div>
  );
}
