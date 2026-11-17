// Citations written into bundles: data/manifest.json datasets and methods, by source id.
import type { SourceCitations } from "@quantumblocks/core";
import { manifest } from "../data.js";

export const exportSources: SourceCitations = { ...manifest.datasets, ...manifest.methods };
