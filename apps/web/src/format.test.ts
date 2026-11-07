import { describe, expect, it } from "vitest";
import { formatConfiguration, formatTerm } from "./format.js";

describe("format", () => {
  it("writes occupation numbers as superscripts", () => {
    expect(formatConfiguration("[Ar] 3d6 4s2")).toBe("[Ar] 3d⁶ 4s²");
    expect(formatConfiguration("[Rn] 5f14 6d10 7s2 7p6")).toBe("[Rn] 5f¹⁴ 6d¹⁰ 7s² 7p⁶");
  });

  it("formats LS terms and leaves other couplings as given", () => {
    expect(formatTerm({ symbol: "5D4", raw: "5D<4>", coupling: "LS", multiplicity: 5, J: "4" })).toBe("⁵D₄");
    expect(formatTerm({ symbol: "2P°1/2", raw: "2P*<1/2>", coupling: "LS", multiplicity: 2, J: "1/2" })).toBe("²P°₁/₂");
    expect(formatTerm({ raw: "(1/2,1/2)0", coupling: "jj", J: "0" })).toBe("(1/2,1/2)0");
  });
});
