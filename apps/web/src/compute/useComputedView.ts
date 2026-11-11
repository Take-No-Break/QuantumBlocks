// What the builder's 3D view shows from a finished compute run: the computed geometry (atoms keyed by
// request order) and the isosurface of a selected molecular orbital.
import type { Molecule } from "@quantumblocks/core";
import { useEffect, useMemo, useState } from "react";
import { computedOrbitalMesh, type ComputedOrbitalMesh } from "./orbitalMeshes.js";
import type { ComputeResult, Spin, Vec3 } from "./types.js";
import type { ComputeRun } from "./useCompute.js";

export type GeometryView = "vsepr" | "computed";

export interface SelectedOrbital {
  readonly spin: Spin;
  readonly index: number;
}

/** Kept with a builder run: the molecule it was submitted for and its atom ids in request order. */
export interface RunContext {
  readonly molecule: Molecule;
  readonly atomIds: readonly string[];
}

/**
 * The run still describes the builder's molecule. Every edit creates a new molecule object
 * (useBuilder), so identity is the test; selection and tool changes keep the object.
 */
export function runMatches(run: Pick<ComputeRun<RunContext>, "request" | "context">, molecule: Molecule): boolean {
  return run.request !== undefined && run.context?.molecule === molecule;
}

/** Computed positions (Å) by builder atom id, when the result has one position per requested atom. */
export function computedPositions(result: ComputeResult | undefined, atomIds: readonly string[] | undefined): Map<string, Vec3> | undefined {
  const atoms = result?.geometry?.atoms;
  if (!atoms || !atomIds || atoms.length !== atomIds.length) return undefined;
  return new Map(atomIds.map((id, i) => [id, atoms[i]!.position] as const));
}

export function useComputedView(run: ComputeRun<RunContext>, current: boolean) {
  const [view, setView] = useState<GeometryView>("vsepr");
  const [selected, setSelected] = useState<SelectedOrbital | undefined>();
  const [mesh, setMesh] = useState<ComputedOrbitalMesh | undefined>();
  const [meshState, setMeshState] = useState<{ loading: boolean; error: string | undefined }>({ loading: false, error: undefined });

  const positions = useMemo(() => (current ? computedPositions(run.result, run.context?.atomIds) : undefined), [current, run.result, run.context]);

  // A new run starts from the VSEPR view with no orbital selected.
  useEffect(() => {
    setView("vsepr");
    setSelected(undefined);
  }, [run.jobId]);

  useEffect(() => {
    setMesh(undefined);
    if (!selected || !run.jobId || !current) {
      setMeshState({ loading: false, error: undefined });
      return;
    }
    let live = true;
    setMeshState({ loading: true, error: undefined });
    computedOrbitalMesh(run.jobId, selected.spin, selected.index).then(
      (m) => {
        if (!live) return;
        setMesh(m);
        setMeshState({ loading: false, error: undefined });
      },
      (error: unknown) => live && setMeshState({ loading: false, error: String(error instanceof Error ? error.message : error) }),
    );
    return () => {
      live = false;
    };
  }, [selected, run.jobId, current]);

  const shownView: GeometryView = view === "computed" && positions ? "computed" : "vsepr";
  return {
    /** Geometry shown in the 3D view. */
    view: shownView,
    canShowComputed: positions !== undefined,
    setView,
    positions,
    selected,
    /** Selecting an orbital switches to the computed geometry, which its grid belongs to. */
    select: (orbital: SelectedOrbital | undefined) => {
      setSelected(orbital);
      if (orbital) setView("computed");
    },
    /** The orbital mesh, only while the computed geometry is shown. */
    mesh: shownView === "computed" ? mesh : undefined,
    meshLoading: meshState.loading,
    meshError: meshState.error,
  };
}
