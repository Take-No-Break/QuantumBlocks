/**
 * Read-only access to the generated datasets in `data/` (never edited here; see tools/data-pipeline).
 *
 * The directory is resolved relative to this package (services/mcp/src → ../../../data), not to
 * the working directory, so the server works wherever an agent starts it. QB_DATA_DIR overrides it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ElementIndex, ElementIndexEntry, ElementRecord, SourceCitations, ThermochemistryData } from "@quantumblocks/core";
import { ToolError } from "./errors.ts";

export const DEFAULT_DATA_DIR = fileURLToPath(new URL("../../../data/", import.meta.url));

interface Manifest {
  readonly datasets: Readonly<Record<string, { name: string; citation: string; doi?: string | null }>>;
  readonly methods: Readonly<Record<string, { name: string; citation: string; doi?: string | null }>>;
}

export class DataStore {
  private indexCache: ElementIndex | undefined;
  private manifestCache: Manifest | undefined;
  private thermoCache: ThermochemistryData | undefined;
  private readonly records = new Map<number, ElementRecord>();

  readonly dir: string;

  constructor(dir: string = process.env.QB_DATA_DIR ?? DEFAULT_DATA_DIR) {
    this.dir = dir;
  }

  private readJson<T>(relative: string): T {
    const path = join(this.dir, relative);
    try {
      return JSON.parse(readFileSync(path, "utf8")) as T;
    } catch (error) {
      throw new ToolError("data-unavailable", `Cannot read ${path}: ${(error as Error).message}`);
    }
  }

  index(): ElementIndex {
    return (this.indexCache ??= this.readJson<ElementIndex>("elements.json"));
  }

  manifest(): Manifest {
    return (this.manifestCache ??= this.readJson<Manifest>("manifest.json"));
  }

  thermochemistry(): ThermochemistryData {
    return (this.thermoCache ??= this.readJson<ThermochemistryData>("thermochemistry.json"));
  }

  /** Citations by source id (manifest datasets and methods), as the exporters expect. */
  sources(): SourceCitations {
    const m = this.manifest();
    return { ...m.datasets, ...m.methods };
  }

  /** Index entry by symbol (case-insensitive) or atomic number. */
  entry(symbolOrZ: string | number): ElementIndexEntry {
    const elements = this.index().elements;
    const found =
      typeof symbolOrZ === "number"
        ? elements.find((e) => e.Z === symbolOrZ)
        : /^\d+$/.test(symbolOrZ.trim())
          ? elements.find((e) => e.Z === Number(symbolOrZ.trim()))
          : elements.find((e) => e.symbol.toLowerCase() === symbolOrZ.trim().toLowerCase());
    if (!found) throw new ToolError("unknown-element", `Unknown element "${symbolOrZ}". Use a symbol such as "O" or an atomic number 1–${elements.length}.`);
    return found;
  }

  record(symbolOrZ: string | number): ElementRecord {
    const entry = this.entry(symbolOrZ);
    let record = this.records.get(entry.Z);
    if (!record) {
      record = this.readJson<ElementRecord>(entry.file);
      this.records.set(entry.Z, record);
    }
    return record;
  }
}
