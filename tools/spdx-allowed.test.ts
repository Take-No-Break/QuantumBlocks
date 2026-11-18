// The license gate must evaluate SPDX expressions as a tree (GPT review of Phases 0-2).
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM helper without type declarations
import { licenseAllowed } from "./spdx-allowed.mjs";

const ALLOWED = new Set(["MIT", "Apache-2.0", "BSD-3-Clause", "ISC"]);
const ok = (e: string) => licenseAllowed(e, ALLOWED) as boolean;

describe("SPDX license gate", () => {
  it("accepts allowed single ids and alternatives with one allowed branch", () => {
    expect(ok("MIT")).toBe(true);
    expect(ok("MIT*")).toBe(true);
    expect(ok("(MIT OR GPL-3.0-only)")).toBe(true);
    expect(ok("GPL-3.0-only OR Apache-2.0")).toBe(true);
    expect(ok("Apache-2.0 WITH LLVM-exception")).toBe(true);
    expect(ok("MIT and ISC")).toBe(true);
  });

  it("rejects a mandatory prohibited clause, also next to an alternative", () => {
    expect(ok("(MIT OR Apache-2.0) AND GPL-3.0-only")).toBe(false);
    expect(ok("GPL-3.0-only AND (MIT OR Apache-2.0)")).toBe(false);
    expect(ok("MIT AND GPL-2.0")).toBe(false);
    expect(ok("GPL-3.0-only")).toBe(false);
  });

  it("follows precedence: AND binds tighter than OR", () => {
    expect(ok("GPL-3.0-only AND MIT OR ISC")).toBe(true); // (GPL AND MIT) OR ISC
    expect(ok("ISC OR MIT AND GPL-3.0-only")).toBe(true); // ISC OR (MIT AND GPL)
    expect(ok("(ISC OR MIT) AND GPL-3.0-only")).toBe(false);
  });

  it("rejects empty and malformed expressions", () => {
    for (const bad of ["", "(", "MIT AND", "OR MIT", "(MIT", "MIT)", "MIT WITH", "MIT WITH AND", "MIT WITH (", "UNKNOWN"]) expect(ok(bad), bad).toBe(false);
  });
});
