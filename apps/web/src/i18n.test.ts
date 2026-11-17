import { describe, expect, it } from "vitest";
import i18n, { isLanguage, LANGUAGE_STORAGE_KEY, storedLanguage, storeLanguage } from "./i18n.js";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

const broken = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("blocked");
  },
};

describe("UI language", () => {
  it("defaults to Japanese and accepts only supported languages", () => {
    expect(storedLanguage(memory())).toBe("ja");
    expect(storedLanguage(memory({ [LANGUAGE_STORAGE_KEY]: "en" }))).toBe("en");
    expect(storedLanguage(memory({ [LANGUAGE_STORAGE_KEY]: "fr" }))).toBe("ja");
    expect(storedLanguage(undefined)).toBe("ja");
    expect(isLanguage("en")).toBe(true);
    expect(isLanguage("EN")).toBe(false);
  });

  it("remembers the choice, and survives blocked storage", () => {
    const store = memory();
    storeLanguage("en", store);
    expect(store.data.get(LANGUAGE_STORAGE_KEY)).toBe("en");
    expect(() => storeLanguage("en", broken)).not.toThrow();
    expect(storedLanguage(broken)).toBe("ja");
  });

  it("starts in Japanese and switches to English", async () => {
    expect(i18n.language).toBe("ja");
    expect(i18n.t("mode.builder")).toBe("組み立て");
    await i18n.changeLanguage("en");
    expect(i18n.t("mode.builder")).toBe("Builder");
    await i18n.changeLanguage("ja");
  });
});
