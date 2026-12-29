import { useState, type ReactNode } from "react";
import { Button } from "./components";
import { tr } from "./i18n";

/** Карточка операции в «Истории» (ADR-0135): одна разметка на компьютере и на телефоне. */

/** Столько строк видно сразу, остальные — по кнопке. */
const SHOWN = 5;

function Cut<T>({ rows, children }: { rows: T[]; children: (rows: T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  // Ради одной строки кнопка не нужна.
  const cut = !all && rows.length > SHOWN + 1;
  return (
    <div className="uk-hist">
      {children(cut ? rows.slice(0, SHOWN) : rows)}
      {cut && (
        <Button block onClick={() => setAll(true)}>
          {tr("kit.show_all_count", { count: rows.length })}
        </Button>
      )}
    </div>
  );
}

export interface ChangeLine {
  label: string;
  old: string | null;
  new: string | null;
}

/** «Что, Было, Стало»; `none` — почему строк нет. */
export function ChangeTable({ rows, none }: { rows: ChangeLine[]; none?: string | null }) {
  if (!rows.length) return <p className="uk-hist__none">{none}</p>;
  return (
    <Cut rows={rows}>
      {(shown) => (
        <table>
          <thead>
            <tr>
              <th>{tr("kit.change_what")}</th>
              <th>{tr("kit.change_was")}</th>
              <th>{tr("kit.change_now")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c, i) => (
              <tr key={`${c.label}${i}`}>
                <td>{c.label}</td>
                <td>{c.old ?? "—"}</td>
                <td>
                  <b>{c.new ?? "—"}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Cut>
  );
}

export interface ItemLine {
  name: string;
  qty: string;
  sum: string;
}

/** Товары операции; `more` — «и ещё 12», если запись хранит не все. */
export function ItemTable({ rows, more }: { rows: ItemLine[]; more?: string | null }) {
  const sums = rows.some((r) => r.sum);
  return (
    <Cut rows={rows}>
      {(shown) => (
        <>
          <table className="uk-hist__items">
            <thead>
              <tr>
                <th>{tr("kit.product")}</th>
                <th>{tr("kit.qty")}</th>
                {sums && <th>{tr("kit.sum")}</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={`${r.name}${i}`}>
                  <td>{r.name}</td>
                  <td>{r.qty}</td>
                  {sums && (
                    <td>
                      <b>{r.sum || "—"}</b>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {more && shown.length === rows.length && <p className="uk-hist__none">{more}</p>}
        </>
      )}
    </Cut>
  );
}

export interface RecordLink {
  key: string;
  title: string;
  sub: string;
  onOpen: () => void;
}

/** Что ещё делали с тем же документом или карточкой: нажатие открывает ту запись. */
export function RecordLinks({ rows }: { rows: RecordLink[] }) {
  return (
    <Cut rows={rows}>
      {(shown) => (
        <ul>
          {shown.map((r) => (
            <li key={r.key}>
              <button type="button" onClick={r.onOpen}>
                <b>{r.title}</b>
                <span>{r.sub}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Cut>
  );
}
