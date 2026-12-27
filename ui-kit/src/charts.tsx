import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ToolButton } from "./list";
import { usePhone } from "./phone";
import { tr } from "./i18n";

/**
 * Показатели и диаграммы «Главной» и «Аналитики» (макеты Main и Analytics; ADR-0071). Цифры и насыщенность (0–4)
 * приходят готовыми с сервера, здесь — только вид; у каждого столбика и клетки есть подпись словами.
 */

/** Карточка с заголовком; `flush` — содержимое (таблица) вплотную к краям. */
export function ChartCard({ title, aside, flush, children }: { title: string; aside?: ReactNode; flush?: boolean; children: ReactNode }) {
  return (
    <section className={flush ? "uk-cht uk-cht--flush" : "uk-cht"} aria-label={title}>
      <header className="uk-cht__head">
        <h2 className="uk-cht__title">{title}</h2>
        {aside && <span className="uk-cht__aside">{aside}</span>}
      </header>
      {children}
    </section>
  );
}

/** «Аналитика ›» в углу карточки. */
export function CardLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="uk-cht__link" href={href}>
      {children} ›
    </a>
  );
}

/** Ряд карточек: `wide` — две, первая вдвое шире; `equal` — поровну. На узком окне — друг под другом. */
export function CardRow({ kind, children }: { kind: "wide" | "equal"; children: ReactNode }) {
  return <div className={`uk-cht-row uk-cht-row--${kind}`}>{children}</div>;
}

/** Пояснение под диаграммой или таблицей. */
export function ChartNote({ children }: { children: ReactNode }) {
  return <p className="uk-cht__note">{children}</p>;
}

/** Строка отчёта: пояснение слева, «Фильтры» и «Поделиться» справа (макет Analytics — без поиска). */
export function ReportBar({ lead, filterCount, filtersOpen, onToggleFilters, onShare, children }: { lead: ReactNode; filterCount?: number; filtersOpen?: boolean; onToggleFilters?: () => void; onShare?: () => void; children?: ReactNode }) {
  const phone = usePhone();
  if (phone)
    return (
      <>
        {phone.slot &&
          createPortal(
            <>
              {onToggleFilters && <phone.Tool icon="filter" label={tr("kit.filters")} badge={filterCount} onClick={onToggleFilters} />}
              {onShare && <phone.Tool icon="share" label={tr("kit.share_all")} onClick={onShare} />}
            </>,
            phone.slot,
          )}
        {children}
      </>
    );
  return (
    <div className="uk-rbar">
      <p className="uk-lead">{lead}</p>
      <span className="uk-rbar__tools">
        {children}
        {onToggleFilters && <ToolButton icon="filter" label={tr("kit.filters")} badge={filterCount} active={filtersOpen} expanded={filtersOpen} onClick={onToggleFilters} />}
        {onShare && <ToolButton icon="share" label={tr("kit.share_all")} popup="dialog" onClick={onShare} />}
      </span>
    </div>
  );
}

export interface Bar {
  key: string;
  /** Под столбиком; пусто — не подписывается. */
  label: string;
  value: number;
  /** Прошлый период. */
  before?: number | null;
  /** Идёт сейчас — выделяется. */
  strong?: boolean;
  /** Словами: «16:00 — 56 000, было 48 000». */
  text: string;
}

/** Высота в процентах; меньше нуля (возвратов больше, чем продаж) — пустой столбик с подписью. */
const height = (v: number, max: number) => `${max > 0 ? Math.max(0, Math.round((v * 1000) / max) / 10) : 0}%`;

/** Столбики по часам, дням или месяцам; прошлый период — серым рядом. */
export function BarChart({ label, bars, soft }: { label: string; bars: Bar[]; /** Обычные — светлые, выделен текущий (макет Main). */ soft?: boolean }) {
  const max = Math.max(0, ...bars.flatMap((b) => [b.value, b.before ?? 0]));
  return (
    <ul className={soft ? "uk-bars uk-bars--soft" : "uk-bars"} aria-label={label}>
      {bars.map((b) => (
        <li key={b.key} className="uk-bars__item" data-tip={b.text} aria-label={b.text}>
          <span className="uk-bars__plot" aria-hidden="true">
            {b.before !== undefined && b.before !== null && <i className="uk-bars__bar uk-bars__bar--before" style={{ height: height(b.before, max) }} />}
            <i className={b.strong ? "uk-bars__bar uk-bars__bar--strong" : "uk-bars__bar"} style={{ height: height(b.value, max) }} />
          </span>
          <span className="uk-bars__label" aria-hidden="true">
            {b.label}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** «■ Ноябрь ■ Октябрь». */
export function ChartLegend({ now, before }: { now: string; before: string }) {
  return (
    <span className="uk-legend">
      <span className="uk-legend__now">{now}</span>
      <span className="uk-legend__before">{before}</span>
    </span>
  );
}

export interface ShareItem {
  key: string;
  label: string;
  value: string;
  /** Длина полосы, 0–100. */
  percent: number;
  /** Другой ряд той же карточки: каналы, товар старше 60 дней. */
  alt?: boolean;
}

/** Полосы: «По категориям», «Оплата и каналы», срок хранения. */
export function ShareBars({ label, items }: { label: string; items: ShareItem[] }) {
  return (
    <ul className="uk-shares" aria-label={label}>
      {items.map((s) => (
        <li key={s.key} className="uk-shares__item">
          <span className="uk-shares__text">
            <span>{s.label}</span>
            <b>{s.value}</b>
          </span>
          <span className="uk-shares__track" aria-hidden="true">
            <i className={s.alt ? "uk-shares__fill uk-shares__fill--alt" : "uk-shares__fill"} style={{ width: `${Math.min(100, Math.max(0, s.percent))}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export interface HeatCell {
  level: number;
  /** Число в клетке; без него — только цвет. */
  value?: string;
  text: string;
}

/** Ширина столбца, в которой подпись часа не касается соседней. */
const LABEL_W = 22;

/** Тепловая карта: дни × часы, виды товара × размеры. */
export function HeatMap({ caption, head, rows, wide }: { caption: string; head: string[]; rows: { key: string; label: string; cells: HeatCell[] }[]; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  // Подписей столько, сколько помещается: в узком окне — каждая вторая или третья (замечание 638).
  const [step, setStep] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el || wide || typeof ResizeObserver === "undefined") return;
    const fit = () => setStep(Math.max(1, Math.ceil((head.length * LABEL_W) / Math.max(1, el.clientWidth - 32))));
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [head.length, wide]);
  return (
    <div ref={box} className="uk-heat__scroll">
      <table className={wide ? "uk-heat uk-heat--wide" : "uk-heat"} aria-label={caption}>
        <thead>
          <tr>
            <td />
            {head.map((h, i) => (
              <th key={h} scope="col" aria-label={h}>
                {i % step === 0 ? h : ""}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.label}</th>
              {r.cells.map((c, i) => (
                <td key={head[i]}>
                  <span className="uk-heat__cell" data-level={c.level} data-tip={c.text} aria-label={c.text}>
                    {c.value ?? ""}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Плитки размеров «38 · продано 52 · осталось 12» (макет Analytics › Размеры). */
export function SizeTiles({ label, items }: { label: string; items: { key: string; title: string; lines: string[]; level: number }[] }) {
  return (
    <ul className="uk-stiles" aria-label={label}>
      {items.map((s) => (
        <li key={s.key} className="uk-stiles__item" data-level={s.level}>
          <b>{s.title}</b>
          {s.lines.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </li>
      ))}
    </ul>
  );
}

/** Строки «подпись — значение» (Сейчас в магазине). */
export function FactRows({ items }: { items: { key: string; label: string; value: ReactNode }[] }) {
  return (
    <dl className="uk-facts">
      {items.map((f) => (
        <div key={f.key}>
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface FeedItem {
  key: string;
  time?: string;
  title: string;
  sub?: string;
  value?: string;
  negative?: boolean;
  href?: string | null;
}

/** Лента: «На смене» и «Последние события»; строка с адресом открывает свой документ. */
export function FeedList({ label, items }: { label: string; items: FeedItem[] }) {
  return (
    <ul className={items.some((f) => (f.time?.length ?? 0) > 5) ? "uk-feed uk-feed--days" : "uk-feed"} aria-label={label}>
      {items.map((f) => {
        const body = (
          <>
            {f.time && <time className="uk-feed__time">{f.time}</time>}
            <span className="uk-feed__text">
              <b>{f.title}</b>
              {f.sub && <small>{f.sub}</small>}
            </span>
            {f.value && <b className={f.negative ? "uk-feed__value uk-feed__value--minus" : "uk-feed__value"}>{f.value}</b>}
          </>
        );
        return (
          <li key={f.key}>
            {f.href ? (
              <a className="uk-feed__row" href={f.href}>
                {body}
              </a>
            ) : (
              <span className="uk-feed__row">{body}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
