import { useCallback, useEffect, useMemo, type ComponentType } from "react";
import { DOC_STATUS, dmy, formatDateTime, formatMoney, formatPercentBp, formatPhone, openWhatsApp, plural, todayIso } from "@retail/ui-kit";
import { RequestError, api, type CheckView, type CustomerView, type DocumentView, type ExpenseView, type PlaceGoods, type PlaceRow, type ProductScreen, type ShiftDetail, type SupplierRow } from "@desktop/api/client";
import { noText } from "@desktop/app/docNumber";
import { monthTitle } from "@desktop/modules/money/months";
import { methodText } from "@desktop/modules/money/methods";
import { CheckTape, promoText } from "@desktop/modules/pos/CheckTape";
import { useReceiptLook } from "@desktop/modules/pos/receiptLook";
import { hhmm } from "@desktop/modules/pos/time";
import { PrintExport } from "@desktop/modules/print/PrintExport";
import { labelsOfDocs, labelsOfSkus } from "@desktop/modules/print/model";
import { customerEvent, customerName, sizesText } from "@desktop/modules/sales/customerModel";
import { receiptNo } from "@desktop/modules/sales/Receipts";
import { orderNo } from "@desktop/modules/sales/orders/model";
import { DocStepsView } from "@desktop/modules/stock/docSteps";
import { GENDERS, KINDS, KIND_BY_TYPE, SEASONS, freeOf, qtyText, unitsText } from "@desktop/modules/stock/kinds";
import { DocStepsScreen } from "../docs/DocStepsScreen";
import { historyRow } from "../docs/history";
import { ACTION_TEXT } from "@desktop/modules/stock/receipt/ReceiptDoc";
import { useEnv, useLoad, type Env } from "../app/env";
import { go, goBack } from "../app/nav";
import { tr, trForms } from "../i18n";
import { PrintRows } from "../lists/PrintRows";
import { Block, Facts, Failed, Header, Line, Loading, Photo, Tag, type ActionItem, type FactItem } from "../ui/parts";
import { Row, type RowView } from "../ui/Row";
import { card, type CardProps, type CardSection } from "./CardScreen";

const PAIRS = trForms("common.pair_forms");
const pairs = (n: number) => `${n} ${plural(n, PAIRS)}`;
const dots = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const named = (list: [string, string][], key: string) => list.find(([k]) => k === key)?.[1] ?? key;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const facts = (items: ([string, string | null | undefined] | null)[]): FactItem[] => items.flatMap((i) => (i && i[1] ? [{ label: i[0], value: i[1] }] : []));

function Rows({ rows, empty }: { rows: { key: string; row: RowView; href?: string }[]; empty: string }) {
  if (!rows.length)
    return (
      <Block>
        <p className="m-note">{empty}</p>
      </Block>
    );
  return (
    <div className="m-rows">
      {rows.map((r) => (
        <Row key={r.key} row={r.row} onOpen={r.href ? () => go(r.href ?? "") : undefined} />
      ))}
    </div>
  );
}

const call = (phone: string): ActionItem => ({ key: "call", label: tr("m.call"), icon: "user", run: () => window.open(`tel:${phone}`) });
const write = (phone: string, env: Env): ActionItem => ({ key: "whatsapp", label: "WhatsApp", icon: "whatsapp", run: () => void openWhatsApp(phone.replace(/\D/g, ""), "").catch(() => env.toast(tr("m.no_app"))) });

/* Товар. Правят его только в приёмке, здесь — просмотр. */
const Product = card<ProductScreen>(
  (env, id) => api.productScreen(env.session, id),
  (d, env) => {
    const c = d.card;
    const cost = env.can("stock.products.view_cost");
    const skus = d.sizes.filter((s) => s.qty > 0).map((s) => s.sku_id);
    return {
      kind: tr("kit.product"),
      title: c.name,
      share: dots([c.name, c.article, formatMoney(c.sale_price), d.sizes_text]),
      top: (
        <>
          <Photo id={c.photo_ids[0] ?? null} size="large" icon="stock" />
          <div className="m-price">
            <b>{formatMoney(c.sale_price)}</b>
            <Tag tone={d.qty === 0 ? "mute" : d.qty <= 2 ? "warn" : "ok"}>{d.qty > 0 ? tr("m.in_stock_n", { n: qtyText(env.units, d.qty, c.unit_code) }) : tr("products.out_of_stock")}</Tag>
          </div>
        </>
      ),
      sections: [
        {
          key: "sizes",
          title: tr("m.sizes"),
          body: (
            <div className="m-sizes">
              {d.sizes.map((s) => (
                <div key={s.sku_id} data-tone={s.qty === 0 ? "mute" : s.qty <= 2 ? "warn" : undefined}>
                  <b>{s.label ?? "—"}</b>
                  <small>{s.qty === 0 ? tr("m.none") : s.reserved > 0 ? tr("m.free_of", { free: freeOf(s), qty: s.qty }) : qtyText(env.units, s.qty, c.unit_code)}</small>
                </div>
              ))}
            </div>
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
                cost ? [tr("m.last_cost"), d.last_cost === null ? "—" : formatMoney(d.last_cost)] : null,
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
          body: (
            <Rows
              empty={tr("m.empty_list")}
              rows={d.history.map((h, i) => ({
                key: `${h.at}${i}`,
                row: { title: h.document ?? h.title, sub: dots([formatDateTime(h.at), h.document ? h.title : null, h.sizes, h.author, h.comment]), value: h.new_price !== null ? formatMoney(h.new_price) : h.qty === null ? undefined : `${h.qty > 0 ? "+" : ""}${h.qty}` },
                href: h.doc_id && h.doc_type ? hrefOfDoc(h.doc_type, h.doc_id) : undefined,
              }))}
            />
          ),
        },
      ],
      print: (close) => <PrintRows job={{ title: c.name, sub: c.article, rows: d.sizes.map((s) => ({ title: s.label ?? c.name, sub: s.barcode ?? "", value: String(s.qty) })), labels: skus.length ? { kind: "goods", byDoc: false, load: () => labelsOfSkus(env.session, skus) } : undefined }} onClose={close} />,
    };
  },
);

function hrefOfDoc(type: string, id: string): string | undefined {
  const kind = KIND_BY_TYPE[type];
  if (kind) return `#/stock/${kind}/${id}`;
  if (type === "inventory") return `#/stock/inventory/${id}`;
  return type === "sale" || type === "return" ? `#/sales/checks/${id}` : undefined;
}

/* Проведённые приёмка, списание и переоценка; черновик открывается для правки. */
const PostedDoc = card<{ d: DocumentView; history: Awaited<ReturnType<typeof api.history>> }>(
  async (env, id) => {
    const [d, history] = await Promise.all([api.document(env.session, id), api.history(env.session, id)]);
    return { d, history };
  },
  ({ d, history }, env) => {
    const kind = KIND_BY_TYPE[d.doc_type] ?? "receipts";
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
            sub: dots([l.article, lines.map((x) => (x.size_label ? (x.qty > 1 ? `${x.size_label}×${x.qty}` : x.size_label) : null)).filter(Boolean).join(", "), l.reason_text]),
            value: l.new_price !== null ? `${formatMoney(l.sale_price)} → ${formatMoney(l.new_price)}` : amount !== null ? formatMoney(amount) : undefined,
            tag: { text: qtyText(env.units, qty, l.unit_code), tone: "mute" as const },
            photo: l.product_photo_id,
          },
          href: `#/stock/products/${l.product_id}`,
        },
      ];
    });
    return {
      kind: info.title,
      title: `№ ${noText(d.number)}`,
      top: (
        <div className="m-price">
          <b>{sum}</b>
          <Tag tone="ok">{DOC_STATUS.posted}</Tag>
        </div>
      ),
      sections: [
        { key: "goods", title: tr("common.goods"), bare: true, body: <Rows rows={rows} empty={tr("m.empty_list")} /> },
        {
          key: "main",
          title: tr("m.main_data"),
          body: (
            <Facts
              items={facts([
                [tr("common.date"), dmy(d.doc_date)],
                [tr("common.supplier"), d.supplier_name],
                [tr("m.supplier_doc"), dots([d.supplier_doc_no && `№ ${d.supplier_doc_no}`, d.supplier_doc_date && dmy(d.supplier_doc_date)])],
                [tr("kit.qty"), unitsText(env.units, d.qty_units)],
                d.total_cost === null || d.total_sale_new !== null ? null : [tr("m.cost_sum"), formatMoney(d.total_cost)],
                [tr("m.sale_sum"), formatMoney(d.total_sale)],
                d.total_sale_new === null ? null : [tr("m.sale_sum_new"), formatMoney(d.total_sale_new)],
                d.markup_bp === null ? null : [tr("m.markup"), formatPercentBp(d.markup_bp)],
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
      print: (close) => (
        <PrintRows
          job={{ title: `${info.title} № ${noText(d.number)}`, sub: dots([dmy(d.doc_date), d.supplier_name]), rows: rows.map((r) => r.row), labels: kind === "writeoffs" ? undefined : { kind: "goods", byDoc: true, load: () => labelsOfDocs(env.session, [d.id]) } }}
          onClose={close}
        />
      ),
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
  const { data, error, reload } = useLoad(p.id, () => api.document(env.session, p.id));
  // Провели — тот же адрес показывает уже проведённый документ.
  const Posted = useCallback(() => <Refresh run={reload} />, [reload]);
  const steps = useMemo(() => ({ Draft: DocStepsScreen, Posted }), [Posted]);
  if (data) return data.status === "posted" ? <PostedDoc {...p} /> : <DocStepsView.Provider value={steps}>{p.desktop()}</DocStepsView.Provider>;
  return (
    <>
      <Header title="" onBack={() => goBack(p.parent)} />
      {error ? <Failed text={error} onRetry={reload} /> : <Loading />}
    </>
  );
}

/* Чек */
const PAY: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card") };
const CHECK_EVENTS: Record<string, string> = { sale: tr("common.sale"), return: tr("common.return"), copy: tr("pos.print_copy"), fiscal: tr("sales.fiscal_check") };

/** Печать чека и его копии на чековом принтере, в файл или через «Поделиться». */
export function CheckPrint({ check, onClose, onPrinted }: { check: CheckView; onClose: () => void; onPrinted: () => void }) {
  const env = useEnv();
  const [look] = useReceiptLook(env.session);
  const title = `${check.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(check.kind, check.number)}`;
  const file = `${title} ${dmy(todayIso())}`;
  const tape = (copy: boolean) => <CheckTape check={check} store={env.me.store_name} look={look} copy={copy} fiscal={check.fiscal_number ?? ""} />;
  return (
    <PrintExport
      session={env.session}
      storeName={env.me.store_name}
      title={title}
      subtitle={formatDateTime(check.at)}
      forms={[
        { key: "check", title: tr("kit.check"), desc: tr("print.check_desc"), fileName: file, tape: tape(false) },
        { key: "copy", title: tr("print.check_copy"), desc: tr("print.check_copy_desc"), fileName: `${file} ${tr("print.copy_word")}`, tape: tape(true) },
      ]}
      onError={env.toast}
      onPrinted={onPrinted}
      onClose={onClose}
    />
  );
}

const Check = card<CheckView>(
  (env, id) => api.receipt(env.session, id),
  (c, env, reload) => {
    const ret = c.kind === "return";
    const money = (n: number) => formatMoney(ret ? -n : n);
    const returnable = env.can("pos.sell") && !ret && c.lines.some((l) => l.qty > l.returned_qty);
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
                row: { title: l.name, sub: dots([l.size_label && tr("m.size_n", { size: l.size_label }), l.qty > 1 && pairs(l.qty), l.discount > 0 && `${promoText(l) ?? tr("kit.discount")} −${formatMoney(l.discount)}`]), value: money(l.amount), tag: l.returned_qty > 0 ? { text: tr("m.returned_n", { n: l.returned_qty }), tone: "warn" } : undefined, icon: "stock" },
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
              { label: tr("sales.customer"), value: c.customer ? (c.customer.name ?? tr("customers.erased")) : "—", onOpen: c.customer?.name && env.can("sales.customers.view") ? () => go(`#/sales/customers/${c.customer?.id}`) : undefined },
              { label: tr("sales.channel"), value: c.order ? tr("sales.online_order_no", { no: orderNo(c.order.number) }) : tr("sales.store"), onOpen: c.order && env.can("sales.orders.manage") ? () => go(`#/sales/orders/${c.order?.id}`) : undefined },
              { label: tr("common.shift"), value: `№ ${noText(c.shift_number)}`, onOpen: env.can("money.cash.view") ? () => go(`#/money/shifts/${c.shift_id}`) : undefined },
              { label: tr("sales.fiscal_check"), value: c.fiscal_number ?? "—" },
              ...(ret ? [{ label: tr("sales.by_check"), value: c.original_number === null ? "—" : `№ ${noText(c.original_number)}`, onOpen: c.original_check_id ? () => go(`#/sales/checks/${c.original_check_id}`) : undefined }, { label: tr("common.return_reason"), value: c.return_reason ? cap(c.return_reason) : "—" }] : []),
            ]}
          />
        ),
      },
      ...(c.returns.length ? [{ key: "returns", title: tr("common.returns"), bare: true, body: <Rows empty="" rows={c.returns.map((r) => ({ key: r.id, row: { title: receiptNo("return", r.number), sub: formatDateTime(r.at), value: formatMoney(-r.total), icon: "undo" as const }, href: `#/sales/checks/${r.id}` }))} /> }] : []),
      { key: "history", title: tr("common.history"), bare: true, body: <Rows empty={tr("m.empty_list")} rows={c.history.map((e, i) => ({ key: `${e.at}${i}`, row: { title: CHECK_EVENTS[e.action] ?? e.action, sub: dots([formatDateTime(e.at), e.employee, e.comment]) } }))} /> },
    ];
    return {
      kind: ret ? tr("common.return") : tr("kit.check"),
      title: receiptNo(c.kind, c.number),
      full: false,
      share: dots([`${ret ? tr("common.return") : tr("kit.check")} ${receiptNo(c.kind, c.number)}`, formatDateTime(c.at), c.lines.map((l) => dots([l.name, l.size_label])).join("; "), money(c.total)]),
      top: (
        <div className="m-price">
          <b>{money(c.total)}</b>
          <Tag tone={ret ? "warn" : "mute"}>{dots([formatDateTime(c.at), pairs(c.lines.reduce((n, l) => n + l.qty, 0))])}</Tag>
        </div>
      ),
      sections,
      actions: returnable ? [{ key: "return", label: tr("pos.make_return"), icon: "undo", run: () => go(`#/pos/return/${c.id}`) }] : [],
      print: (close) => <CheckPrint check={c} onClose={close} onPrinted={() => void api.receiptPrinted(env.session, c.id).then(reload, () => undefined)} />,
    };
  },
);

/* Смена */
const Shift = card<ShiftDetail>(
  (env, id) => api.shiftDetail(env.session, id),
  (d, env) => {
    const r = d.report;
    const s = r.shift;
    const closed = s.status === "closed";
    const diff = r.cash_diff;
    return {
      kind: tr("common.shift"),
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
                  closed ? [tr("money.z_report"), r.z_sum === null ? tr("money.not_entered") : dots([formatMoney(r.z_sum), d.z_number && `№ ${d.z_number}`])] : null,
                  [tr("money.opened_by"), dots([s.opened_by, hhmm(s.opened_at)])],
                  closed ? [tr("money.closed_by"), dots([d.closed_by, d.closed_at && hhmm(d.closed_at)])] : null,
                ]),
              ]}
            />
          ),
        },
        { key: "cash", title: tr("m.cash_moves"), bare: true, body: <Rows empty={tr("m.empty_list")} rows={d.cash.map((m, i) => ({ key: `${m.at}${i}`, row: { title: m.what, sub: dots([hhmm(m.at), m.who, m.to, m.reason]), value: formatMoney(m.amount, !m.balance) } }))} /> },
        {
          key: "checks",
          title: tr("sales.checks"),
          bare: true,
          body: (
            <Rows
              empty={tr("m.empty_list")}
              rows={d.checks.map((c) => ({
                key: c.id,
                row: { title: receiptNo(c.kind, c.number), sub: dots([hhmm(c.at), c.seller ?? c.cashier, pairs(c.items)]), value: formatMoney(c.kind === "return" ? -c.total : c.total), icon: c.kind === "return" ? "undo" : "sales" },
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
  (d, env) => {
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
          body: <Rows empty={tr("customers.no_purchases")} rows={d.purchases.map((p) => ({ key: p.line_id, row: { title: p.name, sub: dots([dmy(p.at.slice(0, 10)), receiptNo(p.kind, p.number), p.size && tr("m.size_n", { size: p.size })]), value: formatMoney(p.kind === "return" ? -p.amount : p.amount), icon: p.kind === "return" ? "undo" : "sales" }, href: `#/sales/checks/${p.check_id}` }))} />,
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
                return { key: `${h.at}${i}`, row: { title: e.action, sub: dots([formatDateTime(h.at), e.author, e.note === "—" ? null : e.note]) } };
              })}
            />
          ),
        },
      ],
      actions: [call(c.phone), write(c.phone, env)],
    };
  },
);

/* Поставщик */
const Supplier = card<SupplierRow>(
  async (env, id) => {
    const row = (await api.supplierList(env.session)).rows.find((r) => r.supplier.id === id);
    if (!row) throw new RequestError(404, "not_found", tr("kit.nothing_found"));
    return row;
  },
  (r, env) => {
    const s = r.supplier;
    return {
      kind: tr("common.supplier"),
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
              <Facts items={facts([[tr("suppliers.receipts_qty"), String(r.receipts)], [tr("m.year_cost"), r.year_cost === null ? null : formatMoney(r.year_cost)], [tr("m.in_stock"), pairs(r.stock_qty)], [tr("m.sold_part"), r.sold_percent === null ? null : `${r.sold_percent} %`]])} />
              <Line title={tr("common.receipts")} onClick={() => go(`#/stock/receipts?supplier=${s.id}`)} />
              <Line title={tr("common.goods")} onClick={() => go(`#/stock/products?supplier=${s.id}`)} />
            </>
          ),
        },
      ],
      actions: [...(s.phone ? [call(s.phone)] : []), ...(s.whatsapp || s.phone ? [write(s.whatsapp ?? s.phone ?? "", env)] : [])],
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
  ({ row, goods }) => ({
    kind: row.zone_name,
    title: row.place.code,
    sections: [
      { key: "goods", title: tr("m.goods_n", { n: goods.length }), bare: true, body: <Rows empty={tr("places.empty")} rows={goods.map((g) => ({ key: g.product_id, row: { title: g.name, sub: dots([g.article, g.sizes.join(", ")]), tag: { text: pairs(g.qty), tone: "mute" as const }, icon: "stock" as const }, href: `#/stock/products/${g.product_id}` }))} /> },
      {
        key: "main",
        title: tr("m.main_data"),
        body: (
          <Facts
            items={facts([
              [tr("places.zone"), row.zone_name],
              [tr("m.description"), row.place.description],
              [tr("kit.qty"), pairs(row.qty)],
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
  ({ row: e, locked, history }) => ({
    kind: tr("m.expense"),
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
          <Facts
            items={facts([
              [tr("money.paid_from"), e.method && methodText(e.method)],
              [tr("m.month"), monthTitle(e.month)],
              [tr("common.receipt"), e.receipt && `№ ${noText(e.receipt.number)}`],
              [tr("pages.author"), e.author],
              [tr("common.comment"), e.comment],
              [tr("m.locked"), locked],
            ])}
          />
        ),
      },
      { key: "history", title: tr("common.history"), bare: true, body: <Rows empty={tr("m.empty_list")} rows={history.map((h, i) => ({ key: `${h.at}${i}`, row: { title: ACTION_TEXT[h.action] ?? h.action, sub: dots([formatDateTime(h.at), h.author]) } }))} /> },
    ],
  }),
);

export const CARDS: Record<string, ComponentType<CardProps> | undefined> = {
  "stock/products": Product,
  "stock/receipts": Doc,
  "stock/writeoffs": Doc,
  "stock/revaluations": Doc,
  "stock/suppliers": Supplier,
  "stock/places": Place,
  "sales/checks": Check,
  "sales/customers": Customer,
  "money/cash": Shift,
  "money/expenses": Expense,
};
