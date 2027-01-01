import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, PhoneContext, PickList, PosField, PosFrameContext, formatMoney, notFoundText, useScanner, type IconName, type PosFrame } from "@retail/ui-kit";
import { noText } from "@desktop/app/docNumber";
import { CustomerPlate } from "@desktop/modules/pos/CustomerPlate";
import { OrderPlate } from "@desktop/modules/pos/OrderPlate";
import { noBarcodeText } from "@desktop/app/scan";
import { PosSection, SaleModals, useSale, type SaleProps, type SaleState } from "@desktop/modules/pos/PosSection";
import { errText } from "@desktop/modules/pos/env";
import { customerName } from "@desktop/modules/sales/customerModel";
import { goodsArticles } from "@desktop/modules/stock/goods";
import { freeOf, qtyText } from "@desktop/modules/stock/kinds";
import { mayStart } from "@desktop/app/security";
import { useEnv } from "../app/env";
import { photosOn, setPhotos } from "../app/photos";
import { goBack, syncHash, useBackLayer } from "../app/nav";
import { tr } from "../i18n";
import { phoneKit } from "../app/kit";
import { CodeScanner } from "../scan/CodeScanner";
import { BarButton } from "../ui/Bar";
import { Btn, IconBtn, Line, Seg } from "../ui/parts";
import { Swipe } from "../ui/Row";
import { ChecksSection, HeldSection, ReturnSection, ShiftSection, intoView, useChecks } from "./Sections";
import { BackGoods, CheckGoods, GoodsBody, Stepper } from "./rows";

const TILL_KIT = phoneKit(null);

/**
 * Касса телефона (ADR-0145): пять разделов внизу, главное действие над ними; скидка, покупатель, внесение раскрываются на месте, оплата и
 * возврат — страницами. Правила чека, оплаты, возврата и смены — те же, что у компьютера: `useSale` и окна кассы общие.
 */
export function Till() {
  const env = useEnv();
  return (
    <div className="m-pos">
      <PosSection session={env.session} me={env.me} onLock={env.onLock} onSwitch={env.onSwitch} view={Phone} />
    </div>
  );
}

const Phone = (p: SaleProps) => (
  <PhoneContext.Provider value={TILL_KIT}>
    <PhoneTill {...p} />
  </PhoneContext.Provider>
);

/** «Назад» телефона при открытом окне кассы — то же, что Esc на компьютере: закрывает верхнее. */
function BackClosesWindow() {
  useBackLayer(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  return null;
}
function BackLayer({ on }: { on: () => void }) {
  useBackLayer(on);
  return null;
}

type Section = "sale" | "return" | "held" | "checks" | "shift";
const SECTIONS: { key: Section; icon: IconName; name: string }[] = [
  { key: "sale", icon: "pos", name: tr("common.sale") },
  { key: "return", icon: "undo", name: tr("common.return") },
  { key: "held", icon: "hold", name: tr("m.till_helds") },
  { key: "checks", icon: "file", name: tr("m.till_checks") },
  { key: "shift", icon: "money", name: tr("common.shift") },
];
const PAGES = ["pay", "done", "return", "check"];
const INPLACE = ["discount", "promo", "cash"];

function PhoneTill(p: SaleProps) {
  const env = useEnv();
  const s = useSale(p);
  const { pos } = p;
  const { cart, quote, modal, setModal } = s;
  const [section, setSection] = useState<Section>("sale");
  const [photos, showPhotos] = useState(() => photosOn("till"));
  const [find, setFind] = useState(false);
  /** Поиск чека: в «Возврате» и «Чеках». */
  const [no, setNo] = useState("");
  const [camera, setCamera] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  /** В раскрытой скидке что-то набрали и не применили. */
  const typed = useRef(false);
  const checks = useChecks({ ...p, s });
  const sale = section === "sale";
  const finds = sale || section === "return" || section === "checks";
  // Возврат и выдача заказа открываются адресом, касса его убирает.
  useEffect(syncHash, []);
  // Считан чек или нужна отметка на смене — окно кассы поверх, камера больше не нужна.
  useEffect(() => {
    typed.current = false;
    if (modal) setCamera(false);
    // Чек проведён — следующий покупатель.
    if (modal?.kind === "done") go("sale");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modal]);
  // Раскрытое на месте — целиком на виду.
  const inline = Boolean(modal && (INPLACE.includes(modal.kind) || modal.kind === "crew"));
  useEffect(() => {
    if (inline) intoView(slot);
  }, [inline, modal, slot]);
  // Товар добавлен — снова чек, а не поиск.
  useEffect(() => setFind(false), [s.lines]);
  const stopFind = () => {
    setFind(false);
    setNo("");
    s.setQ("");
  };
  const go = (to: Section) => {
    stopFind();
    setSection(to);
    s.setDropHeld(null);
    if (to !== section) setCustomerOpen(false);
  };
  // Штрихкод товара — в чек только в «Продаже»; в остальных разделах ждут чек. Сканирует и внешний сканер.
  const read = (code: string) => (sale ? s.scan(code) : checks.byCode(code, section === "return"));
  useScanner((code) => void (finds && read(code)), !sale && modal === null);

  const items = s.lines.reduce((n, l) => n + l.qty, 0);
  const sum = quote || cart.length === 0 ? formatMoney(quote?.due ?? 0) : "…";
  const count = qtyText(env.units, items, "pair");
  const last = cart.at(-1);
  const locked = s.stopped !== null;
  const frame: PosFrame | null = !modal ? null : PAGES.includes(modal.kind) ? { kind: "page" } : INPLACE.includes(modal.kind) ? { kind: "inline", slot } : null;
  const pay = () => {
    if (modal?.kind === "discount" && typed.current) return s.setNotice({ kind: "error", text: tr("m.till_discount_first") });
    s.payNow();
  };
  const title = section === "sale" ? tr("common.sale") : section === "return" ? tr("common.return") : section === "held" ? tr("pos.held_checks") : section === "checks" ? tr("common.shift_checks") : tr("common.shift");
  const hint = tr(!sale ? (section === "return" && s.can("pos.customer.find") ? "m.till_find_check" : "m.till_find_no") : "m.till_find");

  return (
    <>
      <header className="m-till">
        {find ? (
          <>
            <IconBtn icon="back" label={tr("m.till_find_close")} onClick={stopFind} />
            <label className="m-search m-search--till">
              <Icon name="search" size={20} />
              <input
                type="search"
                autoFocus
                autoComplete="off"
                enterKeyHint="search"
                placeholder={hint}
                aria-label={hint}
                value={sale ? s.q : no}
                onKeyDown={(e) => {
                  if (sale) return s.onScanKey(e);
                  const code = no.replace(/\D/g, "");
                  if (e.key === "Enter" && /^99\d{10}$/.test(code)) read(code);
                }}
                onChange={(e) => {
                  if (sale) s.setQ(e.target.value);
                  else setNo(e.target.value);
                  if (s.notice?.kind === "error") s.setNotice(null);
                }}
              />
            </label>
            <BackLayer on={stopFind} />
          </>
        ) : (
          <>
            <IconBtn icon="back" label={tr("pos.to_home")} onClick={() => goBack("#/home")} />
            <div>
              <h1>{title}</h1>
              <small>{tr(s.link.offline ? "m.shift_offline" : "m.shift_online", { no: noText(pos.shift?.number ?? null) })}</small>
            </div>
            {finds && <IconBtn icon="search" label={tr("kit.search")} onClick={() => setFind(true)} />}
          </>
        )}
        {finds && <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => (setModal(null), setCamera(true))} />}
      </header>
      {section === "shift" ? (
        <ShiftSection
          {...p}
          s={s}
          slot={slot}
          setSlot={setSlot}
          photos={photos}
          onPhotos={() => {
            setPhotos("till", !photos);
            showPhotos(!photos);
          }}
        />
      ) : (
        <div className="m-scroll" key={section}>
          <Notices s={s} locked={locked && (sale || section === "return")} />
          {sale && (find ? <Found s={s} /> : <Cart {...p} s={s} photos={photos} setSlot={setSlot} customerOpen={customerOpen} setCustomerOpen={setCustomerOpen} count={count} onScan={() => setCamera(true)} />)}
          {section === "return" && <ReturnSection {...p} s={s} q={no} />}
          {section === "checks" && <ChecksSection {...p} s={s} q={no} />}
          {section === "held" && <HeldSection {...p} s={s} photos={photos} onResumed={() => go("sale")} />}
        </div>
      )}
      {sale && cart.length > 0 && !find && (
        <footer className="m-pay">
          <Btn kind="till" disabled={!quote || locked} onClick={pay}>
            <span>{s.issue ? tr("pos.issue_paid") : tr("m.till_pay")}</span>
            <b>{sum}</b>
          </Btn>
        </footer>
      )}
      {section === "held" && cart.length > 0 && (
        <footer className="m-pay">
          <Btn kind="till" onClick={() => void s.hold()}>
            <span>{tr("m.till_hold")}</span>
            <b>{sum}</b>
          </Btn>
        </footer>
      )}
      <nav className="m-bar" aria-label={tr("m.till_sections")}>
        {SECTIONS.map((x) => (
          <BarButton
            key={x.key}
            icon={x.icon}
            name={x.name}
            current={x.key === section}
            badge={x.key === "held" ? s.held.length : x.key === "sale" && !sale ? items : undefined}
            onClick={() => {
              setModal(null);
              go(x.key);
            }}
          />
        ))}
      </nav>

      {camera && (
        <CodeScanner
          title={tr(sale ? "m.scan_to_check" : "m.scan_check")}
          many={sale}
          hint={s.notice?.kind === "error" ? s.notice.text : !sale || last ? undefined : tr("m.scan_each")}
          tray={
            sale ? (
              <>
                {last && <Line title={last.name} sub={String(last.stockText)} value={`${last.qty} × ${last.price}`} />}
                <Btn kind="main" onClick={() => setCamera(false)}>
                  {items ? tr("m.scan_done_sum", { qty: count, sum }) : tr("m.scan_done")}
                </Btn>
              </>
            ) : undefined
          }
          onCode={read}
          onClose={() => setCamera(false)}
        />
      )}
      {modal && modal.kind !== "crew" && <BackClosesWindow />}
      <PosFrameContext.Provider value={frame}>
        <div className="m-contents" onInput={() => (typed.current = true)}>
          <SaleModals
            {...p}
            sale={s}
            phoneLines={{
              check: (l) => <CheckGoods key={l.id} line={l} photo={photos} />,
              back: (x) => <BackGoods key={x.line.id} {...x} photo={photos} />,
            }}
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
        </div>
      </PosFrameContext.Provider>
    </>
  );
}

function Notices({ s, locked }: { s: SaleState; locked: boolean }) {
  const { notice } = s;
  // Бейдж продавца и другое без товара в чеке: иначе ответа на скан не видно.
  const ok = notice?.kind === "ok" && s.lines.length === 0;
  if (!locked && !ok && notice?.kind !== "error") return null;
  return (
    <div className="m-pad16 m-notices">
      {locked && (
        <p className="m-box" data-tone="bad" role="alert">
          {tr("pos.inventory_running", { n: noText(s.stopped) })}
        </p>
      )}
      {notice && (ok || notice.kind === "error") && (
        <p className={ok ? "m-note" : "m-box"} data-tone={ok ? undefined : "bad"} role={ok ? "status" : "alert"}>
          {notice.text}
        </p>
      )}
    </div>
  );
}

/** Поиск товара: название, артикулы, цена и размеры с остатком. */
function Found({ s }: { s: SaleState }) {
  if (s.found.length === 0)
    return s.searching ? (
      <p className="m-group" role="status">
        {s.searching === "busy" ? tr("pos.searching") : noBarcodeText(s.q, notFoundText(s.q))}
      </p>
    ) : (
      <div className="m-empty">
        <Icon name="search" size={44} />
        <p>{tr("m.till_type")}</p>
      </div>
    );
  return s.found.map((g) => (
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
  ));
}

function Cart({ env: posEnv, pos, s, photos, setSlot, customerOpen, setCustomerOpen, count, onScan }: SaleProps & { s: SaleState; photos: boolean; setSlot: (el: HTMLElement | null) => void; customerOpen: boolean; setCustomerOpen: (v: boolean) => void; count: string; onScan: () => void }) {
  const env = useEnv();
  const { cart, quote, modal, setModal, order, customer, sellerErr } = s;
  const seller = useRef<HTMLElement>(null);
  // «Выберите продавца» — поле с ошибкой на виду.
  useEffect(() => {
    if (sellerErr) seller.current?.scrollIntoView({ block: "center" });
  }, [sellerErr]);
  if (cart.length === 0)
    return (
      <button type="button" className="m-empty" onClick={onScan}>
        <Icon name="barcode" size={44} />
        <p>{tr("m.till_empty")}</p>
      </button>
    );
  const discount = quote && quote.discount_total > 0 ? `−${formatMoney(quote.discount_total)}` : tr("m.none");
  // Количество меняют при открытой скидке — она посчитана на прежнее: закрывается.
  const less = (sku: string, qty: number) => {
    if (s.askRemove) return setModal({ kind: "remove", sku, one: qty > 1 });
    setModal(null);
    if (qty > 1) s.less(sku);
    else s.drop(sku);
  };
  const more = (sku: string) => {
    setModal(null);
    s.setLines((ls) => ls.map((x) => (x.sku_id === sku ? { ...x, qty: x.qty + 1 } : x)));
  };
  const drop = (sku: string) => {
    if (s.askRemove) return setModal({ kind: "remove", sku });
    setModal(null);
    s.drop(sku);
  };
  const promo = modal?.kind === "promo";
  return (
    <>
      <section aria-label={tr("common.goods")}>
        {cart.map((l) => {
          const v = s.view(l.key);
          const mayDisc = mayStart(env.me, "discount") && !l.noDisc;
          const open = modal?.kind === "discount" && modal.sku === l.key;
          const disc = () => setModal(open ? null : { kind: "discount", sku: l.key });
          return (
            <div key={l.key}>
              <Swipe
                className="m-item"
                label={l.name}
                left={mayDisc ? [{ key: "disc", label: tr("kit.discount"), icon: "tag", tone: "main", run: () => setModal({ kind: "discount", sku: l.key }) }] : []}
                right={[{ key: "drop", label: tr("common.delete"), icon: "trash", tone: "bad", run: () => drop(l.key) }]}
              >
                <GoodsBody
                  goods={v ? { name: v.name, size: v.size_label, article: v.article, factory: v.factory_article } : { name: l.name }}
                  photo={photos}
                  sum={l.sum}
                  open={open}
                  onOpen={mayDisc ? disc : undefined}
                  facts={[l.qty > 1 && `${l.qty} × ${l.price}`, l.short ? <em data-tone="bad">{l.short}</em> : l.stockText, l.disc && <em>{[l.promo ?? tr("kit.discount"), l.disc].join(" ")}</em>, l.waits]}
                  aside={<Stepper label={l.name} value={l.qty} first={l.qty < 2} less={() => less(l.key, l.qty)} more={() => more(l.key)} />}
                />
              </Swipe>
              {open && <div ref={setSlot} />}
            </div>
          );
        })}
      </section>
      {order && (
        <div className="m-pad16 m-gap">
          <OrderPlate order={order} onDrop={s.reset} />
        </div>
      )}
      <p className="m-totals">
        <span>{count}</span>
        {quote && quote.discount_total > 0 && <span>{`${tr("kit.discount")} ${discount}`}</span>}
      </p>
      {s.waiting.length > 0 && <p className="m-note m-pad16">{tr("pos.discount_sign_later")}</p>}
      {!pos.shared_sales && !env.me.own_device && (
        <section ref={seller} className="m-block m-gap m-pick">
          <label htmlFor="pos-seller">{tr("common.seller")}</label>
          <PickList id="pos-seller" label={tr("common.seller")} value={s.seller} placeholder={tr("pos.choose_seller_one")} options={pos.staff.map((x) => [x.user_id, x.name])} invalid={Boolean(sellerErr)} onChange={(v) => s.pickSeller(v)} />
          {sellerErr && <p role="alert">{sellerErr}</p>}
        </section>
      )}
      <section className="m-block m-gap" aria-label={tr("common.payment")}>
        {pos.shared_sales && <p className="m-note">{tr("pos.shared_sales")}</p>}
        {(customer || s.can("pos.customer.find")) && (
          <Fold icon="sales" title={tr("sales.customer")} value={customer ? customerName(customer) : tr("common.not_selected")} open={customerOpen} onToggle={() => setCustomerOpen(!customerOpen)}>
            <BackLayer on={() => setCustomerOpen(false)} />
            <PosFrameContext.Provider value={{ kind: "inline" }}>
              <CustomerPlate
                session={env.session}
                customer={customer}
                onPick={(c) => {
                  s.setCustomer(c);
                  // Скидка ко дню рождения — этого покупателя: другому её применяют заново.
                  s.setBirthday(false);
                  setCustomerOpen(false);
                }}
                onError={(e, fallback) => errText(posEnv, e, fallback)}
              />
            </PosFrameContext.Provider>
          </Fold>
        )}
        <Fold icon="tag" title={tr("m.till_discount")} value={discount} open={promo} disabled={!quote || quote.lines.every((l) => l.prepaid)} onToggle={() => setModal(promo ? null : { kind: "promo" })}>
          <div ref={setSlot} />
        </Fold>
      </section>
      <div className="m-pad16 m-gap">
        <Btn icon="hold" onClick={() => void s.hold()}>
          {tr("m.till_hold")}
        </Btn>
      </div>
    </>
  );
}

/** Строка, которая раскрывается под собой. */
function Fold({ icon, title, value, open, disabled, onToggle, children }: { icon: IconName; title: string; value: string; open: boolean; disabled?: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="m-fold">
      <button type="button" className="m-line" aria-expanded={open} disabled={disabled} onClick={onToggle}>
        <Icon name={icon} size={22} />
        <span className="m-line__t">
          <b>{title}</b>
        </span>
        <span className="m-line__v">{value}</span>
        <Icon name="chevronDown" size={18} />
      </button>
      {open && (
        <div ref={intoView} className="m-fold__in">
          {children}
        </div>
      )}
    </div>
  );
}
