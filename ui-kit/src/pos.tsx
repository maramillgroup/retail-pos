import type { ReactNode } from "react";
import { Code128 } from "./barcode";

/**
 * РМК (макет RMK; ADR-0038): красная полоса сверху — знак кассы (возврат — оранжевая), слева — поиск и корзина,
 * справа — продавец, итог, способ оплаты и «Оплатить», снизу — плитки «Возврат», «Отложенные», «История»,
 * «Внесение / изъятие». Кнопки — из набора ui-kit (ADR-0036 п. 1): «Оплатить» — главная 48 px, плитки — вторичные 48 px.
 */
export function PosScreen({
  mode,
  bar,
  main,
  side,
  tiles,
  embedded,
}: {
  /** На витрине — в рамке, а не во всё окно. */
  embedded?: boolean;
  mode: "sale" | "return";
  bar: ReactNode;
  main: ReactNode;
  side: ReactNode;
  tiles: ReactNode;
}) {
  return (
    <div className="uk-rmk" data-mode={mode} data-embedded={embedded ? "true" : undefined}>
      <header className="uk-rmk__bar">{bar}</header>
      <div className="uk-rmk__body">
        <section className="uk-rmk__main" aria-label="Чек">
          {main}
        </section>
        <aside className="uk-rmk__side" aria-label="Оплата">
          {side}
        </aside>
      </div>
      <nav className="uk-rmk__tiles" aria-label="Действия кассы">
        {tiles}
      </nav>
    </div>
  );
}

/** Блок правой колонки РМК: продавец, итоги. */
export function PosCard({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="uk-rmk__card" role={label ? "group" : undefined} aria-label={label}>
      {children}
    </div>
  );
}

/** Итог чека крупно (макет RMK). */
export function PosTotal({ label, value }: { label: string; value: string }) {
  return (
    <div className="uk-rmk__total" role="status" aria-label={`${label}: ${value}`}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

/** Строка «подпись — значение» в итогах и отчёте смены. */
export function PosRow({ label, value, strong }: { label: ReactNode; value: ReactNode; strong?: boolean }) {
  return (
    <div className="uk-rmk__row" data-strong={strong ? "true" : undefined}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

export interface ReceiptLine {
  name: string;
  qty: number;
  price: string;
  discount?: string;
  amount: string;
}

/**
 * Товарный чек 80 мм (ADR-0038 п. 7): печать через систему на любой чековый принтер 80 мм, проверка — «Сохранить PDF».
 * Чёрным, без серого — термопринтер серое не пропечатывает (замечание 259 к b1.8).
 */
export function CheckReceipt({
  store,
  title,
  meta,
  lines,
  totals,
  footer,
  barcode,
}: {
  /** Штрихкод номера чека — скан в кассе открывает возврат по чеку (ADR-0040 п. 2). */
  barcode?: string;
  store: string;
  title: string;
  meta: string[];
  lines: ReceiptLine[];
  totals: [string, string][];
  footer?: string;
}) {
  return (
    <div className="uk-rcpt">
      <div className="uk-rcpt__store">{store}</div>
      <div className="uk-rcpt__title">{title}</div>
      {meta.map((m) => (
        <div key={m} className="uk-rcpt__meta">
          {m}
        </div>
      ))}
      <div className="uk-rcpt__rule" />
      {lines.map((l, i) => (
        <div key={i} className="uk-rcpt__line">
          <div className="uk-rcpt__name">{l.name}</div>
          <div className="uk-rcpt__calc">
            <span>
              {l.qty} × {l.price}
              {l.discount ? ` − ${l.discount}` : ""}
            </span>
            <b>{l.amount}</b>
          </div>
        </div>
      ))}
      <div className="uk-rcpt__rule" />
      {totals.map(([k, v], i) => (
        <div key={k} className="uk-rcpt__sum" data-strong={i === 0 ? "true" : undefined}>
          <span>{k}</span>
          <b>{v}</b>
        </div>
      ))}
      {footer && <div className="uk-rcpt__foot">{footer}</div>}
      {barcode && (
        <div className="uk-rcpt__code">
          <Code128 value={barcode} width={200} height={40} />
        </div>
      )}
    </div>
  );
}
