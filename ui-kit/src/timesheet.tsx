import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { tr } from "./i18n";

export interface TimesheetCell {
  /** Что в клетке: часы «9,5», «Б», «О»; пусто — в этот день не работал. */
  text: string;
  /** `check` — часы нужно проверить. */
  tone?: "work" | "mark" | "check";
  /** Время исправлено вручную. */
  fixed?: boolean;
  /** Для чтения с экрана: «Айгерим, 03.12.2026: 9,5 ч». */
  label: string;
}

/** Ширина столбца итогов, px — как у `.uk-ts__sum`. */
const SUM_W = 52;
/** Место стрелки «›» перед итогами, px — `.uk-ts-more`: сегодняшнее число — левее неё (замечание 816). */
const ARROW_W = 40;

/**
 * Табель месяца (макет Timesheet): сотрудники × дни, выходные — цветом, справа итоги. Клетка — кнопка, она открывает
 * день; день, который ещё не наступил, не нажимается. Месяц не помещается — справа тень: табель прокручивается
 * (замечание 498).
 */
export function TimesheetGrid({
  caption,
  nameTitle,
  days,
  today,
  totals,
  rows,
  onCell,
}: {
  caption: string;
  nameTitle: string;
  days: { key: string; title: string; weekend: boolean; future: boolean }[];
  /** Сегодня: не помещается весь месяц — таблица открывается на этом дне (замечание 639). */
  today?: string;
  /** Заголовки итогов: «Смен», «Часов». */
  totals: string[];
  rows: { key: string; name: string; cells: TimesheetCell[]; totals: string[] }[];
  onCell: (row: string, day: string) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const [less, setLess] = useState(false);
  const look = useCallback(() => {
    const w = wrap.current;
    if (!w) return;
    setMore(w.scrollLeft + w.clientWidth < w.scrollWidth - 2);
    setLess(w.scrollLeft > 2);
  }, []);
  useEffect(() => {
    look();
    const w = wrap.current;
    if (!w || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(look);
    seen.observe(w);
    return () => seen.disconnect();
  }, [look, days, rows]);
  const month = days[0]?.key;
  useEffect(() => {
    const w = wrap.current;
    const at = days.findIndex((d) => d.key === today);
    const day = w?.querySelectorAll<HTMLElement>("thead .uk-ts__day")[at];
    if (!w || !day) return;
    // Справа от дня — стрелка и закреплённые итоги.
    w.scrollLeft = Math.max(0, day.offsetLeft + day.offsetWidth - (w.clientWidth - totals.length * SUM_W - ARROW_W));
    // Один раз на месяц: дальше таблицу листает сотрудник.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, today]);
  const turn = (dir: 1 | -1) => wrap.current?.scrollBy({ left: dir * Math.max(120, (wrap.current?.clientWidth ?? 0) * 0.5), behavior: "smooth" });
  /** Итоги закреплены справа друг за другом (замечание 607). */
  const fromEnd = (i: number) => ({ right: (totals.length - 1 - i) * SUM_W });
  return (
    <div className="uk-table-shell" data-more-right={more ? "true" : undefined}>
      <div ref={wrap} className="uk-table-wrap" onScroll={look}>
        <table className="uk-table uk-ts" aria-label={caption}>
          <thead>
            <tr>
              <th scope="col">{nameTitle}</th>
              {days.map((d) => (
                <th key={d.key} scope="col" className="uk-ts__day" data-weekend={d.weekend || undefined}>
                  {d.title}
                </th>
              ))}
              {totals.map((t, i) => (
                <th key={t} scope="col" className="uk-ts__sum" style={fromEnd(i)}>
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.name}</th>
                {days.map((d, i) => {
                  const c = r.cells[i];
                  return (
                    <td key={d.key} className="uk-ts__day">
                      {c && (
                        <button type="button" className="uk-ts__cell" data-tone={c.tone} data-fixed={c.fixed || undefined} aria-label={c.label} disabled={d.future} onClick={() => onCell(r.key, d.key)}>
                          {c.text}
                        </button>
                      )}
                    </td>
                  );
                })}
                {r.totals.map((t, i) => (
                  <td key={totals[i]} className="uk-ts__sum" style={fromEnd(i)}>
                    {i === 0 ? <b>{t}</b> : t}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {less && (
        <button type="button" className="uk-table-more uk-ts-less" aria-label={tr("kit.scroll_left")} tabIndex={-1} onClick={() => turn(-1)}>
          ‹
        </button>
      )}
      {more && (
        <button type="button" className="uk-table-more uk-ts-more" aria-label={tr("kit.scroll_right")} tabIndex={-1} onClick={() => turn(1)}>
          ›
        </button>
      )}
    </div>
  );
}

/** Начисления слева и «Расчёт за ноябрь» справа (макет Timesheet); на узком окне — друг под другом. */
export function PayLayout({ main, aside }: { main: ReactNode; aside: ReactNode }) {
  return (
    <div className="uk-payl">
      <div className="uk-payl__main">{main}</div>
      {aside}
    </div>
  );
}

/** «Расчёт за ноябрь»: из чего сложилась сумма, «К выплате» и действия. */
export function PaySlip({
  title,
  name,
  lines,
  total,
  empty,
  actions,
}: {
  title: string;
  name: string;
  lines: { key: string; label: string; sum: string; action?: ReactNode }[];
  total: { label: string; sum: string };
  /** Вместо строк, когда начислений нет. */
  empty: string;
  actions?: ReactNode;
}) {
  return (
    <aside className="uk-slip" aria-label={title}>
      <div>
        <div className="uk-slip__title">{title}</div>
        <div className="uk-slip__name">{name}</div>
      </div>
      {lines.length === 0 ? (
        <p className="uk-slip__title">{empty}</p>
      ) : (
        <ul className="uk-slip__lines">
          {lines.map((l) => (
            <li key={l.key}>
              <span className="uk-slip__label">{l.label}</span>
              <span className="uk-slip__sum">{l.sum}</span>
              {l.action}
            </li>
          ))}
        </ul>
      )}
      <div className="uk-slip__total">
        <span>{total.label}</span>
        <b>{total.sum}</b>
      </div>
      {actions}
    </aside>
  );
}
