// Runs buildGeometry in a Web Worker. Edits are debounced; the previous geometry stays on screen
// until the new one arrives, and answers to superseded requests are dropped.
import type { AtomAccount, AtomInfo, ElementRecord, Molecule, MoleculeGeometry, Vec3 } from "@quantumblocks/core";
import { useEffect, useRef, useState } from "react";
import type { RadiusTable } from "./bondLength.js";
import type { GeometryRequest, GeometryResponse } from "./geometry.worker.js";

const DEBOUNCE_MS = 80;

export interface GeometryState {
  readonly geometry: MoleculeGeometry | undefined;
  readonly computing: boolean;
  readonly error: string | undefined;
}

export function useGeometry(
  molecule: Molecule,
  accounts: readonly AtomAccount[] | undefined,
  infoOf: (Z: number) => AtomInfo | undefined,
  records: ReadonlyMap<number, ElementRecord>,
): GeometryState {
  const worker = useRef<Worker | null>(null);
  const latest = useRef(0);
  const [state, setState] = useState<GeometryState>({ geometry: undefined, computing: false, error: undefined });

  useEffect(() => {
    const w = new Worker(new URL("./geometry.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (event: MessageEvent<GeometryResponse>) => {
      const { id, geometry, error } = event.data;
      if (id !== latest.current) return; // superseded by a newer edit
      if (error || !geometry) {
        setState((s) => ({ ...s, computing: false, error: error ?? "no geometry" }));
        return;
      }
      setState({
        geometry: { ...geometry, positions: new Map(geometry.positions as [string, Vec3][]) },
        computing: false,
        error: undefined,
      });
    };
    worker.current = w;
    return () => w.terminate();
  }, []);

  useEffect(() => {
    if (!accounts || molecule.atoms.length === 0) {
      latest.current++;
      setState({ geometry: undefined, computing: false, error: undefined });
      return;
    }
    const id = ++latest.current;
    setState((s) => ({ ...s, computing: true }));
    const timer = setTimeout(() => {
      const zs = [...new Set(molecule.atoms.map((a) => a.Z))];
      const infos = zs.map((z) => infoOf(z)).filter((i): i is AtomInfo => i !== undefined);
      const radii: Record<number, RadiusTable[number]> = {};
      for (const z of zs) {
        const r = records.get(z)?.covalent_radius_pm;
        if (r) radii[z] = { ...(r.single !== undefined ? { single: r.single } : {}), ...(r.double !== undefined ? { double: r.double } : {}), ...(r.triple !== undefined ? { triple: r.triple } : {}) };
      }
      const request: GeometryRequest = { id, molecule, accounts, infos, radii };
      worker.current?.postMessage(request);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [molecule, accounts, infoOf, records]);

  return state;
}
