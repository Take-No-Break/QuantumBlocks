// Service availability: GET /health every 10 s while at least one view that uses the service is
// mounted; the method catalog is loaded each time the service comes online.
import { useEffect, useSyncExternalStore } from "react";
import { COMPUTE_ENABLED, computeClient } from "./client.js";
import type { Health, MethodInfo } from "./types.js";

export const HEALTH_INTERVAL_MS = 10_000;

export interface ServiceState {
  /** undefined until the first health check has answered or failed. */
  readonly online: boolean | undefined;
  readonly health: Health | undefined;
  readonly methods: readonly MethodInfo[];
  readonly methodsError: string | undefined;
}

let state: ServiceState = { online: undefined, health: undefined, methods: [], methodsError: undefined };
const listeners = new Set<() => void>();
let users = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: AbortController | undefined;

function set(next: Partial<ServiceState>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

async function check() {
  // A shared copy has no compute service: report offline once and never poll.
  if (!COMPUTE_ENABLED) {
    if (state.online !== false) set({ online: false, health: undefined });
    return;
  }
  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;
  const wasOnline = state.online === true;
  try {
    const health = await computeClient.health(controller.signal);
    if (controller.signal.aborted) return;
    set({ online: true, health });
    if (!wasOnline || state.methods.length === 0) {
      try {
        set({ methods: await computeClient.methods(), methodsError: undefined });
      } catch (error) {
        set({ methodsError: String(error) });
      }
    }
  } catch {
    if (!controller.signal.aborted) set({ online: false, health: undefined });
  } finally {
    if (users > 0 && inFlight === controller) timer = setTimeout(() => void check(), HEALTH_INTERVAL_MS);
  }
}

function acquire() {
  users++;
  if (users === 1) void check();
}

function release() {
  users--;
  if (users === 0) {
    clearTimeout(timer);
    inFlight?.abort();
    inFlight = undefined;
  }
}

/** Re-checks immediately (for a "check again" button). */
export function recheckService() {
  clearTimeout(timer);
  void check();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Subscribes to the service state and keeps the health poll running while mounted. */
export function useComputeService(): ServiceState {
  useEffect(() => {
    acquire();
    return release;
  }, []);
  return useSyncExternalStore(subscribe, () => state);
}
