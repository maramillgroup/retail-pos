import type { ReactNode } from "react";
import { Button } from "./components";
import { Icon } from "./icons";
import { tr } from "./i18n";

// «На смене» (ADR-0128): значок-человечек с числом и список — в верхней полосе, в кассе и на телефоне одинаковые.

/** Значок «На смене»; `till` — на полосе кассы. */
export function DutyIcon({ count, open, till, onClick }: { count: number; open: boolean; till?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={till ? "uk-rmk__icon uk-duty__ic" : "uk-topbar__ic uk-duty__ic"} aria-haspopup="dialog" aria-expanded={open} aria-label={tr("kit.on_duty_named", { count })} data-tip={tr("kit.on_duty")} onClick={onClick}>
      <Icon name="user" size={till ? 22 : 20} strokeWidth={2} />
      {count > 0 && <span className="uk-duty__count">{count > 99 ? "99+" : count}</span>}
    </button>
  );
}

export interface DutyRow {
  id: string;
  name: string;
  /** «с 10:02» или предупреждение о вчерашней отметке. */
  note: string;
}

/** Кто на смене: рядом с именем — «Закончить», внизу — «Добавить» (нет `onAdd` — добавлять некого). */
export function DutyList({ title, people, busy, error, onEnd, onAdd }: { title?: ReactNode; people: DutyRow[]; busy?: boolean; error?: string | null; onEnd: (id: string) => void; onAdd?: () => void }) {
  return (
    <div className="uk-duty">
      {title && <h2 className="uk-duty__title">{title}</h2>}
      {people.length === 0 && <p className="uk-duty__none">{tr("kit.on_duty_none")}</p>}
      {people.length > 0 && (
        <ul className="uk-duty__list">
          {people.map((p) => (
            <li key={p.id}>
              <span className="uk-duty__ava" aria-hidden="true">
                {(p.name.trim()[0] ?? "").toUpperCase()}
              </span>
              <span className="uk-duty__who">
                <b>{p.name}</b>
                <small>{p.note}</small>
              </span>
              <Button variant="secondary" disabled={busy} aria-label={tr("kit.duty_end_named", { name: p.name })} onClick={() => onEnd(p.id)}>
                {tr("kit.duty_end")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="uk-duty__error" role="alert">
          {error}
        </p>
      )}
      {onAdd && (
        <Button disabled={busy} onClick={onAdd}>
          <Icon name="plus" size={18} strokeWidth={2.2} />
          {tr("kit.duty_add")}
        </Button>
      )}
    </div>
  );
}
