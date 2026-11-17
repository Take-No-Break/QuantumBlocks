import { describe, expect, it } from "vitest";
import { eyringRate, halfLife, lifetimeClass, uncertaintyFactor } from "./lifetime.js";

describe("Eyring lifetime (ADR 0010)", () => {
  it("k_B T / h at 298.15 K is about 6.21e12 s^-1", () => {
    expect(eyringRate(0)).toBeCloseTo(6.2124e12, -9);
  });

  it("each 5.708 kJ/mol (RT ln 10) at 298.15 K changes k by a factor of 10", () => {
    const rtLn10 = (8.31446261815324 * 298.15 * Math.log(10)) / 1000;
    expect(eyringRate(50) / eyringRate(50 + rtLn10)).toBeCloseTo(10, 10);
  });

  it("±10 kJ/mol is a factor of about 56 at 298.15 K (SPEC §4.6: about 50)", () => {
    expect(uncertaintyFactor()).toBeCloseTo(56.48, 2);
  });

  it("classes by decade and band", () => {
    // A 100 kJ/mol barrier at 298.15 K: t½ of a few hours.
    const t = halfLife(eyringRate(100));
    expect(t).toBeGreaterThan(3600);
    expect(lifetimeClass(t)).toEqual({ decade: 4, band: "hours-to-years" });
    expect(lifetimeClass(1e-3)).toEqual({ decade: -3, band: "milliseconds-to-seconds" });
    expect(lifetimeClass(9.99e-4).band).toBe("sub-millisecond");
    expect(lifetimeClass(1)).toEqual({ decade: 0, band: "seconds-to-hours" });
    expect(lifetimeClass(1000)).toEqual({ decade: 3, band: "seconds-to-hours" });
    expect(lifetimeClass(31557600).band).toBe("years-or-longer");
    expect(() => lifetimeClass(0)).toThrow(RangeError);
    expect(() => lifetimeClass(Infinity)).toThrow(RangeError);
  });
});
