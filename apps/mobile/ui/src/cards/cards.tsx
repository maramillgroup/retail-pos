import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import { Banner, dmy, formatDateTime, formatMoney, formatPercentBp, formatPhone, plural, signedPercentBp, type MoreItem } from "@retail/ui-kit";
import { RequestError, api, type CheckView, type CustomerView, type DocumentSummary, type DocumentView, type ExpenseView, type LineView, type PlaceGoods, type PlaceRow, type ProductEvent, type ProductScreen, type PromoPrice, type ReasonView, type ShiftDetail, type SupplierRow, type ZoneView } from "@desktop/api/client";
import { mayStart } from "@desktop/app/security";
import { noText } from "@desktop/app/docNumber";
import { monthTitle } from "@desktop/modules/money/months";
import { methodText } from "@desktop/modules/money/methods";
import { promoText } from "@desktop/modules/pos/CheckTape";
import { hhmm } from "@desktop/modules/pos/time";
import { customerEvent, customerName, rulesVersion, sizesText } from "@desktop/modules/sales/customerModel";
import { receiptNo } from "@desktop/modules/sales/Receipts";
import { orderNo } from "@desktop/modules/sales/orders/model";
import { DIFF_TEXT, sizePair } from "@desktop/modules/stock/inventory/text";
import { eventComment, eventHref, qtySigned } from "@desktop/modules/stock/products/ProductCard";
import { ProductCorrect } from "@desktop/modules/stock/products/ProductEdit";
import { DocStepsView, sizesText as docSizes } from "@desktop/modules/stock/docSteps";
import { GENDERS, KINDS, KIND_BY_TYPE, SEASONS, freeOf, namesCell, qtyText, reasonTitle, unitsText } from "@desktop/modules/stock/kinds";
import { DocStepsScreen } from "../docs/DocStepsScreen";
import { historyRow } from "../docs/history";
import { ACTION_TEXT, CONFIRM_TEXT } from "@desktop/modules/stock/receipt/ReceiptDoc";
import { act } from "../app/Act";
import { useEnv, useLoad, type Env } from "../app/env";
import { go, goBack } from "../app/nav";
import { tr, trForms } from "../i18n";
import { removeExpense, removePlace, removeSupplier, say, writeTo } from "../lists/actions";
import { PrintRows } from "../lists/PrintRows";
import { Block, Facts, Failed, Header, Line, Loading, Shots, Tag } from "../ui/parts";
import { Rows, cap, dots, facts, factsTable, named, pairs } from "./rows";
import { Operation } from "../history/history";
import { Payroll } from "../staff/payroll";
import { CheckPrint } from "./CheckPrint";
import { card, type CardProps, type CardSection } from "./CardScreen";

const call = (phone: string): MoreItem => ({ icon: "call", label: tr("m.call"), href: `tel:${phone}` });
const write = (phone: string, env: Env): MoreItem => ({ icon: "whatsapp", label: "WhatsApp", onClick: () => writeTo(phone, env) });

/** «Изменить» у товара, открытого из приёмки: та же форма, что в приёмке на компьютере (ADR-0093). */
function Correct({ id, onSaved, onClose }: { id: string; onSaved: () => void; onClose: () => void }) {
  const env = useEnv();
  const { data: refs, error } = useLoad("refs", () => api.references(env.session));
  useEffect(() => {
    if (error) {
      env.toast(error);
      onClose();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);
  if (!refs) return null;
  return (
    <ProductCorrect
      env={env}
      refs={refs}
      id={id}
      onSaved={(_, wrong) => {
        env.toast(wrong ?? tr("products.saved_history"));
        onSaved();
        onClose();
      }}
      onClose={onClose}
    />
  );
}

/* Товар: из списка — просмотр, из строки приёмки — ещё и «Изменить». */
const Product = card<{ d: ProductScreen; promo: PromoPrice | undefined; zones: ZoneView[] }>(
  async (env, id) => {
    // Акция и места — дополнение: без них карточка всё равно открывается, как на компьютере.
    const [d, promo, zones] = await Promise.all([api.productScreen(env.session, id), api.promoPrices(env.session, [id]).catch(() => []), api.locations(env.session).catch(() => [])]);
    return { d, promo: promo[0], zones };
  },
  ({ d, promo, zones }, env, reload, query) => {
    const c = d.card;
    const placeOf = (id: string | null) => zones.flatMap((z) => z.locations).find((l) => l.id === id)?.code;
    const cost = env.can("stock.products.view_cost");
    return {
      kind: tr("kit.product"),
      title: c.name,
      share: "stock/products",
      actions: [
        ...(env.can("stock.revalue.draft") ? [{ icon: "percent" as const, label: tr("products.revalue"), disabled: !d.in_stock, title: d.in_stock ? undefined : tr("products.nothing_to_revalue"), onClick: () => act(env, "stock/products", c.id, "percent") }] : []),
        ...(query.has("receipt") && env.can("stock.products.edit") ? [{ icon: "pencil" as const, label: tr("kit.edit"), onClick: () => env.show((close) => <Correct id={c.id} onSaved={reload} onClose={close} />) }] : []),
      ],
      top: (
        <>
          {d.reviews.map((r) => (
            <Banner
              key={r.id}
              kind="warn"
              action={
                <button type="button" className="m-link" onClick={() => go(`#/stock/inventory/${r.inventory_id}`)}>
                  {tr("inventory.title", { n: noText(r.inventory_number) })}
                </button>
              }
            >
              <strong>{tr("inventory.reviews")}.</strong> {[`${DIFF_TEXT[r.kind] ?? r.kind} ${sizePair(r.size_label, r.pair_size)}`, r.place_code && tr("inventory.place_lower", { place: r.place_code })].filter(Boolean).join(", ")}
            </Banner>
          ))}
          <Shots ids={c.photo_ids} title={c.name} large />
          <div className="m-price">
            <b>{formatMoney(c.sale_price)}</b>
            <Tag tone={d.qty === 0 ? "mute" : d.qty <= 2 ? "warn" : "ok"}>{d.qty > 0 ? tr("m.in_stock_n", { n: qtyText(env.units, d.qty, c.unit_code) }) : tr("products.out_of_stock")}</Tag>
          </div>
          {promo && (
            <Block label={tr("promos.promo")}>
              <Facts items={[{ label: tr("promos.promo"), value: `${promo.promo_name} · ${formatMoney(promo.price)}` }]} />
            </Block>
          )}
        </>
      ),
      sections: [
        {
          key: "sizes",
          title: tr("m.sizes"),
          body: (
            <>
            <div className="m-sizes">
              {d.sizes.map((s) => (
                <div key={s.sku_id} data-on={s.sku_id === query.get("sku") || undefined} data-tone={s.qty === 0 ? "mute" : s.qty <= 2 ? "warn" : undefined}>
                  <b>{s.label ?? "—"}</b>
                  <small>{s.qty === 0 ? tr("m.none") : s.reserved > 0 ? tr("m.free_of", { free: freeOf(s), qty: s.qty }) : qtyText(env.units, s.qty, c.unit_code)}</small>
                </div>
              ))}
            </div>
            <div className="m-gap">
              {d.sizes.map((s) => (
                <Line
                  key={s.sku_id}
                  title={s.label ? tr("m.size_n", { size: s.label }) : (s.barcode ?? "—")}
                  sub={dots([`${tr("kit.barcode")}: ${s.barcode ?? "—"}`, `${tr("common.place")}: ${placeOf(s.location_id) ?? "—"}`, `${tr("products.sold_30")}: ${s.sold_30}`])}
                />
              ))}
            </div>
            </>
          ),
        },
        {
          key: "traits",
          title: tr("m.traits"),
          body: (
            <Facts
              items={facts([
                [tr("common.article"), c.article],
                [tr("m.factory_article"), c.factory_article],
                [tr("common.category"), c.category],
                [tr("common.type"), c.product_type],
                [tr("common.gender"), named(GENDERS, c.gender)],
                [tr("common.season"), named(SEASONS, c.season)],
                [tr("m.color"), c.color],
                [tr("m.material"), c.material],
                [tr("m.brand"), c.brand],
                [tr("common.country"), c.country],
                ...c.attributes.map((a): [string, string] => [a.name, a.value]),
                [tr("products.in_base_since"), dmy(c.created_at.slice(0, 10))],
                [tr("m.description"), c.description],
              ])}
            />
          ),
        },
        {
          key: "stock",
          title: tr("m.stock_money"),
          body: (
            <Facts
              items={facts([
                [tr("common.storage_places"), d.places.join(", ") || "—"],
                [tr("common.supplier"), c.supplier],
                [tr("m.stock_sum"), formatMoney(d.amount)],
                [tr("m.sold_30"), qtyText(env.units, d.sizes.reduce((n, s) => n + s.sold_30, 0), c.unit_code)],
                cost ? [tr("m.last_cost"), d.cost_unknown ? tr("common.not_specified_f") : d.last_cost === null ? "—" : formatMoney(d.last_cost)] : null,
                cost ? [tr("m.avg_cost"), d.avg_cost === null ? "—" : formatMoney(d.avg_cost)] : null,
                cost && d.markup !== null ? [tr("m.markup"), dots([formatMoney(d.markup), d.markup_bp === null ? null : formatPercentBp(d.markup_bp)])] : null,
              ])}
            />
          ),
        },
        {
          key: "history",
          title: tr("common.history"),
          bare: true,
          body: <ProductHistory d={d} />,
        },
      ],
    };
  },
);

/** Последние события товара и «Показать всю историю»; событие открывает свой документ или чек. */
function ProductHistory({ d }: { d: ProductScreen }) {
  const env = useEnv();
  const [all, setAll] = useState<ProductEvent[] | null>(null);
  const more = () => void api.productHistory(env.session, d.card.id).then(setAll, (e: unknown) => say(env, e, tr("products.history_load_failed")));
  return (
    <>
      <Rows
        empty={tr("m.empty_list")}
        rows={(all ?? d.history).map((h, i) => {
          const comment = eventComment(h);
          return {
            key: `${h.at}${i}`,
            row: { title: h.document ?? h.title, sub: dots([formatDateTime(h.at), h.document ? h.title : null, h.sizes, h.author, comment !== "—" && comment]), value: h.qty !== null ? qtySigned(h.qty) : h.new_price !== null ? formatMoney(h.new_price) : undefined },
            href: eventHref(h, env.can("sales.receipts.view")) ?? undefined,
          };
        })}
      />
      {!all && d.history_count > d.history.length && (
        <Block label={tr("products.history")}>
          <Line title={`${tr("products.show_all_history")} ${d.history_count}`} onClick={more} />
        </Block>
      )}
    </>
  );
}

const several = (lines: LineView[], of: (l: LineView) => string | null) => [...new Set(lines.map(of).filter(Boolean))].join(", ");

/* Проведённые приёмка, списание и переоценка; черновик открывается для правки. */
const PostedDoc = card<{ d: DocumentView; history: Awaited<ReturnType<typeof api.history>>; reasons: ReasonView[] }>(
  async (env, id) => {
    const [d, history] = await Promise.all([api.document(env.session, id), api.history(env.session, id)]);
    const reasons = d.lines.some((l) => l.reason_id) ? (await api.references(env.session)).reasons : [];
    return { d, history, reasons };
  },
  ({ d, history, reasons }, env, reload) => {
    const kind = KIND_BY_TYPE[d.doc_type] ?? "receipts";
    const seeCost = kind === "receipts" && env.can("stock.products.view_cost");
    const reasonOf = (l: LineView) => {
      const found = reasons.find((r) => r.id === l.reason_id);
      return l.reason_text ?? (found ? reasonTitle(found.name) : null);
    };
    const info = KINDS[kind];
    // Строка — товар: размеры одного товара собраны вместе, как в списке.
    const goods = [...new Set(d.lines.map((l) => l.product_id))].map((id) => d.lines.filter((l) => l.product_id === id));
    const sum = d.total_change !== null ? formatMoney(d.total_change, true) : formatMoney(d.total_cost ?? d.total_sale);
    const rows = goods.flatMap((lines) => {
      const [l] = lines;
      if (!l) return [];
      const qty = lines.reduce((n, x) => n + x.qty, 0);
      const amount = lines.every((x) => x.amount !== null) ? lines.reduce((n, x) => n + (x.amount ?? 0), 0) : null;
      return [
        {
          key: l.product_id,
          row: {
            title: l.name,
            sub: dots([lines.some((x) => x.size_label) && docSizes(lines), l.article, seeCost && (l.cost_unknown || l.unit_cost === null ? tr("common.cost_not_set") : tr("receipt.step_cost", { cost: formatMoney(l.unit_cost) })), seeCost && !l.cost_unknown && tr("m.sold_at", { price: formatMoney(l.sale_price) }), kind === "revaluations" && l.change_bp !== null && signedPercentBp(l.change_bp), kind === "revaluations" && amount !== null && formatMoney(amount, true), several(lines, reasonOf), kind === "writeoffs" && several(lines, (x) => x.supplier_name), several(lines, (x) => x.location_code) && `${tr("common.place")} ${several(lines, (x) => x.location_code)}`]),
            // Приёмка: сумма закупа и закупка — те же, что в черновике (замечание 1406); цена продажи — рядом.
            value: l.new_price !== null ? `${formatMoney(l.sale_price)} → ${formatMoney(l.new_price)}` : kind === "receipts" && (!seeCost || l.cost_unknown || amount === null) ? formatMoney(l.sale_price) : amount !== null ? formatMoney(amount) : undefined,
            tag: { text: qtyText(env.units, qty, l.unit_code), tone: "mute" as const },
            photo: l.product_photo_id,
          },
          href: env.can("stock.products.view") ? `#/stock/products/${l.product_id}${kind === "receipts" ? "?receipt=1" : ""}` : undefined,
        },
      ];
    });
    return {
      doc: true,
      kind: info.title,
      share: `stock/${kind}`,
      actions: d.can_unpost ? [{ icon: "xCircle", label: tr("common.unpost"), danger: true, onClick: () => act(env, `stock/${kind}`, d.id, "xCircle", reload) }] : [],
      photos: kind,
      title: `№ ${noText(d.number)}`,
      top: (
        <div className="m-price">
          <b>{sum}</b>
          <Tag tone="ok">{info.posted}</Tag>
        </div>
      ),
      sections: [
        { key: "goods", title: tr("common.goods"), bare: true, body: (
          <>
            <Rows rows={rows} empty={tr("m.empty_list")} />
            {goods.map((lines) => {
              const ids = lines.flatMap((x) => x.photo_file_ids);
              return ids.length > 0 && lines[0] ? (
                <Block key={lines[0].product_id} title={tr("m.photo_of", { name: lines[0].name })}>
                  <Shots ids={ids} title={lines[0].name} />
                </Block>
              ) : null;
            })}
          </>
        ) },
        {
          key: "main",
          title: tr("m.main_data"),
          body: (
            <Facts
              items={facts([
                [tr("common.date"), dmy(d.doc_date)],
                [tr("common.supplier"), d.supplier_name],
                [tr("m.supplier_doc"), dots([d.supplier_doc_no && `№ ${d.supplier_doc_no}`, d.supplier_doc_date && dmy(d.supplier_doc_date)])],
                [tr("kit.quantity"), unitsText(env.units, d.qty_units)],
                d.total_cost === null || d.total_sale_new !== null ? null : [tr("m.cost_sum"), formatMoney(d.total_cost)],
                [tr("m.sale_sum"), formatMoney(d.total_sale)],
                d.total_sale_new === null ? null : [tr("m.sale_sum_new"), formatMoney(d.total_sale_new)],
                d.markup_bp === null ? null : [tr("m.markup"), formatPercentBp(d.markup_bp)],
                kind === "revaluations" ? [tr("common.labels"), !d.labels_printed_at ? tr("pages.not_printed") : d.labels_printed_count < d.total_qty ? tr("m.labels_part", { printed: d.labels_printed_count, total: d.total_qty }) : dots([tr("pages.printed"), formatDateTime(d.labels_printed_at)])] : null,
                [tr("pages.author"), d.author],
                [tr("m.posted_at"), d.posted_at && formatDateTime(d.posted_at)],
                [tr("common.comment"), d.comment],
              ])}
            />
          ),
        },
        {
          key: "history",
          title: tr("common.history"),
          bare: true,
          body: <Rows empty={tr("m.empty_list")} rows={history.map((h, i) => ({ key: `${h.at}${i}`, row: historyRow(h) }))} />,
        },
      ],
    };
  },
);

function Refresh({ run }: { run: () => void }) {
  useEffect(run, [run]);
  return <Loading />;
}

/** Черновик открывается для правки, проведённый — для просмотра: какой это документ, говорит сервер. */
function Doc(p: CardProps) {
  const env = useEnv();
  const { parent } = p;
  // Документа уже нет: черновик удалили — назад, откуда пришли, а не «не найдено» с «Повторить».
  const [gone, setGone] = useState(false);
  const { data, error, reload } = useLoad(p.id, () =>
    api.document(env.session, p.id).catch((e: unknown) => {
      if (e instanceof RequestError && e.status === 404) setGone(true);
      throw e;
    }),
  );
  useEffect(() => {
    if (gone) goBack(parent);
  }, [gone, parent]);
  // Провели — тот же адрес показывает уже проведённый документ.
  const Posted = useCallback(() => <Refresh run={reload} />, [reload]);
  const steps = useMemo(() => ({ Draft: DocStepsScreen, Posted }), [Posted]);
  if (data) return data.status === "posted" ? <PostedDoc {...p} /> : <DocStepsView.Provider value={steps}>{p.desktop()}</DocStepsView.Provider>;
  return (
    <>
      <Header title="" onBack={() => goBack(p.parent)} />
      <div className="m-scroll">{error && !gone ? <Failed text={error} onRetry={reload} /> : <Loading />}</div>
    </>
  );
}

/* Чек */
const PAY: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") };
const CHECKS = trForms("common.check_forms");
const confirmed = (t: string | undefined) => t !== "—" && t;
const CHECK_EVENTS: Record<string, string> = { sale: tr("common.sale"), return: tr("common.return"), copy: tr("pos.print_copy"), fiscal: tr("sales.fiscal_check") };

const Check = card<CheckView>(
  (env, id) => api.receipt(env.session, id),
  (c, env, reload) => {
    const ret = c.kind === "return";
    const money = (n: number) => formatMoney(ret ? -n : n);
    const returnable = env.can("pos.sell") && mayStart(env.me, "return") && !ret && c.lines.some((l) => l.qty > l.returned_qty);
    const sections: CardSection[] = [
      {
        key: "goods",
        title: tr("common.goods"),
        bare: true,
        body: (
          <>
            <Rows
              empty={tr("m.empty_list")}
              rows={c.lines.map((l) => ({
                key: l.id,
                row: { title: l.name, sub: dots([l.size_label && tr("m.size_n", { size: l.size_label }), l.qty > 1 ? `${pairs(l.qty)} × ${formatMoney(l.price)}` : l.discount > 0 && formatMoney(l.price), l.discount > 0 && `${promoText(l) ?? tr("kit.discount")} −${formatMoney(l.discount)}`]), value: money(l.amount), tag: l.returned_qty > 0 ? { text: tr("m.returned_n", { n: l.returned_qty }), tone: "warn" } : undefined, photo: null },
                href: env.can("stock.products.view") ? `#/stock/products/${l.product_id}` : undefined,
              }))}
            />
            <div className="m-gap" />
            <Block label={tr("common.payment")}>
              <Facts items={[...(c.discount_total > 0 ? [{ label: tr("sales.without_discount"), value: money(c.subtotal) }, { label: tr("kit.discount"), value: `−${formatMoney(c.discount_total)}` }] : []), ...c.payments.map((p) => ({ label: PAY[p.method] ?? p.method, value: money(p.amount) })), { label: tr("kit.total"), value: money(c.total) }]} />
            </Block>
          </>
        ),
      },
      {
        key: "main",
        title: tr("m.main_data"),
        body: (
          <Facts
            items={[
              { label: tr("common.seller"), value: dots([c.seller ?? "—", c.shared_with.join(", ")]) },
              { label: tr("sales.cashier"), value: c.cashier },
              { label: tr("sales.device"), value: c.device },
              { label: tr("sales.customer"), value: c.customer ? (c.customer.name ?? tr("customers.erased")) : "—", onOpen: c.customer?.name && env.can("sales.customers.view") ? () => go(`#/partners/customers/${c.customer?.id}`) : undefined },
              { label: tr("sales.channel"), value: c.order ? tr("sales.online_order_no", { no: orderNo(c.order.number) }) : tr("sales.store"), onOpen: c.order && env.can("sales.orders.manage") ? () => go(`#/sales/orders/${c.order?.id}`) : undefined },
              { label: tr("common.shift"), value: `№ ${noText(c.shift_number)}`, onOpen: env.can("money.cash.view") ? () => go(`#/money/shifts/${c.shift_id}`) : undefined },
              { label: tr("sales.fiscal_check"), value: c.fiscal_number ?? "—" },
              ...(ret ? [{ label: tr("sales.by_check"), value: c.original_number === null ? "—" : `№ ${noText(c.original_number)}`, onOpen: c.original_check_id ? () => go(`#/sales/checks/${c.original_check_id}`) : undefined }, { label: tr("common.return_reason"), value: c.return_reason ? cap(c.return_reason) : "—" }] : []),
            ]}
          />
        ),
      },
      ...(c.returns.length ? [{ key: "returns", title: tr("common.returns"), bare: true, body: <Rows empty="" rows={c.returns.map((r) => ({ key: r.id, row: { title: receiptNo("return", r.number), sub: formatDateTime(r.at), value: formatMoney(-r.total), icon: "undo" as const }, href: `#/sales/checks/${r.id}` }))} /> }] : []),
      { key: "history", title: tr("common.history"), bare: true, body: <Rows empty={tr("m.empty_list")} rows={c.history.map((e, i) => ({ key: `${e.at}${i}`, row: { title: CHECK_EVENTS[e.action] ?? e.action, sub: dots([formatDateTime(e.at), e.employee, confirmed(CONFIRM_TEXT[e.confirmed_by]), e.comment]) } }))} /> },
    ];
    return {
      kind: ret ? tr("common.return") : tr("kit.check"),
      title: receiptNo(c.kind, c.number),
      photos: "check",
      top: (
        <div className="m-price">
          <b>{money(c.total)}</b>
          <Tag tone={ret ? "warn" : "mute"}>{dots([formatDateTime(c.at), pairs(c.lines.reduce((n, l) => n + l.qty, 0))])}</Tag>
        </div>
      ),
      sections,
      actions: returnable ? [{ icon: "undo", label: tr("pos.make_return"), short: tr("m.bar_return"), danger: true, href: `#/pos/return/${c.id}` }] : [],
      share: (close) => <CheckPrint check={c} onClose={close} onPrinted={() => void api.receiptPrinted(env.session, c.id).then(reload, () => undefined)} />,
    };
  },
);

/* Смена */
const Shift = card<ShiftDetail>(
  (env, id) => api.shiftDetail(env.session, id),
  (d, env, reload) => {
    const r = d.report;
    const s = r.shift;
    const closed = s.status === "closed";
    const diff = r.cash_diff;
    // Не в день открытия смены — с датой (замечание 418).
    const at = (iso: string) => hhmm(iso, new Date(s.opened_at));
    const returns = d.checks.filter((c) => c.kind === "return").length;
    const checksOf = (n: number) => `${n} ${plural(n, CHECKS)}`;
    return {
      kind: tr("common.shift"),
      share: "money/cash",
      actions: closed && r.z_sum === null ? [{ icon: "file", label: tr("money.add_z_report"), short: tr("money.z_report"), onClick: () => act(env, "money/cash", s.id, "file", reload) }] : [],
      title: `№ ${noText(s.number)}`,
      top: (
        <div className="m-price">
          <b>{formatMoney(r.revenue)}</b>
          <Tag tone={closed ? "ok" : "warn"}>{closed ? tr("m.is_closed") : tr("m.is_open")}</Tag>
        </div>
      ),
      sections: [
        {
          key: "totals",
          title: tr("m.totals"),
          body: (
            <Facts
              items={[
                ...facts([
                  [tr("common.sales"), dots([formatMoney(s.sales_total), checksOf(s.sales_count)])],
                  [tr("common.returns"), dots([formatMoney(-s.returns_total), checksOf(returns)])],
                  [tr("m.sales_cash"), formatMoney(r.sales_cash)],
                  [tr("m.sales_card"), formatMoney(r.sales_card)],
                  [tr("m.returns_cash"), formatMoney(-r.returns_cash)],
                  [tr("m.returns_card"), formatMoney(-r.returns_card)],
                  [tr("common.revenue"), formatMoney(r.revenue)],
                  [tr("money.cash_at_start"), formatMoney(s.cash_start)],
                  [tr("m.cash_in"), formatMoney(r.cash_in)],
                  [tr("m.cash_out"), formatMoney(-r.cash_out)],
                  [tr("money.cash_at_end_program"), formatMoney(r.cash_expected)],
                  r.cash_counted === null ? null : [tr("money.counted_at_close"), formatMoney(r.cash_counted)],
                ]),
                ...(diff === null ? [] : [{ label: tr("common.difference"), value: diff === 0 ? tr("m.none") : `${diff > 0 ? "+" : "−"}${formatMoney(Math.abs(diff))}`, tone: diff === 0 ? ("ok" as const) : ("bad" as const) }]),
                ...facts([
                  [tr("common.difference_reason"), d.diff_reason],
                  d.cash_next === null || d.cash_taken === null ? null : [tr("money.left_for_change"), formatMoney(d.cash_next)],
                  d.cash_next === null || d.cash_taken === null ? null : [tr("money.taken_at_close"), dots([formatMoney(d.cash_taken), d.closed_by])],
                  closed ? [tr("money.z_report"), r.z_sum === null ? tr("money.not_entered") : dots([formatMoney(r.z_sum), d.z_number && `№ ${d.z_number}`])] : null,
                  [tr("money.opened_by"), dots([s.opened_by, formatDateTime(s.opened_at)])],
                  closed ? [tr("money.closed_by"), dots([d.closed_by, d.closed_at && at(d.closed_at)])] : null,
                ]),
              ]}
            />
          ),
        },
        { key: "cash", title: tr("m.cash_moves"), bare: true, body: <Rows empty={tr("m.empty_list")} rows={d.cash.map((m, i) => ({ key: `${m.at}${i}`, row: { title: m.what, sub: dots([m.to ? `${at(m.at)}–${at(m.to)}` : at(m.at), m.who, m.reason]), value: formatMoney(m.amount, !m.balance) } }))} /> },
        {
          key: "checks",
          title: tr("sales.checks"),
          bare: true,
          body: (
            <Rows
              empty={tr("m.empty_list")}
              rows={d.checks.map((c) => ({
                key: c.id,
                row: { title: receiptNo(c.kind, c.number), sub: dots([at(c.at), c.seller ?? c.cashier, pairs(c.items), PAY[c.pay]]), value: formatMoney(c.kind === "return" ? -c.total : c.total), icon: c.kind === "return" ? "undo" : "sales" },
                href: env.can("sales.receipts.view") ? `#/sales/checks/${c.id}` : undefined,
              }))}
            />
          ),
        },
      ],
    };
  },
);

/* Покупатель */
const Customer = card<CustomerView>(
  (env, id) => api.customer(env.session, id),
  (d, env, _, __, gone) => {
    const c = d.customer;
    return {
      kind: tr("sales.customer"),
      title: customerName(c),
      top: (
        <div className="m-price">
          <b>{formatMoney(c.total)}</b>
          <Tag>{tr("m.purchases_n", { n: c.purchases })}</Tag>
        </div>
      ),
      sections: [
        {
          key: "main",
          title: tr("m.main_data"),
          body: (
            <Facts
              items={facts([
                [tr("suppliers.phone"), formatPhone(c.phone)],
                [tr("staff.birth_date"), c.birth_date && dmy(c.birth_date)],
                [tr("customers.sizes"), sizesText(c.sizes, d.scales)],
                [tr("customers.city"), d.city],
                [tr("customers.email"), d.email],
                [tr("customers.mailing"), c.marketing ? tr("customers.agreed") : tr("customers.not_agreed")],
                [tr("customers.avg_check"), c.avg_check === null ? null : formatMoney(c.avg_check)],
                [tr("customers.returns"), String(c.returns)],
                [tr("customers.birthday_discount"), d.last_birthday_discount_at ? `${tr("customers.received")} ${dmy(d.last_birthday_discount_at)}` : tr("customers.not_received")],
                [tr("customers.last_purchase"), c.last_purchase_at && dmy(c.last_purchase_at.slice(0, 10))],
                [tr("customers.since_col"), dmy(c.registered_at.slice(0, 10))],
                [tr("customers.note"), d.preferences],
              ])}
            />
          ),
        },
        {
          key: "purchases",
          title: tr("customers.purchases_list"),
          bare: true,
          body: <Rows empty={tr("customers.no_purchases")} rows={d.purchases.map((p) => ({ key: p.line_id, row: { title: p.name, sub: dots([dmy(p.at.slice(0, 10)), receiptNo(p.kind, p.number), p.size && tr("m.size_n", { size: p.size }), p.qty > 1 && pairs(p.qty), p.discount > 0 && `${tr("kit.discount")} ${formatMoney(p.discount)}`]), value: formatMoney(p.kind === "return" ? -p.amount : p.amount), icon: p.kind === "return" ? "undo" : "sales" }, href: env.can("sales.receipts.view") ? `#/sales/checks/${p.check_id}` : undefined }))} />,
        },
        {
          key: "consent",
          title: tr("customers.consent"),
          body: (
            <>
              <p>{tr(d.source === "link" ? "customers.consent_link" : "customers.consent_qr", { at: formatDateTime(c.registered_at), version: rulesVersion(d.rules_version) })}</p>
              <p>{tr(c.marketing ? "customers.marketing_yes" : "customers.marketing_no")}</p>
            </>
          ),
        },
        {
          key: "history",
          title: tr("common.history"),
          bare: true,
          body: (
            <Rows
              empty={tr("m.empty_list")}
              rows={d.history.map((h, i) => {
                const e = customerEvent(h);
                return { key: `${h.at}${i}`, row: { title: e.action, sub: dots([formatDateTime(h.at), e.author, confirmed(e.confirmed), e.note === "—" ? null : e.note]) } };
              })}
            />
          ),
        },
      ],
      share: "partners/customers",
      edit: env.can("sales.customers.edit"),
      actions: [
        ...(c.phone ? [call(c.phone), write(c.phone, env)] : []),
        ...(env.can("sales.customers.delete") ? [{ icon: "trash" as const, label: tr("customers.erase"), danger: true, onClick: () => act(env, "partners/customers", c.id, "trash", gone) }] : []),
      ],
    };
  },
);

/* Поставщик */
const Supplier = card<{ r: SupplierRow; docs: DocumentSummary[] }>(
  async (env, id) => {
    const [list, docs] = await Promise.all([
      api.supplierList(env.session),
      api.documents(env.session, "receipts", { supplier_id: id }).then(
        (d) => d.rows,
        () => [],
      ),
    ]);
    const r = list.rows.find((x) => x.supplier.id === id);
    if (!r) throw new RequestError(404, "not_found", tr("kit.nothing_found"));
    return { r, docs };
  },
  ({ r, docs }, env, _, __, gone) => {
    const s = r.supplier;
    const manage = env.can("stock.suppliers.manage");
    return {
      kind: tr("common.supplier"),
      edit: manage,
      title: s.name,
      sections: [
        {
          key: "main",
          title: tr("m.contacts"),
          body: (
            <Facts
              items={facts([
                [tr("m.contact_person"), s.contact_name],
                [tr("suppliers.phone"), s.phone && formatPhone(s.phone)],
                ["WhatsApp", s.whatsapp && formatPhone(s.whatsapp)],
                [tr("suppliers.city"), s.city],
                [tr("common.address"), s.address],
                [tr("common.bin_iin"), s.tax_id],
                [tr("m.payment_delay"), s.payment_delay_days === null ? null : tr("m.days_n", { n: s.payment_delay_days })],
                [tr("m.delivery_terms"), s.delivery_terms],
              ])}
            />
          ),
        },
        {
          key: "goods",
          title: tr("m.purchases"),
          body: (
            <>
              <Facts items={facts([[tr("suppliers.receipts_qty"), String(r.receipts)], [tr("suppliers.last_receipt"), r.last_receipt ? dmy(r.last_receipt.slice(0, 10)) : "—"], [tr("m.year_cost"), r.year_cost === null ? null : formatMoney(r.year_cost)], [tr("m.in_stock"), pairs(r.stock_qty)], [tr("m.sold_part"), r.sold_percent === null ? null : `${r.sold_percent} %`]])} />
              <Line title={tr("common.receipts")} onClick={() => go(`#/stock/receipts?supplier=${s.id}`)} />
              <Line title={tr("common.goods")} onClick={() => go(`#/stock/products?supplier=${s.id}`)} />
            </>
          ),
        },
        {
          key: "receipts",
          title: tr("common.receipts"),
          bare: true,
          body: (
            <Rows
              empty={tr("common.no_records")}
              rows={docs.map((d) => ({
                key: d.id,
                row: { title: d.number === null ? tr("kit.draft") : `№ ${noText(d.number)}`, sub: dots([dmy(d.doc_date), unitsText(env.units, d.qty_units), namesCell(d.items)]), value: r.year_cost !== null && d.total_cost !== null ? formatMoney(d.total_cost) : undefined, tag: d.status === "posted" ? { text: KINDS.receipts.posted, tone: "ok" } : { text: tr("kit.draft"), tone: "warn" }, icon: "stock" },
                href: `#/stock/receipts/${d.id}`,
              }))}
            />
          ),
        },
      ],
      actions: [...(s.phone ? [call(s.phone)] : []), ...(s.whatsapp || s.phone ? [write(s.whatsapp ?? s.phone ?? "", env)] : []),
        ...(manage ? [{ icon: "trash" as const, label: tr("suppliers.delete"), danger: true, disabled: r.receipts > 0, title: r.receipts > 0 ? tr("suppliers.cannot_delete_text", { receipts: r.receipts }) : undefined, onClick: () => removeSupplier(env, r, gone) }] : []),
      ],
    };
  },
);

/* Место хранения */
const Place = card<{ row: PlaceRow; goods: PlaceGoods[] }>(
  async (env, id) => {
    const [list, unused, goods] = await Promise.all([api.placeList(env.session), api.placeList(env.session, { goods: "unused" }), api.placeGoods(env.session, id)]);
    const row = [...list.rows, ...unused.rows].find((r) => r.place.id === id);
    if (!row) throw new RequestError(404, "not_found", tr("kit.nothing_found"));
    return { row, goods };
  },
  ({ row, goods }, env, _, __, gone) => ({
    kind: row.zone_name,
    share: (close) => <PrintRows job={{ title: tr("places.place_code", { code: row.place.code }), sub: row.zone_name, rows: goods.map((g) => ({ title: g.name, sub: dots([g.article, g.sizes.join(", ")]), value: pairs(g.qty) })), labels: { kind: "places", places: [row.place] } }} onClose={close} />,
    edit: env.can("stock.places.manage"),
    actions: env.can("stock.places.manage") && !row.place.disabled ? [{ icon: "trash", label: tr("places.remove_place"), short: tr("m.remove"), danger: true, disabled: row.qty > 0, title: row.qty > 0 ? tr("places.move_goods_first") : undefined, onClick: () => removePlace(env, row, gone) }] : [],
    photos: "place",
    title: row.place.code,
    sections: [
      { key: "goods", title: tr("m.goods_n", { n: goods.length }), bare: true, body: <Rows empty={tr("places.empty")} rows={goods.map((g) => ({ key: g.product_id, row: { title: g.name, sub: dots([g.article, g.sizes.join(", ")]), tag: { text: pairs(g.qty), tone: "mute" as const }, photo: null }, href: `#/stock/products/${g.product_id}` }))} /> },
      {
        key: "main",
        title: tr("m.main_data"),
        body: (
          <Facts
            items={facts([
              [tr("places.zone"), row.zone_name],
              [tr("m.description"), row.place.description],
              [tr("kit.quantity"), pairs(row.qty)],
              [tr("m.stock_sum"), formatMoney(row.amount)],
              [tr("m.last_count"), row.place.last_counted_at ? dmy(row.place.last_counted_at.slice(0, 10)) : tr("places.never")],
            ])}
          />
        ),
      },
    ],
  }),
);

/* Расход */
const Expense = card<ExpenseView>(
  (env, id) => api.expense(env.session, id),
  ({ row: e, locked, history }, env, _, __, gone) => {
    const items = facts([
              [tr("money.paid_from"), e.method && methodText(e.method)],
              [tr("m.month"), monthTitle(e.month)],
              [tr("common.receipt"), e.receipt && `№ ${noText(e.receipt.number)}`],
              [tr("pages.author"), e.author],
              [tr("common.comment"), e.comment],
              [tr("m.locked"), locked],
            ]);
    return {
    share: (close) => <PrintRows job={{ title: e.category, sub: tr("m.expense"), rows: [], table: factsTable([{ label: tr("kit.sum"), value: formatMoney(-e.amount) }, { label: tr("common.date"), value: dmy(e.date) }, ...items]) }} onClose={close} />,
    doc: true,
    kind: tr("m.expense"),
    // Списание и изъятие правят там, где они созданы.
    edit: (e.source === "manual" || e.source === "payroll") && (locked ?? true),
    actions: e.source === "manual" || e.source === "payroll" ? [{ icon: "trash", label: tr("common.delete"), danger: true, disabled: Boolean(locked), title: locked ?? undefined, onClick: () => void removeExpense(env, e.id, gone) }] : [],
    title: e.category,
    top: (
      <div className="m-price">
        <b>{formatMoney(-e.amount)}</b>
        <Tag>{dmy(e.date)}</Tag>
      </div>
    ),
    sections: [
      {
        key: "main",
        title: tr("m.main_data"),
        body: (
          <>
          <Facts
            items={items}
          />
          {e.photo_id && <span className="m-label m-gap">{tr("money.receipt_photo")}</span>}
          <Shots ids={e.photo_id ? [e.photo_id] : []} title={tr("money.receipt_photo")} />
          </>
        ),
      },
      { key: "history", title: tr("common.history"), bare: true, body: <Rows empty={tr("m.empty_list")} rows={history.map((h, i) => ({ key: `${h.at}${i}`, row: { title: ACTION_TEXT[h.action] ?? h.action, sub: dots([formatDateTime(h.at), h.author]) } }))} /> },
    ],
  };
  },
);

export const CARDS: Record<string, ComponentType<CardProps> | undefined> = {
  "sales/history": Operation,
  "stock/history": Operation,
  "money/history": Operation,
  "staff/history": Operation,
  "settings/history": Operation,
  "stock/products": Product,
  "stock/receipts": Doc,
  "stock/writeoffs": Doc,
  "stock/revaluations": Doc,
  "partners/suppliers": Supplier,
  "stock/places": Place,
  "sales/checks": Check,
  "partners/customers": Customer,
  "money/cash": Shift,
  "money/expenses": Expense,
  "staff/timesheet": Payroll,
};
