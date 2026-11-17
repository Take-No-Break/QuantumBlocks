import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import ja from "./locales/ja.json";

/** UI languages (SPEC §4.9). Japanese is the default; English was added in Phase 6a (ADR 0009). */
export const LANGUAGES = ["ja", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export const LANGUAGE_STORAGE_KEY = "quantumblocks.language";

export function isLanguage(value: unknown): value is Language {
  return typeof value === "string" && (LANGUAGES as readonly string[]).includes(value);
}

/** The stored choice, or Japanese. Storage can be missing or blocked; the app works without it. */
export function storedLanguage(storage: Pick<Storage, "getItem"> | undefined = safeStorage()): Language {
  try {
    const value = storage?.getItem(LANGUAGE_STORAGE_KEY);
    return isLanguage(value) ? value : "ja";
  } catch {
    return "ja";
  }
}

export function storeLanguage(language: Language, storage: Pick<Storage, "setItem"> | undefined = safeStorage()): void {
  try {
    storage?.setItem(LANGUAGE_STORAGE_KEY, language);
  } catch {
    // Not remembered; the current page still switches.
  }
}

function safeStorage(): Storage | undefined {
  try {
    // Only a browser window's storage; Node's experimental global localStorage is not used.
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** Switches the UI language, remembers it, and keeps `<html lang>` in step. */
export async function setLanguage(language: Language): Promise<void> {
  storeLanguage(language);
  await i18n.changeLanguage(language);
}

i18n.on("languageChanged", (language) => {
  if (typeof document !== "undefined") document.documentElement.lang = language;
});

void i18n.use(initReactI18next).init({
  resources: { ja: { translation: ja }, en: { translation: en } },
  lng: storedLanguage(),
  fallbackLng: "ja",
  supportedLngs: [...LANGUAGES],
  interpolation: { escapeValue: false },
});

export default i18n;
