// Toolbar controls shared by both modes: the UI language switch (SPEC §4.9) and the Credits
// screen (SPEC §12). ADR 0009.
import { lazy, Suspense, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LANGUAGES, setLanguage, type Language } from "../i18n.js";

// The register text is about 30 kB; load it only when the Credits screen opens.
const Credits = lazy(() => import("./Credits.js"));

/** Language names are written in their own language and are never translated. */
const LANGUAGE_NAMES: Record<Language, string> = { ja: "日本語", en: "English" };

export function AppMenu() {
  const { t, i18n } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [creditsOpen, setCreditsOpen] = useState(false);

  return (
    <div className="app-menu">
      <div role="group" aria-label={t("language.label")} className="language-switch">
        {LANGUAGES.map((language) => (
          <button
            key={language}
            type="button"
            lang={language}
            aria-pressed={i18n.resolvedLanguage === language}
            onClick={() => void setLanguage(language)}
          >
            {LANGUAGE_NAMES[language]}
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          setCreditsOpen(true);
          dialog.current?.showModal();
        }}
      >
        {t("credits.open")}
      </button>
      <dialog ref={dialog} className="export-dialog credits-dialog" aria-labelledby={titleId} onClose={() => setCreditsOpen(false)}>
        <form method="dialog" className="credits-header">
          <h2 id={titleId}>{t("credits.title")}</h2>
          <button type="submit">{t("credits.close")}</button>
        </form>
        {creditsOpen && (
          <Suspense fallback={<p className="note">{t("credits.loading")}</p>}>
            <Credits />
          </Suspense>
        )}
      </dialog>
    </div>
  );
}
