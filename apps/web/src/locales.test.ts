// Every literal i18n key used in the web app exists in both locales, and both locales have the same keys.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import en from "./locales/en.json";
import ja from "./locales/ja.json";

const src = dirname(fileURLToPath(import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
  });
}

function leafKeys(value: unknown, prefix = ""): string[] {
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => leafKeys(v, prefix ? `${prefix}.${k}` : k));
  }
  return [prefix];
}

/** i18next plural keys ("x_one", "x_other") answer a lookup of "x". */
const known = (keys: string[]) => new Set(keys.flatMap((k) => [k, k.replace(/_(one|other)$/, "")]));

describe("locales", () => {
  const jaKeys = leafKeys(ja);
  const enKeys = leafKeys(en);

  it("ja and en have the same keys", () => {
    expect([...jaKeys].sort()).toEqual([...enKeys].sort());
  });

  it("every literal t(\"…\") key in the code exists", () => {
    const used = new Set<string>();
    for (const file of files(src)) {
      for (const match of readFileSync(file, "utf8").matchAll(/\bt\(\s*"([^"]+)"/g)) used.add(match[1]!);
    }
    const jaKnown = known(jaKeys);
    expect([...used].filter((k) => !jaKnown.has(k)).sort()).toEqual([]);
    expect(used.size).toBeGreaterThan(50);
  });
});
