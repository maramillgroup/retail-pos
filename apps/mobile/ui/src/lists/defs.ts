import { DOC_STATUS, dmy, fold, formatMoney, formatPhone, parseMoney, plural, todayIso } from "@retail/ui-kit";
import { api, type Customer, type CustomerList, type DocKind, type DocumentList, type DocumentSummary, type Employee, type EmployeeList, type ExpenseList, type ExpenseRow, type InventoryList, type InventoryRow, type OrderRow, type PlaceList, type PlaceRow, type ProductList, type ProductRow, type PromoRow, type ReceiptList, type ReceiptRow, type References, type ShiftList, type ShiftRowView, type SupplierList, type SupplierRow, type SupplierView } from "@desktop/api/client";
import { loadRest, type Portion } from "@desktop/api/portions";
import { noText } from "@desktop/app/docNumber";
import { MONTHS } from "@desktop/modules/money/Shifts";
import { METHODS, methodText } from "@desktop/modules/money/methods";
import { labelsOfDocs, labelsOfSkus } from "@desktop/modules/print/model";
import { customerName } from "@desktop/modules/sales/customerModel";
import { receiptNo, receiptTime } from "@desktop/modules/sales/Receipts";
import * as orders from "@desktop/modules/sales/orders/model";
import * as promos from "@desktop/modules/sales/promos/model";
import { findStaff, fullName, nowText } from "@desktop/modules/staff/model";
import { openDraftOf } from "@desktop/modules/stock/drafts";
import { KIND_TEXT, STATUS_PILL, rowStatus, STATUS_TEXT as INV_STATUS } from "@desktop/modules/stock/inventory/text";
import { GENDERS, KINDS, SEASONS, namesCell, qtyText, unitsText } from "@desktop/modules/stock/kinds";
import { reasonCell, reasonTitle } from "@desktop/modules/stock/pages/WriteoffList";
import { failText, type Env } from "../app/env";
import { go } from "../app/nav";
import { tr, trForms } from "../i18n";
import type { ActionItem, Tone } from "../ui/parts";
import { payroll } from "../staff/payroll";
import type { Filters, ListDef } from "./ListScreen";

/** Списки программы: что загрузить и как показать строку. Права, отбор и суммы — на сервере, те же, что на компьютере. */

const dots = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const PAIRS = trForms("common.pair_forms");
const pairs = (n: number) => `${n} ${plural(n, PAIRS)}`;
const pairsList = (list: { id: string; name: string }[] | undefined) => (list ?? []).map((x): [string, string] => [x.id, x.name]);

/** Список целиком: сервер отдаёт длинный порциями (замечание 1012). */
const whole = async <L extends Portion>(ask: (offset: number) => Promise<L>) => loadRest(await ask(0), ask, () => true);

/** Справочники меняются редко: один запрос на вход, а не на каждый список. */
function once<T>(load: (session: string) => Promise<T>) {
  let kept: { session: string; value: Promise<T> } | null = null;
  return (session: string) => {
    if (kept?.session !== session) {
      const value = load(session);
      kept = { session, value };
      value.catch(() => (kept = null));
    }
    return kept?.value ?? load(session);
  };
}
const suppliersOf = once((s) => api.suppliers(s).catch((): SupplierView[] => []));
const refsOf = once((s) => api.references(s));

const thisMonth = (): Filters => ({ from: `${todayIso().slice(0, 8)}01`, to: todayIso() });
const period = { key: "period", label: tr("common.period"), period: true };
const DOC: [string, string][] = [
  ["draft", tr("kit.draft")],
  ["posted", DOC_STATUS.posted],
];
const say = (env: Env, e: unknown, text: string) => {
  const t = failText(env, e, text);
  if (t) env.toast(t);
};
const create = (key: string, label: string, run: () => void): ActionItem => ({ key, label, icon: "plusBold", run });
const byText = (a: string, b: string) => a.localeCompare(b, "ru");
const byDate = { key: "", label: tr("m.new_first"), by: () => 0 };

/* Товары */
type Goods = { list: ProductList; refs: References; suppliers: SupplierView[] };
const products: ListDef<Goods, ProductRow> = {
  key: "products",
  photos: "products",
  icon: "stock",
  load: async (env, f, q) => {
    const [list, refs, suppliers] = await Promise.all([
      api.productList(env.session, {
        q: q || null,
        stock: f.stock || null,
        category_id: f.category?.startsWith("c:") ? f.category.slice(2) : null,
        type_id: f.category?.startsWith("t:") ? f.category.slice(2) : null,
        season: f.season || null,
        gender: f.gender || null,
        size: f.size || null,
        supplier_id: f.supplier || null,
        price_from: parseMoney(f.priceFrom ?? ""),
        price_to: parseMoney(f.priceTo ?? ""),
        idle_days: f.idle ? Number(f.idle) : null,
      }),
      refsOf(env.session),
      suppliersOf(env.session),
    ]);
    return { list, refs, suppliers };
  },
  rows: (d) => d.list.rows,
  id: (p) => p.product_id,
  view: (p, env) => ({
    title: p.name,
    sub: dots([p.article, p.sizes.filter((s) => s.qty > 0 && s.label).map((s) => (s.qty > 1 ? `${s.label}×${s.qty}` : s.label)).join(", ")]),
    value: formatMoney(p.price),
    tag: { text: p.qty > 0 ? qtyText(env.units, p.qty, p.unit_code) : tr("products.out_of_stock"), tone: p.qty === 0 ? "mute" : p.qty <= 2 ? "warn" : "ok" },
    photo: p.photo_file_id,
  }),
  href: (p) => `#/stock/products/${p.product_id}`,
  initial: () => ({ stock: "in" }),
  filters: [
    { key: "stock", label: tr("products.availability"), options: () => [["in", tr("products.in_stock")], ["low", tr("products.running_out")], ["out", tr("products.out_of_stock")]] },
    { key: "category", label: tr("common.category"), options: (d) => (d?.refs.categories ?? []).flatMap((c): [string, string][] => [[`c:${c.id}`, c.name], ...c.types.map((t): [string, string] => [`t:${t.id}`, `${c.name} · ${t.name}`])]) },
    { key: "gender", label: tr("common.gender"), options: () => GENDERS },
    { key: "season", label: tr("common.season"), options: () => SEASONS },
    { key: "size", label: tr("kit.size"), options: (d) => (d?.list.sizes ?? []).map((s): [string, string] => [s, s]) },
    { key: "supplier", label: tr("common.supplier"), options: (d) => pairsList(d?.suppliers) },
    { key: "priceFrom", label: tr("m.price_from"), money: true },
    { key: "priceTo", label: tr("m.price_to"), money: true },
    { key: "idle", label: tr("products.no_sales"), options: () => [["30", tr("products.idle_30")], ["60", tr("products.idle_60")], ["90", tr("products.idle_90")]] },
  ],
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(a.name, b.name) },
    { key: "price", label: tr("m.price_up"), by: (a, b) => a.price - b.price },
    { key: "price_down", label: tr("m.price_down"), by: (a, b) => b.price - a.price },
    { key: "qty", label: tr("m.qty_down"), by: (a, b) => b.qty - a.qty },
  ],
  print: (rows, env) => ({ title: tr("common.goods"), rows: rows.map((r) => products.view(r, env)), labels: { kind: "goods", byDoc: false, load: () => labelsOfSkus(env.session, rows.flatMap((r) => r.sizes.filter((s) => s.qty > 0).map((s) => s.sku_id))) } }),
};

/* Приёмка, списание, переоценка */
type Docs = { list: DocumentList; refs: References; suppliers: SupplierView[] };
const DOC_TITLE: Record<DocKind, (d: DocumentSummary) => string> = {
  receipts: (d) => d.supplier_name ?? tr("m.no_supplier"),
  writeoffs: (d) => reasonCell(d),
  revaluations: (d) => reasonCell(d),
};
const signed = (n: number) => formatMoney(n, true);

async function newDocument(env: Env, kind: DocKind) {
  try {
    const id =
      (await openDraftOf(env.session, kind, env.me.user_id)) ??
      (await api.createDocument(env.session, kind, { version: null, doc_date: todayIso(), supplier_id: null, supplier_doc_no: null, supplier_doc_date: null, reason_id: null, comment: null, lines: [] })).id;
    go(`#/stock/${kind}/${id}`);
  } catch (e) {
    say(env, e, tr("common.save_failed"));
  }
}

function documents(kind: DocKind): ListDef<Docs, DocumentSummary> {
  const info = KINDS[kind];
  const money = (d: DocumentSummary) => (kind === "receipts" ? (d.total_cost ?? d.total_sale) : kind === "revaluations" ? (d.total_sale_new ?? d.total_sale) - d.total_sale : (d.total_cost ?? d.total_sale));
  const def: ListDef<Docs, DocumentSummary> = {
    key: kind,
    icon: "stock",
    load: async (env, f, q) => {
      const [list, refs, suppliers] = await Promise.all([
        whole((offset) => api.documents(env.session, kind, { q: q || null, from: f.from || null, to: f.to || null, status: f.status || null, supplier_id: f.supplier || null, author_id: f.author || null, labels: f.labels || null, source: f.source || null, reason_id: f.reason || null, photos: f.photos || null, offset })),
        refsOf(env.session),
        suppliersOf(env.session),
      ]);
      return { list, refs, suppliers };
    },
    rows: (d) => d.list.rows,
    id: (d) => d.id,
    view: (d, env) => ({
      title: d.number === null ? tr("kit.draft") : `№ ${noText(d.number)}`,
      sub: dots([dmy(d.doc_date).slice(0, 5), unitsText(env.units, d.qty_units), DOC_TITLE[kind](d), namesCell(d.items)].filter((x) => x !== "—")),
      value: kind === "revaluations" ? signed(money(d)) : formatMoney(money(d)),
      tag: d.status === "posted" ? { text: DOC_STATUS.posted, tone: "ok" } : { text: tr("kit.draft"), tone: "warn" },
      icon: kind === "receipts" ? "stock" : kind === "writeoffs" ? "trash" : "tag",
    }),
    href: (d) => `#/stock/${kind}/${d.id}`,
    initial: thisMonth,
    filters: [
      period,
      { key: "status", label: tr("kit.status"), options: () => DOC },
      ...(kind === "receipts" ? [] : [{ key: "reason", label: tr("kit.reason"), options: (d: Docs | null) => (d?.refs.reasons ?? []).filter((r) => r.operation === info.docType).map((r): [string, string] => [r.id, reasonTitle(r.name)]) }]),
      { key: "supplier", label: tr("common.supplier"), options: (d) => pairsList(d?.suppliers) },
      { key: "author", label: tr("pages.author"), options: (d) => pairsList(d?.list.authors) },
      ...(kind === "receipts"
        ? [
            { key: "labels", label: tr("common.labels"), options: (): [string, string][] => [["printed", tr("pages.printed")], ["not_printed", tr("pages.not_printed")]] },
            { key: "source", label: tr("pages.input_method"), options: (): [string, string][] => [["manual", tr("pages.manual")], ["excel", tr("common.from_excel")], ["photo_ai", tr("pages.from_photo")]] },
          ]
        : []),
      ...(kind === "writeoffs" ? [{ key: "photos", label: tr("pages.with_photo"), options: (): [string, string][] => [["with", tr("pages.with_photo")], ["without", tr("pages.without_photo")]] }] : []),
    ],
    sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.created_at, b.created_at) }, { key: "sum", label: tr("m.sum_down"), by: (a, b) => Math.abs(money(b)) - Math.abs(money(a)) }],
    printable: (d) => d.status === "posted",
    print: (rows, env) => {
      const posted = rows.filter((r) => r.status === "posted").map((r) => r.id);
      return { title: info.tab, rows: rows.map((r) => def.view(r, env)), labels: kind !== "writeoffs" && posted.length ? { kind: "goods", byDoc: true, load: () => labelsOfDocs(env.session, posted) } : undefined };
    },
    plus: (env) => (env.can(info.draft) ? [create("new", info.newLabel, () => void newDocument(env, kind))] : []),
  };
  return def;
}

/* Инвентаризация */
const inventory: ListDef<InventoryList, InventoryRow> = {
  key: "inventory",
  icon: "checkCircle",
  load: (env, f, q) =>
    api.inventories(env.session, { q: q || null, from: f.from || null, to: f.to || null, kind: f.kind || null, status: (f.status === "reviews" ? "posted" : f.status) || null, diff: f.diff || null, location_id: f.place || null, user_id: f.user || null }),
  rows: (d) => d.rows,
  id: (r) => r.id,
  view: (r, env) => ({
    title: `№ ${noText(r.number)}`,
    sub: dots([dmy(r.created_at.slice(0, 10)).slice(0, 5), KIND_TEXT[r.kind], r.places, unitsText(env.units, r.qty), r.author]),
    value: r.shortage ? `−${formatMoney(Math.abs(r.shortage))}` : undefined,
    tag: { text: rowStatus(r), tone: STATUS_PILL[r.status] ?? "mute" },
    icon: "checkCircle",
  }),
  href: (r) => `#/stock/inventory/${r.id}`,
  filters: [
    period,
    { key: "kind", label: tr("inventory.kind"), options: () => [["full", KIND_TEXT.full ?? ""], ["partial", KIND_TEXT.partial ?? ""]] },
    { key: "status", label: tr("kit.status"), options: () => [...["counting", "review", "posted", "draft"].map((s): [string, string] => [s, INV_STATUS[s] ?? s]), ["reviews", tr("inventory.reviews")]] },
    { key: "diff", label: tr("inventory.diffs"), options: () => [["shortage", tr("inventory.has_shortage")], ["surplus", tr("inventory.has_surplus")], ["regrade", tr("inventory.has_regrade")], ["none", tr("inventory.no_diffs")]] },
    { key: "place", label: tr("common.place"), options: (d) => (d?.places ?? []).map((p): [string, string] => [p.id, p.code]) },
    { key: "user", label: tr("inventory.who"), options: (d) => pairsList(d?.authors) },
  ],
  sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.created_at, b.created_at) }],
  plus: (env) => (env.can("stock.inventory.post") ? [create("new", tr("inventory.start"), () => go("#/stock/inventory?new=1"))] : []),
};

/* Места хранения */
const places: ListDef<PlaceList, PlaceRow> = {
  key: "places",
  icon: "stock",
  load: (env, f, q) => api.placeList(env.session, { q: q || null, zone_id: f.zone || null, goods: f.goods || null, counted: f.counted || null }),
  rows: (d) => d.rows,
  id: (r) => r.place.id,
  group: (r) => r.zone_name,
  view: (r) => ({
    title: r.place.code,
    sub: dots([r.place.description, r.place.last_counted_at ? tr("m.counted_on", { date: dmy(r.place.last_counted_at.slice(0, 10)) }) : tr("places.never")]),
    value: formatMoney(r.amount),
    tag: { text: r.qty ? pairs(r.qty) : tr("places.empty"), tone: r.qty ? "ok" : "mute" },
    icon: "stock",
  }),
  href: (r) => `#/stock/places/${r.place.id}`,
  filters: [
    { key: "zone", label: tr("places.zone"), options: (d) => [...new Map((d?.rows ?? []).map((r): [string, string] => [r.zone_id, r.zone_name]))] },
    { key: "goods", label: tr("places.goods_at_place"), options: () => [["with", tr("places.with_goods")], ["empty", tr("places.empty")], ["unused", tr("places.unused")]] },
    { key: "counted", label: tr("common.inventory"), options: () => [["stale", tr("places.not_checked_30")], ["never", tr("places.never")]] },
  ],
  plus: (env) => (env.can("stock.places.manage") ? [create("rack", tr("m.new_rack"), () => go("#/stock/places?new=rack")), create("place", tr("m.new_place"), () => go("#/stock/places?new=place"))] : []),
};

/* Поставщики */
const suppliers: ListDef<SupplierList, SupplierRow> = {
  key: "suppliers",
  icon: "user",
  load: (env, f, q) => api.supplierList(env.session, { q: q || null, city: f.city || null, receipts: f.receipts || null }),
  rows: (d) => d.rows,
  id: (r) => r.supplier.id,
  view: (r) => ({
    title: r.supplier.name,
    sub: dots([r.supplier.city, r.supplier.phone && formatPhone(r.supplier.phone), r.last_receipt && tr("m.last_receipt", { date: dmy(r.last_receipt.slice(0, 10)) })]),
    value: r.year_cost === null ? undefined : formatMoney(r.year_cost),
    tag: r.sold_percent === null ? undefined : { text: tr("m.sold_percent", { n: r.sold_percent }), tone: "mute" },
    person: true,
  }),
  href: (r) => `#/stock/suppliers/${r.supplier.id}`,
  filters: [
    { key: "city", label: tr("suppliers.city"), options: (d) => (d?.cities ?? []).map((c): [string, string] => [c, c]) },
    { key: "receipts", label: tr("common.receipts"), options: () => [["year", tr("suppliers.had_year")], ["none", tr("suppliers.none_year")]] },
  ],
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(a.supplier.name, b.supplier.name) },
    { key: "cost", label: tr("m.sum_down"), by: (a, b) => (b.year_cost ?? 0) - (a.year_cost ?? 0) },
  ],
  plus: (env) => (env.can("stock.suppliers.manage") ? [create("new", tr("m.new_supplier"), () => go("#/stock/suppliers?new=1"))] : []),
};

/* Чеки */
const PAY: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") };
const checks: ListDef<ReceiptList, ReceiptRow> = {
  key: "checks",
  icon: "sales",
  load: (env, f, q) => whole((offset) => api.receipts(env.session, { days: f.days ? Number(f.days) : 0, kind: f.kind || null, seller: f.seller || null, pay: f.pay || null, q: q || null, offset })),
  rows: (d) => d.rows,
  id: (r) => r.id,
  view: (r) => ({
    title: receiptNo(r.kind, r.number),
    sub: dots([receiptTime(r.at), r.seller, namesCell(r.items)]),
    value: formatMoney(r.kind === "return" ? -r.total : r.total),
    tag: r.kind === "return" ? { text: tr("common.return"), tone: "warn" } : { text: PAY[r.pay] ?? r.pay, tone: "mute" },
    icon: r.kind === "return" ? "undo" : "sales",
  }),
  href: (r) => `#/sales/checks/${r.id}`,
  initial: () => ({ days: "30" }),
  filters: [
    { key: "days", label: tr("common.period"), options: () => [["1", tr("kit.today")], ["2", tr("sales.last_2_days")], ["7", tr("common.days_7")], ["30", tr("common.days_30")], ["90", tr("common.days_90")]] },
    { key: "kind", label: tr("common.type"), options: () => [["sale", tr("common.sales")], ["return", tr("common.returns")]] },
    { key: "seller", label: tr("common.seller"), options: (d) => (d?.sellers ?? []).map((s): [string, string] => [s.user_id, s.name]) },
    { key: "pay", label: tr("common.payment"), options: () => Object.entries(PAY) },
  ],
  sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.at, b.at) }, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total }],
};

/* Акции */
const promoList: ListDef<PromoRow[], PromoRow> = {
  key: "promos",
  icon: "percent",
  load: (env) => api.promos(env.session),
  rows: (d) => d,
  id: (p) => p.id,
  match: (p, q) => fold(p.name).includes(q),
  keep: (p, f) => promos.matches(p, { status: f.status ?? "", kind: f.kind ?? "", from: f.from ?? "", to: f.to ?? "" }, ""),
  view: (p) => ({ title: p.name, sub: dots([promos.kindText(p.kind), promos.periodText(p)]), value: promos.discountText(p), tag: { text: promos.statusText(p.status), tone: promos.statusTone(p.status) }, icon: "percent" }),
  href: (p) => `#/sales/promos/${p.id}`,
  initial: () => ({ status: "live" }),
  filters: [period, { key: "status", label: tr("promos.status"), options: () => [["live", tr("promos.live")], ...promos.STATUSES] }, { key: "kind", label: tr("common.type"), options: () => promos.PROMO_KINDS.map(([k, t]): [string, string] => [k, t]) }],
  plus: () => [create("new", tr("m.new_promo"), () => go("#/sales/promos?new=1"))],
};

/* Покупатели */
const customers: ListDef<CustomerList, Customer> = {
  key: "customers",
  icon: "user",
  load: (env, f, q) =>
    api.customers(env.session, { q: q || null, from: f.from || null, to: f.to || null, birthday: f.birthday || null, purchases: f.purchases || null, idle_months: f.idle ? Number(f.idle) : null, birthday_discount: f.discount || null, marketing: f.marketing || null, size: f.size || null }),
  rows: (d) => d.rows,
  id: (c) => c.id,
  view: (c) => ({
    title: customerName(c),
    sub: dots([formatPhone(c.phone), c.last_purchase_at && dmy(c.last_purchase_at.slice(0, 10))]),
    value: formatMoney(c.total),
    tag: c.birthday_soon ? { text: tr("customers.birthday"), tone: "info" } : { text: tr("m.purchases_n", { n: c.purchases }), tone: "mute" },
    person: true,
  }),
  href: (c) => `#/sales/customers/${c.id}`,
  filters: [
    period,
    { key: "birthday", label: tr("customers.birthday"), options: () => [["week", tr("customers.next_7_days")], ["month", tr("customers.this_month")]] },
    { key: "purchases", label: tr("customers.purchases_list"), options: () => [["yes", tr("customers.has_purchases")], ["no", tr("customers.no_purchases")]] },
    { key: "idle", label: tr("customers.idle"), options: () => [["6", tr("customers.idle_6")], ["12", tr("customers.idle_12")], ["24", tr("customers.idle_24")], ["36", tr("customers.idle_36")]] },
    { key: "discount", label: tr("customers.birthday_discount"), options: () => [["yes", tr("customers.received_this_year")], ["no", tr("customers.not_received_this_year")]] },
    { key: "marketing", label: tr("customers.mailing"), options: () => [["yes", tr("customers.agreed")], ["no", tr("customers.not_agreed")]] },
  ],
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(customerName(a), customerName(b)) },
    { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total },
    { key: "last", label: tr("m.last_purchase"), by: (a, b) => byText(b.last_purchase_at ?? "", a.last_purchase_at ?? "") },
  ],
  plus: () => [create("invite", tr("m.invite_customer"), () => go("#/sales/customers?new=1"))],
};

/* Заказы онлайн */
const orderList: ListDef<OrderRow[], OrderRow> = {
  key: "orders",
  icon: "sales",
  load: (env, f, q) => api.orders(env.session, { q: q || null, from: f.from || null, to: f.to || null, status: f.status || null, channel: f.channel || null, paid: f.paid || null }),
  rows: (d) => d,
  id: (o) => o.id,
  view: (o) => ({
    title: orders.orderNo(o.number),
    sub: dots([receiptTime(o.at), orders.contactName(o), orders.goodsText(o.goods)]),
    value: formatMoney(o.total),
    tag: { text: orders.statusText(o.status), tone: orders.statusTone(o.status) as Tone },
    icon: "sales",
  }),
  href: (o) => `#/sales/orders/${o.id}`,
  initial: () => ({ status: "active" }),
  filters: [
    period,
    { key: "status", label: tr("orders.status"), options: () => [["active", tr("orders.active")], ...orders.STATUSES] },
    { key: "channel", label: tr("sales.channel"), options: () => orders.CHANNELS },
    { key: "paid", label: tr("orders.payment"), options: () => [["yes", tr("orders.payment_paid")], ["no", tr("orders.payment_unpaid")], ["returned", tr("orders.with_return")]] },
  ],
  sorts: [byDate, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total }],
  plus: () => [create("new", tr("orders.new"), () => go("#/sales/orders?new=1"))],
};

/* Смены */
const monthName = (m: string) => {
  const name = MONTHS[Number(m.slice(5)) - 1] ?? "";
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${m.slice(0, 4)}`;
};
const lastMonths = (): [string, string][] => {
  const now = new Date();
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    return [m, monthName(m)];
  });
};
const shifts: ListDef<ShiftList, ShiftRowView> = {
  key: "shifts",
  icon: "pos",
  load: (env, f, q) => api.shifts(env.session, { month: f.month || null, q: q || null }),
  rows: (d) => d.rows,
  id: (s) => s.id,
  view: (s) => ({
    title: `№ ${noText(s.number)}`,
    sub: dots([receiptTime(s.opened_at), s.staff.join(", ")]),
    value: formatMoney(s.revenue),
    tag: s.closed_at === null ? { text: tr("m.is_open"), tone: "warn" } : s.cash_diff ? { text: `${s.cash_diff > 0 ? "+" : "−"}${formatMoney(Math.abs(s.cash_diff))}`, tone: "bad" } : { text: tr("m.is_closed"), tone: "ok" },
    icon: "pos",
  }),
  href: (s) => `#/money/shifts/${s.id}`,
  initial: () => ({ month: todayIso().slice(0, 7) }),
  filters: [{ key: "month", label: tr("m.month"), options: lastMonths }],
  sorts: [byDate, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.revenue - a.revenue }],
};

/* Расходы */
const expenses: ListDef<ExpenseList, ExpenseRow> = {
  key: "expenses",
  icon: "money",
  load: (env, f, q) => api.expenses(env.session, { from: f.from, to: f.to, category: f.category, method: f.method, q }),
  rows: (d) => d.rows,
  id: (e) => e.id,
  view: (e) => ({ title: e.category, sub: dots([dmy(e.date).slice(0, 5), e.comment, e.author]), value: formatMoney(-e.amount), tag: e.method ? { text: methodText(e.method), tone: "mute" } : undefined, icon: "money" }),
  href: (e) => `#/money/expenses/${e.id}`,
  initial: thisMonth,
  filters: [period, { key: "category", label: tr("money.category"), options: (d) => pairsList(d?.categories) }, { key: "method", label: tr("money.paid_from"), options: () => METHODS }],
  sorts: [byDate, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.amount - a.amount }],
  plus: () => [create("new", tr("m.new_expense"), () => go("#/money/expenses?new=1"))],
};

/* Сотрудники */
const employees: ListDef<EmployeeList, Employee> = {
  key: "employees",
  icon: "staff",
  load: (env) => api.employees(env.session),
  rows: (d) => d.rows,
  id: (e) => e.user_id,
  match: (e, q) => fold(fullName(e)).includes(q) || findStaff([e], q, { role: "", now: "", access: "all" }).length > 0,
  keep: (e, f) => findStaff([e], "", { role: f.role ?? "", now: (f.now ?? "") as "" | "on" | "off", access: f.access === "closed" || f.access === "all" ? f.access : "open" }).length > 0,
  view: (e) => ({ title: fullName(e), sub: dots([e.phone && formatPhone(e.phone), e.position]), value: e.role_name, tag: { text: nowText(e), tone: e.closed_at ? "bad" : e.on_shift ? "ok" : "mute" }, person: true }),
  href: (e) => `#/staff/employees/${e.user_id}`,
  filters: [
    { key: "role", label: tr("common.role"), options: (d) => pairsList(d?.roles) },
    { key: "now", label: tr("common.now"), options: () => [["on", tr("staff.on_shift")], ["off", tr("staff.off_shift")]] },
    { key: "access", label: tr("settings.access"), options: () => [["closed", tr("staff.access_closed")], ["all", tr("m.with_closed")]] },
  ],
  plus: (env) => (env.can("staff.edit") ? [create("new", tr("m.new_employee"), () => go("#/staff/employees?new=1"))] : []),
};

/** Ключ — «раздел/подраздел», как в адресе. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const LISTS: Record<string, ListDef<any, any> | undefined> = {
  "stock/products": products,
  "stock/receipts": documents("receipts"),
  "stock/writeoffs": documents("writeoffs"),
  "stock/revaluations": documents("revaluations"),
  "stock/inventory": inventory,
  "stock/places": places,
  "stock/suppliers": suppliers,
  "sales/checks": checks,
  "sales/promos": promoList,
  "sales/customers": customers,
  "sales/orders": orderList,
  "money/cash": shifts,
  "money/expenses": expenses,
  "staff/employees": employees,
  "staff/timesheet": payroll,
};
