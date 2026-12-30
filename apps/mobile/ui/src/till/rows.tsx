import type { ReactNode } from "react";
import { Icon, formatDate, formatMoney, localDay } from "@retail/ui-kit";
import type { CheckLineView, CheckSummary } from "@desktop/api/client";
import { checkNo, promoText } from "@desktop/modules/pos/CheckTape";
import { hhmm } from "@desktop/modules/pos/time";
import { dayTitle } from "../history/history";
import { tr } from "../i18n";
import { Swipe, type SwipeAction } from "../ui/Row";

interface GoodsInfo {
  name: string;
  size?: string | null;
  article?: string;
  factory?: string | null;
}

/** Товар в кассе — везде одна строка: название и сумма, размер и артикулы, цена, остаток и скидка. */
export function GoodsBody({ goods, sum, facts = [], aside, photo, open, onOpen }: { goods: GoodsInfo; sum: ReactNode; facts?: ReactNode[]; aside?: ReactNode; photo: boolean; /** Под строкой раскрыта скидка. */ open?: boolean; onOpen?: () => void }) {
  const shown = facts.filter(Boolean);
  return (
    <>
      {photo && (
        <span className="m-photo">
          <Icon name="stock" size={22} />
        </span>
      )}
      <div className="m-goods">
        <div className="m-goods__a">
          {onOpen ? (
            <button type="button" className="m-goods__name" aria-expanded={open} onClick={onOpen}>
              {goods.name}
              <Icon name="chevronDown" size={16} />
            </button>
          ) : (
            <b>{goods.name}</b>
          )}
          <strong>{sum}</strong>
        </div>
        <div className="m-goods__b">
          <div>
            <p>
              {goods.size && <b>{`${tr("kit.size")} ${goods.size}`}</b>}
              {goods.article && <span>{tr("common.article_short", { article: goods.article })}</span>}
              {goods.factory && <span>{tr("common.factory_short", { article: goods.factory })}</span>}
            </p>
            {shown.length > 0 && (
              <p>
                {shown.map((f, i) => (
                  <span key={i}>{f}</span>
                ))}
              </p>
            )}
          </div>
          {aside}
        </div>
      </div>
    </>
  );
}

export function Stepper({ label, value, text, less, more, min = 0, max, first }: { label: string; value: number; text?: string; less: () => void; more: () => void; min?: number; max?: number; /** Последняя штука: «−» убирает строку. */ first?: boolean }) {
  return (
    <span className="m-qty" role="group" aria-label={label}>
      <button type="button" aria-label={tr(first ? "common.delete" : "m.till_less")} disabled={value <= min} onClick={less}>
        <Icon name={first ? "trash" : "minus"} size={18} />
      </button>
      <output>{text ?? value}</output>
      <button type="button" aria-label={tr("m.till_more")} disabled={max !== undefined && value >= max} onClick={more}>
        <Icon name="plus" size={18} />
      </button>
    </span>
  );
}

const info = (l: CheckLineView): GoodsInfo => ({ name: l.name, size: l.size_label, article: l.article, factory: l.factory_article });
const priced = (l: CheckLineView) => (l.qty > 1 || l.discount > 0) && `${l.qty} × ${formatMoney(l.price)}`;
const cut = (l: CheckLineView) => l.discount > 0 && <em>{[promoText(l) || tr("kit.discount"), `−${formatMoney(l.discount)}`].join(" ")}</em>;

/** Товар проведённого или отложенного чека. */
export function CheckGoods({ line, photo }: { line: CheckLineView; photo: boolean }) {
  return (
    <div className="m-item">
      <GoodsBody goods={info(line)} photo={photo} sum={formatMoney(line.amount)} facts={[priced(line), cut(line), line.returned_qty > 0 && `${tr("pos.returned_word")} ${line.returned_qty}`]} />
    </div>
  );
}

/** Товар в возврате: сдвиг вправо — вернуть всё, влево — не возвращать. */
export function BackGoods({ line, qty, max, photo, onChange }: { line: CheckLineView; qty: number; max: number; photo: boolean; onChange: (n: number) => void }) {
  return (
    <Swipe
      className="m-item"
      label={line.name}
      left={qty < max ? [{ key: "back", label: tr("m.bar_return"), icon: "undo", tone: "main", run: () => onChange(max) }] : []}
      right={qty > 0 ? [{ key: "keep", label: tr("m.till_keep"), icon: "close", tone: "bad", run: () => onChange(0) }] : []}
    >
      <GoodsBody
        goods={info(line)}
        photo={photo}
        sum={formatMoney(line.amount)}
        facts={[priced(line), cut(line), line.returned_qty > 0 && `${tr("pos.returned_word")} ${line.returned_qty}`]}
        aside={<Stepper label={tr("pos.return_line", { l: line.name })} value={qty} text={tr("m.till_of", { n: qty, total: max })} max={max} less={() => onChange(qty - 1)} more={() => onChange(qty + 1)} />}
      />
    </Swipe>
  );
}

/** «Ботильоны замша · 37 и ещё 2». */
export const goodsText = (c: CheckSummary) => (c.items > 1 ? tr("m.till_and_more", { goods: c.first, n: c.items - 1 }) : c.first);
const PAY: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") };

/** Строка чека: номер, товар, время, кассир и оплата. */
export function CheckLine({ check: c, title, left, right, onOpen, tag }: { check: CheckSummary; title?: string; left: SwipeAction[]; right: SwipeAction[]; onOpen: () => void; tag?: string }) {
  const ret = c.kind === "return";
  const name = title ?? `${ret ? tr("common.return") : tr("kit.check")} № ${checkNo(c.kind, c.number)}`;
  const sum = `${ret ? "−" : ""}${formatMoney(c.total)}`;
  const under = [title ? "" : hhmm(c.at), title ? "" : c.cashier, PAY[c.pay], tag].filter(Boolean).join(" · ");
  return (
    <Swipe left={left} right={right} onTap={onOpen} label={[name, goodsText(c), sum].join(", ")}>
      <span className="m-row__t m-chk">
        <span className="m-row__a">
          <b>{name}</b>
          <strong>{sum}</strong>
        </span>
        <span className="m-chk__goods">{goodsText(c)}</span>
        {under && <small>{under}</small>}
      </span>
      <Icon name="forward" size={18} />
    </Swipe>
  );
}

/** Чеки по дням: «Сегодня», «Вчера», дальше дата. */
export function ByDay({ list, children }: { list: CheckSummary[]; children: (c: CheckSummary) => ReactNode }) {
  const days = [...new Set(list.map((c) => localDay(c.at)))];
  return (
    <>
      {days.map((d) => {
        const rows = list.filter((c) => localDay(c.at) === d);
        return (
          <section key={d} aria-label={formatDate(rows[0].at)}>
            <p className="m-group">{dayTitle(rows[0].at)}</p>
            {rows.map(children)}
          </section>
        );
      })}
    </>
  );
}
