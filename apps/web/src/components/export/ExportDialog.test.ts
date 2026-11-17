import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "../../i18n.js";
import { ExportDialog } from "./ExportDialog.js";

/** The dialog for a molecule without a compute job: cube and Molden are disabled, with a suffix. */
function markup(language: string): string {
  void i18n.changeLanguage(language);
  return renderToStaticMarkup(
    createElement(ExportDialog, { kind: "molecule", bundleId: "H2O", onExport: () => Promise.reject(new Error("not used")) }),
  );
}

afterEach(() => void i18n.changeLanguage("ja"));

describe("suffix of formats that need a finished calculation", () => {
  it("follows the Japanese label directly: the full-width bracket already carries the gap", () => {
    const html = markup("ja");
    expect(html).toContain(`${i18n.t("export.format.molecule.molden")}<span class="muted">（`);
    expect(html).not.toMatch(/\s（計算が終わっているときだけ）/);
  });

  it("is separated from the English label by exactly one space", () => {
    const html = markup("en");
    expect(html).toContain(`${i18n.t("export.format.molecule.cube")}<span class="muted"> (only`);
    expect(html).not.toContain("  (only");
  });
});
