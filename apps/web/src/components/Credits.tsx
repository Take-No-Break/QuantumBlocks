// Credits screen (SPEC §12, ADR 0009): every table of docs/THIRD_PARTY.md, generated from the
// register itself at build time, so the screen cannot drift from it. Content stays in English.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import registerMarkdown from "../../../../docs/THIRD_PARTY.md?raw";
import { parseRegister, type RegisterTable } from "../credits/register.js";

function tableKey(table: RegisterTable, index: number) {
  return `${index}:${table.section.join("/")}`;
}

export default function Credits() {
  const { t } = useTranslation();
  const register = useMemo(() => parseRegister(registerMarkdown), []);
  const entries = register.tables.reduce((n, table) => n + table.rows.length, 0);

  return (
    <div className="credits">
      <p className="note">{t("credits.intro", { tables: register.tables.length, entries })}</p>
      <div lang="en">
        {register.intro.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {register.tables.map((table, index) => {
          const previous = register.tables[index - 1];
          const heading = table.section.join(" › ");
          const newHeading = heading && heading !== previous?.section.join(" › ");
          return (
            <section key={tableKey(table, index)}>
              {newHeading && <h3>{heading}</h3>}
              {table.caption && <p className="note">{table.caption}</p>}
              <div className="credits-table">
                <table>
                  <thead>
                    <tr>
                      {table.columns.map((column) => (
                        <th key={column} scope="col">
                          {column}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) => (
                          <td key={c}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
