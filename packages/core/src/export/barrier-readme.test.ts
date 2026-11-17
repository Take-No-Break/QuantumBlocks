import { describe, expect, it } from "vitest";
import { barrierReadmeLines, type ComputeResultInput } from "./bundle.js";

const base: ComputeResultInput = { schema: "quantumblocks/compute-result/1", status: "ok", messages: [] };

describe("barrier lines in the molecule README (ADR 0010)", () => {
  it("are absent without a barrier search", () => {
    expect(barrierReadmeLines(undefined)).toEqual([]);
    expect(barrierReadmeLines(base)).toEqual([]);
  });

  it("name the saddle point, each side's barrier and class, and the pathway-only warning", () => {
    const lines = barrierReadmeLines({
      ...base,
      barrier: {
        start: "guess",
        verified: true,
        transition_state: { imaginary_wavenumber_cm1: -830.5 },
        endpoints: [
          { side: "+", bonds_only_here: ["C1-H3"], barrier: { electronic_kj_per_mol: 200.2, gibbs_kj_per_mol: 181.1, lifetime: { half_life_s: 5.8e18, class: { decade: 18, band: "years-or-longer" } } } },
          { side: "-", bonds_only_here: [], barrier: null },
        ],
        issues: ["The - side did not end in a converged minimum."],
      },
    }).join("\n");
    expect(lines).toContain("SADDLE POINT");
    expect(lines).toContain("831i cm⁻¹");
    expect(lines).toContain("ΔE‡ 200.2 kJ/mol, ΔG‡(298.15 K) 181.1 kJ/mol; half-life class years-or-longer (10^18 s)");
    expect(lines).toContain("ΔE‡ n/a");
    expect(lines).toContain("this pathway only");
    expect(lines).toContain("Issues:");
  });
});
