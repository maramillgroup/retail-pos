import { useEffect, useState } from "react";
import { Icon, PhoneContext, PosField, formatMoney, notFoundText, useScanner } from "@retail/ui-kit";
import { noText } from "@desktop/app/docNumber";
import { CustomerPlate } from "@desktop/modules/pos/CustomerPlate";
import { OrderPlate } from "@desktop/modules/pos/OrderPlate";
import { noBarcodeText } from "@desktop/app/scan";
import { PosSection, SaleModals, useSale, type SaleProps } from "@desktop/modules/pos/PosSection";
import { errText } from "@desktop/modules/pos/env";
import { customerName } from "@desktop/modules/sales/customerModel";
import { goodsArticles } from "@desktop/modules/stock/goods";
import { freeOf, qtyText } from "@desktop/modules/stock/kinds";
import { mayStart } from "@desktop/app/security";
import { useEnv } from "../app/env";
import { usePhotos } from "../app/photos";
import { goBack, syncHash, useBackLayer } from "../app/nav";
import { tr } from "../i18n";
import { phoneKit } from "../app/kit";
import { CodeScanner } from "../scan/CodeScanner";
import { ActionSheet, Btn, IconBtn, Line, PickSheet, Seg, Sheet } from "../ui/parts";
import { Swipe } from "../ui/Row";
import { DutyButton } from "@desktop/modules/duty/DutyButton";
import { dutyIcon, dutySheet } from "../ui/duty";

const TILL_KIT = phoneKit(null);

/**
 * Касса телефона — отдельная касса со своей сменой и наличными (ADR-0094). Правила чека, оплаты, возврата и смены — те
 * же, что у компьютера: `useSale` и окна кассы общие, здесь только свой экран продажи.
 */
export function Till() {
  const env = useEnv();
  return (
    <div className="m-pos">
      <PosSection session={env.session} me={env.me} onLock={env.onLock} onSwitch={env.onSwitch} view={PhoneSale} />
    </div>
  );
}

/** «Назад» телефона при открытом окне кассы — то же, что Esc на компьютере: закрывает верхнее. */
function BackClosesWindow() {
  useBackLayer(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  return null;
}

type Open = "seller" | "customer" | "shift" | "scan" | null;

function PhoneSale(p: SaleProps) {
  const env = useEnv();
  const s = useSale(p);
  const [photos, photoItem] = usePhotos("till");
  const [open, setOpen] = useState<Open>(null);
  const { pos } = p;
  const { cart, quote, modal, setModal, order, customer, sellerErr } = s;
  // Возврат и выдача заказа открываются адресом, касса его убирает.
  useEffect(syncHash, []);
  // «Выберите продавца» — сразу список.
  useEffect(() => {
    if (sellerErr) setOpen("seller");
  }, [sellerErr]);
  // Считан чек или нужна отметка на смене — окно кассы поверх, камера больше не нужна.
  useEffect(() => {
    if (modal) setOpen(null);
  }, [modal]);
  // Поверх открыт лист — внешний сканер в чек не пишет.
  useScanner(() => undefined, open !== null && open !== "scan");

  const items = s.lines.reduce((n, l) => n + l.qty, 0);
  const sum = quote || cart.length === 0 ? formatMoney(quote?.due ?? 0) : "…";
  const count = qtyText(env.units, items, "pair");
  const discount = quote && quote.discount_total > 0 ? `−${formatMoney(quote.discount_total)}` : tr("m.none");
  const less = (sku: string, qty: number) => {
    if (qty < 2) return s.askRemove ? setModal({ kind: "remove", sku }) : s.drop(sku);
    if (s.askRemove) setModal({ kind: "remove", sku, one: true });
    else s.less(sku);
  };
  const more = (sku: string) => s.setLines((ls) => ls.map((x) => (x.sku_id === sku ? { ...x, qty: x.qty + 1 } : x)));
  const last = cart.at(-1);
  const locked = s.stopped !== null;

  return (
    <>
      <header className="m-till">
        <IconBtn icon="back" label={tr("pos.to_home")} onClick={() => goBack("#/home")} />
        <div>
          <h1>{tr("pos.title.sale")}</h1>
          <small>{tr(s.link.offline ? "m.shift_offline" : "m.shift_online", { no: noText(pos.shift?.number ?? null) })}</small>
        </div>
        <DutyButton env={env} icon={dutyIcon} frame={dutySheet} {...s.duty} />
        <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => setOpen("scan")} />
        <IconBtn icon="more" label={tr("m.till_actions")} onClick={() => setOpen("shift")} />
      </header>
      <nav className="m-chips" aria-label={tr("m.actions")}>
        {!locked && mayStart(env.me, "return") && (
          <button type="button" onClick={() => setModal({ kind: "find" })}>
            {tr("common.return")}
          </button>
        )}
        <button type="button" onClick={() => setModal({ kind: "held" })}>
          {tr("pos.held_count", { held: s.held.length })}
        </button>
        <button type="button" onClick={() => setModal({ kind: "history" })}>
          {tr("common.history")}
        </button>
        {(mayStart(env.me, "cash") || mayStart(env.me, "cash_out")) && (
          <button type="button" onClick={() => setModal({ kind: "cash" })}>
            {tr("pos.cash_in_out")}
          </button>
        )}
      </nav>
      <div className="m-scroll">
        <div className="m-pad16">
          <label className="m-search m-search--till">
            <Icon name="search" size={22} />
            <input
              type="search"
              autoComplete="off"
              enterKeyHint="search"
              placeholder={tr("m.till_find")}
              aria-label={tr("m.till_find")}
              value={s.q}
              onKeyDown={s.onScanKey}
              onChange={(e) => {
                s.setQ(e.target.value);
                if (s.notice?.kind === "error") s.setNotice(null);
              }}
            />
          </label>
          {locked && (
            <p className="m-box" data-tone="bad" role="alert">
              {tr("pos.inventory_running", { n: noText(s.stopped) })}
            </p>
          )}
          {s.stale.length > 0 && (
            <div className="m-box" data-tone="warn">
              {tr("pos.stale_marks", { names: s.staleNames })}
              <button type="button" className="m-link" onClick={s.markAgain}>
                {tr("pos.mark_again")}
              </button>
            </div>
          )}
          {/* Бейдж продавца и другое без товара в чеке: иначе ответа на скан не видно. */}
          {s.notice?.kind === "ok" && s.lines.length === 0 && (
            <p className="m-note" role="status">
              {s.notice.text}
            </p>
          )}
          {s.notice?.kind === "error" && (
            <p className="m-box" data-tone="bad" role="alert">
              {s.notice.text}
            </p>
          )}
        </div>
        {s.found.map((g) => (
          <section key={g.product_id} className="m-block" aria-label={g.name}>
            <b>{g.name}</b>
            <p className="m-note">{[formatMoney(g.sale_price), goodsArticles(g)].filter(Boolean).join(" · ")}</p>
            <div className="m-sizes m-gap">
              {g.skus.map((k) => (
                <button key={k.sku_id} type="button" data-tone={freeOf(k) <= 0 ? "mute" : undefined} onClick={() => s.add(k.sku_id, `${g.name} · ${k.size_label ?? "—"}`, g.sale_price)}>
                  <b>{k.size_label ?? "—"}</b>
                  <small>{freeOf(k) > 0 ? freeOf(k) : tr("m.none")}</small>
                </button>
              ))}
            </div>
          </section>
        ))}
        {s.found.length === 0 && s.searching && <p className="m-group" role="status">{s.searching === "busy" ? tr("pos.searching") : noBarcodeText(s.q, notFoundText(s.q))}</p>}
        {s.found.length === 0 && !s.searching && (
          <>
            {cart.length === 0 ? (
              <div className="m-empty">
                <Icon name="barcode" size={44} />
                <p>{tr("m.till_empty")}</p>
              </div>
            ) : (
              <section aria-label={tr("common.goods")}>
                {cart.map((l) => (
                  <Swipe
                    key={l.key}
                    className="m-item"
                    label={l.name}
                    left={[{ key: "more", label: tr("m.till_add_one"), icon: "plus", tone: "main", run: () => more(l.key) }]}
                    right={[
                      ...(mayStart(env.me, "discount") && !l.noDisc ? [{ key: "disc", label: tr("kit.discount"), icon: "tag" as const, run: () => setModal({ kind: "discount", sku: l.key }) }] : []),
                      { key: "drop", label: tr("kit.remove"), icon: "trash", tone: "bad", run: () => (s.askRemove ? setModal({ kind: "remove", sku: l.key }) : s.drop(l.key)) },
                    ]}
                  >
                    {photos && (
                      <span className="m-photo">
                        <Icon name="stock" size={22} />
                      </span>
                    )}
                    <b>{l.name}</b>
                    <strong>{l.sum}</strong>
                    <span>
                      {l.short ? <em data-tone="bad">{l.short}</em> : [l.stockText, l.qty > 1 && l.price].filter(Boolean).join(" · ")}
                      {l.disc && <small>{[l.promo ?? tr("kit.discount"), l.disc].join(" ")}</small>}
                    </span>
                    <span className="m-qty">
                      <button type="button" aria-label={tr(l.qty > 1 ? "pos.less_line_ok" : "kit.remove")} onClick={() => less(l.key, l.qty)}>
                        <Icon name={l.qty > 1 ? "minus" : "trash"} size={18} />
                      </button>
                      <output>{l.qty}</output>
                      <button type="button" aria-label={tr("m.till_add_one")} onClick={() => more(l.key)}>
                        <Icon name="plus" size={18} />
                      </button>
                    </span>
                  </Swipe>
                ))}
              </section>
            )}
            {order && (
              <div className="m-pad16 m-gap">
                <OrderPlate order={order} onDrop={s.reset} />
              </div>
            )}
            {cart.length > 0 && (
              <section className="m-block m-gap" aria-label={tr("common.payment")}>
                {pos.shared_sales ? (
                  <p className="m-note">{tr("pos.shared_sales")}</p>
                ) : env.me.own_device ? null : (
                  <Line icon="user" title={tr("common.seller")} value={pos.staff.find((x) => x.user_id === s.seller)?.name ?? tr("common.not_selected")} error={sellerErr} onClick={() => setOpen("seller")} />
                )}
                {(customer || s.can("pos.customer.find")) && <Line icon="sales" title={tr("sales.customer")} value={customer ? customerName(customer) : tr("common.not_selected")} onClick={() => setOpen("customer")} />}
                <Line icon="tag" title={tr("m.till_discount")} value={discount} disabled={!quote || quote.lines.every((l) => l.prepaid)} onClick={() => setModal({ kind: "promo" })} />
              </section>
            )}
          </>
        )}
      </div>
      <footer className="m-pay">
        <p>
          <span>{items ? count : tr("m.till_empty_check")}</span>
          <b>{sum}</b>
        </p>
        <Btn kind="till" disabled={!quote || cart.length === 0 || locked} onClick={s.payNow}>
          {s.issue ? tr("pos.issue_paid") : tr("m.till_pay")}
        </Btn>
      </footer>

      {open === "seller" && (
        <PickSheet
          title={tr("common.seller")}
          options={pos.staff.map((x) => ({ key: x.user_id, label: x.name }))}
          value={s.seller}
          onPick={(k) => {
            s.pickSeller(k);
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "customer" && (
        <Sheet title={tr("sales.customer")} hold onClose={() => setOpen(null)}>
          <CustomerPlate
            session={env.session}
            customer={customer}
            onPick={(c) => {
              s.setCustomer(c);
              // Скидка ко дню рождения — этого покупателя: другому её применяют заново.
              s.setBirthday(false);
              setOpen(null);
            }}
            onError={(e, fallback) => errText(p.env, e, fallback)}
          />
        </Sheet>
      )}
      {open === "shift" && (
        <ActionSheet
          title={tr("m.shift_sheet", { no: noText(pos.shift?.number ?? null) })}
          actions={[
            { key: "report", label: tr("pos.shift_report"), icon: "file", run: () => setModal({ kind: "report" }) },
            ...(cart.length > 0 ? photoItem : []),
            ...(env.me.own_device ? [] : [{ key: "switch", label: tr("m.exit"), icon: "user" as const, run: env.onSwitch }]),
            { key: "lock", label: tr("pos.lock_till"), icon: "lock", run: () => env.onLock(null) },
            { key: "close", label: tr("pos.close_shift"), icon: "checkCircle", danger: true, run: () => void s.closeShift() },
          ]}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "scan" && (
        <CodeScanner
          title={tr("m.scan_to_check")}
          many
          hint={s.notice?.kind === "error" ? s.notice.text : last ? undefined : tr("m.scan_each")}
          tray={
            <>
              {last && <Line title={last.name} sub={String(last.stockText)} value={`${last.qty} × ${last.price}`} />}
              <Btn kind="main" onClick={() => setOpen(null)}>
                {items ? tr("m.scan_done_sum", { qty: count, sum }) : tr("m.scan_done")}
              </Btn>
            </>
          }
          onCode={s.scan}
          onClose={() => setOpen(null)}
        />
      )}
      {modal && modal.kind !== "crew" && <BackClosesWindow />}
      {/* Таблицы окон — строками, как на всех экранах телефона (замечание 1109). */}
      <PhoneContext.Provider value={TILL_KIT}>
        <SaleModals
          {...p}
          sale={s}
          payTop={
            s.issue ? undefined : (
              <>
                <Seg label={tr("common.payment")} value={s.pay} off={s.payOff} options={[["cash", tr("common.cash")], ["card", tr("common.card")], ["mixed", tr("common.mixed")]] as const} onChange={s.pickPay} />
                {s.pay === "mixed" && (
                  <PosField
                    label={tr("common.in_cash")}
                    size={48}
                    money
                    value={s.part}
                    error={s.partBad ? tr("pos.mixed_enter_cash") : null}
                    onChange={(e) => {
                      s.setPart(e.target.value);
                      s.setPartAsked(false);
                    }}
                  />
                )}
              </>
            )
          }
        />
      </PhoneContext.Provider>
    </>
  );
}
