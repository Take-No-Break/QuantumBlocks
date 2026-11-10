import { polygonVertices, type AtomAccount } from "@quantumblocks/core";
import { useTranslation } from "react-i18next";

type Place = "shared-own" | "shared-partner" | "lone" | "unpaired" | "empty";

/**
 * Slot glyph of one atom in a molecule (SPEC §4.3 mode 2, §4.4): one corner per place in the valence
 * shell target (2, 8 or 18; more if the shell is expanded). Corners are filled clockwise from the top:
 * bond electrons (own and partner's), lone pairs, unpaired electrons, then empty slots.
 */
export function placesOf(a: AtomAccount): Place[] {
  const ownShared = Math.min(a.contributed, a.shared);
  const places: Place[] = [
    ...Array<Place>(ownShared).fill("shared-own"),
    ...Array<Place>(Math.max(0, a.shared - ownShared)).fill("shared-partner"),
    ...Array<Place>(2 * a.lonePairs).fill("lone"),
    ...Array<Place>(a.unpaired).fill("unpaired"),
  ];
  const size = Math.max(a.target ?? places.length + a.emptySlots, places.length);
  while (places.length < size) places.push("empty");
  return places;
}

function AtomGlyph({ account, label }: { account: AtomAccount; label: string }) {
  const { t } = useTranslation();
  const places = placesOf(account);
  const R = 34;
  const corners = places.length > 0 ? polygonVertices(places.length, R) : [];
  const marker = places.length > 18 ? 2.5 : 3.5;
  const summary = t("builder.glyphSummary", {
    atom: label,
    shared: account.shared,
    lone: 2 * account.lonePairs,
    unpaired: account.unpaired,
    empty: places.filter((p) => p === "empty").length,
  });
  return (
    <figure className="atom-glyph">
      <svg viewBox="-46 -46 92 92" role="img" aria-label={summary}>
        {corners.length >= 3 && <polygon points={corners.map((c) => `${c.x},${c.y}`).join(" ")} className="glyph-polygon" />}
        {corners.map((c, i) => (
          <circle key={i} cx={c.x} cy={c.y} r={places[i] === "unpaired" ? marker + 1.2 : marker} className={`place place-${places[i]}`} />
        ))}
        <text className="glyph-symbol small" textAnchor="middle" dominantBaseline="central">
          {label}
        </text>
      </svg>
      <figcaption>{summary}</figcaption>
    </figure>
  );
}

export function AtomGlyphs({ atoms, atomLabel }: { atoms: readonly AtomAccount[]; atomLabel: (id: string) => string }) {
  const { t } = useTranslation();
  return (
    <section className="atom-glyphs" aria-label={t("builder.glyphs")}>
      <div className="glyph-grid">
        {atoms.map((a) => (
          <AtomGlyph key={a.id} account={a} label={atomLabel(a.id)} />
        ))}
      </div>
      <ul className="glyph-legend inline">
        <li>
          <span className="legend-dot place-shared-own" aria-hidden="true" /> {t("builder.placeOwn")}
        </li>
        <li>
          <span className="legend-dot place-shared-partner" aria-hidden="true" /> {t("builder.placePartner")}
        </li>
        <li>
          <span className="legend-dot place-lone" aria-hidden="true" /> {t("builder.placeLone")}
        </li>
        <li>
          <span className="legend-dot place-unpaired" aria-hidden="true" /> {t("builder.placeUnpaired")}
        </li>
        <li>
          <span className="legend-dot place-empty" aria-hidden="true" /> {t("builder.placeEmpty")}
        </li>
      </ul>
    </section>
  );
}
