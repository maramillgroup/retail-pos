import { createElement } from "react";
import { dmy, fold, formatDateTime, formatMoney, formatPercentBp, formatPhone, localDay, plural, signedPercentBp, todayIso } from "@retail/ui-kit";
import { api, type Customer, type CustomerList, type DocKind, type DocumentList, type DocumentSummary, type Employee, type EmployeeList, type ExpenseList, type ExpenseRow, type InventoryList, type InventoryRow, type OrderRow, type PlaceList, type PlaceRow, type ProductList, type ProductRow, type PromoRow, type PromoSales, type ReceiptList, type ReceiptRow, type References, type ShiftList, type ShiftRowView, type SupplierList, type SupplierRow, type SupplierView, type ZoneView } from "@desktop/api/client";
import { loadRest, type Portion } from "@desktop/api/portions";
import { noText } from "@desktop/app/docNumber";
import { mayStart } from "@desktop/app/security";
import { chatHref } from "@desktop/modules/assistant/links";
import { NO_EXPENSE_FILTERS, expenseFilters, expenseQuery, type ExpenseFilters } from "@desktop/modules/money/expenseFilters";
import { SOURCES, documentText, sourceHref } from "@desktop/modules/money/Expenses";
import { hhmm } from "@desktop/modules/pos/time";
import { methodText } from "@desktop/modules/money/methods";
import { monthTitle } from "@desktop/modules/money/months";
import { NO_SHIFT_FILTERS, shiftFilters, shiftQuery, type ShiftFilters } from "@desktop/modules/money/shiftFilters";
import { labelsOfDocs, labelsOfSkus } from "@desktop/modules/print/model";
import { NO_CUSTOMER_FILTERS, customerFilters, customerQuery, type CustomerFilters } from "@desktop/modules/sales/customerFilters";
import { CUSTOMER_FORMS, birthdayText, customerName, sizesText } from "@desktop/modules/sales/customerModel";
import { NO_RECEIPT_FILTERS, receiptFilters, receiptQuery, type ReceiptFilters } from "@desktop/modules/sales/receiptFilters";
import { receiptNo, receiptTime } from "@desktop/modules/sales/Receipts";
import { NO_ORDER_FILTERS, orderFilters, orderQuery, type OrderFilters } from "@desktop/modules/sales/orders/filters";
import * as orders from "@desktop/modules/sales/orders/model";
import * as promos from "@desktop/modules/sales/promos/model";
import { NO_FILTERS, findStaff, fullName, loginText, nowText, staffFilters, type StaffFilters } from "@desktop/modules/staff/model";
import { schemeText } from "@desktop/modules/staff/payModel";
import { deleteDraft } from "@desktop/modules/stock/drafts";
import { NO_INVENTORY_FILTERS, inventoryFilters, inventoryQuery, type InventoryFilters } from "@desktop/modules/stock/inventory/filters";
import { INVENTORY_FORMS, KIND_TEXT, STATUS_PILL, rowStatus, signedMoney } from "@desktop/modules/stock/inventory/text";
import { GENDERS, KINDS, SEASONS, namesCell, qtyText, unitsText } from "@desktop/modules/stock/kinds";
import { placesText } from "@desktop/modules/stock/products/Products";
import { reasonCell } from "@desktop/modules/stock/pages/WriteoffList";
import { NO_DOC_FILTERS, docFilters, docQuery, type DocFilters } from "@desktop/modules/stock/pages/filters";
import { NO_PLACE_FILTERS, placeFilters, placeQuery, type PlaceFilters } from "@desktop/modules/stock/places/filters";
import { NO_PRODUCT_FILTERS, pricesOk, productFilters, productQuery, type ProductFilters } from "@desktop/modules/stock/products/filters";
import { NO_SUPPLIER_FILTERS, supplierFilters, supplierQuery, type SupplierFilters } from "@desktop/modules/stock/suppliers/filters";
import { act, type ActScreen } from "../app/Act";
import { isPlaceLabel, placeOfLabel } from "@desktop/app/scan";
import { type Env } from "../app/env";
import { go } from "../app/nav";
import { tr, trForms } from "../i18n";
import type { ActionItem, Tone } from "../ui/parts";
import { history } from "../history/history";
import { payroll } from "../staff/payroll";
import type { SwipeAction } from "../ui/Row";
import { callAction, removeExpense, removePlace, say, shareCheck, writeTo } from "./actions";
import { dots } from "../cards/rows";
import { rowOf } from "./fields";
import { ExpensesTop, ShiftsTop } from "./tops";
import type { ListDef } from "./ListScreen";

/** Списки программы: что загрузить и как показать строку. Права, отбор и суммы — на сервере, те же, что на компьютере. */

/** Штрихкод коробки — артикул товара: списки ищут по нему. */
const goodsCode = async (code: string, env: Env) => {
  if (isPlaceLabel(code)) return placeOfLabel(code);
  const { article, name } = await api.barcode(env.session, code);
  // Артикул из одних цифр нашёл бы документ с таким номером.
  return /^\d+$/.test(article) ? `${name} ${article}` : article;
};

const PAIRS = trForms("common.pair_forms");
const pairs = (n: number) => `${n} ${plural(n, PAIRS)}`;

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

const create = (key: string, label: string, run: () => void): ActionItem => ({ key, label, icon: "plusBold", run });
const byText = (a: string, b: string) => a.localeCompare(b, "ru");
const COST = "stock.products.view_cost";
const day = (iso: string | null) => (iso ? dmy(localDay(iso)) : "—");
const short = (iso: string) => dmy(iso).slice(0, 5);
const count = (n: number) => String(n || "—");
const DAYS = trForms("common.day_forms");
const GOODS = trForms("common.product_forms");

/** Сдвиг влево: удалить, отменить, вернуть; окно с вопросом, причиной и PIN-кодом — экрана самой записи. */
const cancel = (label: string, run: () => void): SwipeAction => ({ key: "undo", label, icon: "xCircle", tone: "bad", run });
const undo = (env: Env, screen: ActScreen, id: string, icon: "xCircle" | "undo" | "trash", reload: () => void, label = tr("common.revert")): SwipeAction => ({ ...cancel(label, () => act(env, screen, id, icon, reload)), icon: icon === "trash" ? "xCircle" : icon });

const people = (phone: string | null, whatsapp: string | null, env: Env): { right: SwipeAction[]; left: SwipeAction[] } => {
  const to = whatsapp ?? phone;
  return { right: phone ? [callAction(phone)] : [], left: to ? [{ key: "whatsapp", label: "WhatsApp", icon: "whatsapp", tone: "main", run: () => writeTo(to, env) }] : [] };
};

/** Итог строк, которые уже показаны на экране. */
const add = <T,>(rows: T[], of: (r: T) => number) => rows.reduce((n, r) => n + of(r), 0);

const byDate = { key: "", label: tr("m.new_first"), by: () => 0 };

/* Товары */
type Goods = { list: ProductList; refs: References; suppliers: SupplierView[] };
const products: ListDef<Goods, ProductRow, ProductFilters> = {
  key: "products",
  scan: goodsCode,
  photos: "products",
  icon: "stock",
  load: async (env, f, q) => {
    const [list, refs, suppliers] = await Promise.all([api.productList(env.session, productQuery(f, q)), refsOf(env.session), suppliersOf(env.session)]);
    return { list, refs, suppliers };
  },
  rows: (d) => d.list.rows,
  id: (p) => p.product_id,
  view: (p, env) => ({
    title: p.name,
    value: formatMoney(p.price),
    tag: { text: p.qty > 0 ? qtyText(env.units, p.qty, p.unit_code) : tr("products.out_of_stock"), tone: p.qty === 0 ? "mute" : p.qty <= 2 ? "warn" : "ok" },
    photo: p.photo_file_id,
  }),
  name: tr("kit.product"),
  fields: [
    { key: "article", label: tr("common.article"), text: (p) => p.article, sort: (p) => p.article },
    { key: "factory", label: tr("common.factory_article"), off: true, named: true, text: (p) => p.factory_article, sort: (p) => p.factory_article ?? "" },
    { key: "category", label: tr("common.category"), text: (p) => p.category, sort: (p) => p.category },
    { key: "sizes", label: tr("common.sizes_in_stock"), text: (p) => p.sizes.filter((s) => s.qty > 0 && s.label).map((s) => (s.qty > 1 ? `${s.label}×${s.qty}` : s.label)).join(", ") },
    { key: "qty", label: tr("products.stock_left"), at: "tag" },
    { key: "price", label: tr("kit.price"), at: "value" },
    { key: "gender", label: tr("common.gender"), off: true, text: (p) => GENDERS.find(([k]) => k === p.gender)?.[1], sort: (p) => p.gender },
    { key: "season", label: tr("common.season"), off: true, text: (p) => SEASONS.find(([k]) => k === p.season)?.[1] ?? p.season, sort: (p) => p.season },
    { key: "brand", label: tr("common.brand"), off: true, text: (p) => p.brand, sort: (p) => p.brand ?? "" },
    { key: "supplier", label: tr("common.supplier"), off: true, text: (p) => p.supplier, sort: (p) => p.supplier ?? "" },
    { key: "place", label: tr("common.place"), off: true, text: (p) => placesText(p.places), sort: (p) => p.places.join(",") },
    { key: "sold_30", label: tr("products.sold_30"), off: true, text: (p) => p.sold_30 > 0 && tr("m.sold_n", { n: p.sold_30 }), long: (p) => count(p.sold_30), sort: (p) => p.sold_30 },
    { key: "idle", label: tr("products.idle_days"), off: true, text: (p) => p.idle_days !== null && tr("m.idle_n", { n: p.idle_days }), long: (p) => String(p.idle_days ?? "—"), sort: (p) => p.idle_days ?? -1 },
    { key: "cost", label: tr("receipt.cost_price"), off: true, named: true, right: COST, text: (p) => p.last_cost !== null && formatMoney(p.last_cost), sort: (p) => p.last_cost ?? 0 },
    { key: "markup", label: tr("common.markup"), off: true, named: true, right: COST, text: (p) => p.markup_bp !== null && formatPercentBp(p.markup_bp), sort: (p) => p.markup_bp ?? 0 },
  ],
  act: () => "stock/products",
  href: (p) => `#/stock/products/${p.product_id}`,
  filter: {
    none: NO_PRODUCT_FILTERS,
    forms: trForms("common.product_forms"),
    valid: pricesOk,
    fields: (d) => productFilters({ categories: d?.refs.categories ?? [], sizes: d?.list.sizes ?? [], scales: d?.refs.size_scales ?? [], suppliers: d?.suppliers ?? [] }),
    count: async (env, f, q) => (await api.productList(env.session, productQuery(f, q))).count,
  },
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(a.name, b.name) },
    { key: "price", label: tr("m.price_up"), by: (a, b) => a.price - b.price },
    { key: "price_down", label: tr("m.price_down"), by: (a, b) => b.price - a.price },
    { key: "qty", label: tr("m.qty_down"), by: (a, b) => b.qty - a.qty },
  ],
  picked: async (rows, env, f, q) => {
    const t = await api.productTotals(env.session, productQuery(f, q), rows.map((r) => r.product_id));
    return dots([unitsText(env.units, t.qty), tr("common.for_total", { totalCost: formatMoney(t.amount) })]);
  },
  sums: async (rows, env, f, q) => {
    const t = await api.productTotals(env.session, productQuery(f, q), rows.map((r) => r.product_id));
    const qty = unitsText(env.units, t.qty);
    return { summary: tr("products.sheet_total", { sheetRows: rows.length, sheetRows2: plural(rows.length, GOODS), qty: qty ? ` · ${qty}` : "", sheetTotals: tr("products.for_amount", { amount: formatMoney(t.amount) }) }) };
  },
  print: (rows, env) => ({ title: tr("common.goods"), rows: rows.map((r) => rowOf(products, r, env)), labels: { kind: "goods", byDoc: false, load: () => labelsOfSkus(env.session, rows.flatMap((r) => r.sizes.filter((s) => s.qty > 0).map((s) => s.sku_id))) } }),
};

/* Приёмка, списание, переоценка */
type Docs = { list: DocumentList; refs: References; suppliers: SupplierView[] };
const signed = (n: number) => formatMoney(n, true);

/** Новый документ — всегда новый, как на компьютере: начатый черновик открывают из списка. `excel` — сразу загрузка файла, как в программе для компьютера. */
async function newDocument(env: Env, kind: DocKind, excel = false) {
  try {
    const { id } = await api.createDocument(env.session, kind, { version: null, doc_date: todayIso(), supplier_id: null, supplier_doc_no: null, supplier_doc_date: null, reason_id: null, comment: null, lines: [] });
    go(`#/stock/${kind}/${id}${excel ? "/excel" : ""}`);
  } catch (e) {
    say(env, e, tr("common.save_failed"));
  }
}

/** «По фото накладной» — диалог с Помощником: он соберёт черновик приёмки (ADR-0069). */
export async function receiptByPhoto(env: Env) {
  try {
    go(chatHref((await api.newAiDialog(env.session, "receipt")).id));
  } catch (e) {
    say(env, e, tr("pages.receipt_create_failed"));
  }
}

function documents(kind: DocKind): ListDef<Docs, DocumentSummary, DocFilters> {
  const info = KINDS[kind];
  const money = (d: DocumentSummary) => (kind === "receipts" ? (d.total_cost ?? d.total_sale) : kind === "revaluations" ? (d.total_sale_new ?? d.total_sale) - d.total_sale : (d.total_cost ?? d.total_sale));
  const def: ListDef<Docs, DocumentSummary, DocFilters> = {
    key: kind,
    icon: "stock",
    load: async (env, f, q) => {
      const [list, refs, suppliers] = await Promise.all([
        whole((offset) => api.documents(env.session, kind, { ...docQuery(f, q), offset })),
        refsOf(env.session),
        suppliersOf(env.session),
      ]);
      return { list, refs, suppliers };
    },
    rows: (d) => d.list.rows,
    id: (d) => d.id,
    view: (d) => ({
      title: d.number === null ? tr("kit.draft") : `№ ${noText(d.number)}`,
      value: kind === "revaluations" ? signed(money(d)) : formatMoney(money(d)),
      tag: d.status === "posted" ? { text: info.posted, tone: "ok" } : { text: tr("kit.draft"), tone: "warn" },
      icon: kind === "receipts" ? "stock" : kind === "writeoffs" ? "trash" : "tag",
    }),
    scan: goodsCode,
    name: "№",
    fields: [
      { key: "date", label: tr("common.date"), text: (d) => short(d.doc_date), long: (d) => dmy(d.doc_date) },
      ...(kind === "receipts" ? [] : [{ key: "reason", label: tr("kit.reason"), text: (d: DocumentSummary) => reasonCell(d) }]),
      { key: "supplier", label: tr("common.supplier"), off: kind !== "receipts", text: (d) => d.supplier_name ?? (kind === "receipts" ? tr("m.no_supplier") : null), sort: (d) => d.supplier_name ?? "" },
      { key: "qty", label: tr("kit.quantity"), text: (d, env) => unitsText(env.units, d.qty_units), sort: (d) => d.total_qty },
      { key: "items", label: tr("common.goods"), text: (d) => namesCell(d.items) },
      { key: "sum", label: tr(kind === "receipts" ? "common.purchase_sum" : kind === "writeoffs" ? "writeoff.cost" : "common.change_col"), at: "value" },
      { key: "status", label: tr("kit.status"), at: "tag" },
      ...(kind === "receipts" ? [{ key: "invoice", label: tr("receipt.invoice_no"), off: true, text: (d: DocumentSummary) => d.supplier_doc_no && `№ ${d.supplier_doc_no}`, sort: (d: DocumentSummary) => d.supplier_doc_no ?? "" }] : []),
      ...(kind === "revaluations"
        ? [{ key: "change_pct", label: tr("pages.change_percent"), off: true, named: true, text: (d: DocumentSummary) => d.change_bp !== null && signedPercentBp(d.change_bp), sort: (d: DocumentSummary) => d.change_bp ?? 0 }]
        : [{ key: "price", label: tr("common.in_sale_prices"), off: true, named: true, text: (d: DocumentSummary) => formatMoney(d.total_sale), sort: (d: DocumentSummary) => d.total_sale }]),
      ...(kind === "receipts" ? [{ key: "markup", label: tr("common.markup"), off: true, named: true, right: COST, text: (d: DocumentSummary) => d.markup_bp !== null && formatPercentBp(d.markup_bp), sort: (d: DocumentSummary) => d.markup_bp ?? 0 }] : []),
      ...(kind === "writeoffs"
        ? [{ key: "photo", label: tr("common.photo"), off: true, text: (d: DocumentSummary) => d.photo_count > 0 && tr("common.photo_count", { photoCount: d.photo_count }), sort: (d: DocumentSummary) => d.photo_count }]
        : [{ key: "labels", label: tr("common.labels"), off: true, named: true, text: (d: DocumentSummary) => d.status === "posted" && tr(d.labels_printed ? "pages.printed" : "pages.not_printed") }]),
      { key: "author", label: tr("pages.author"), off: true, named: true, text: (d) => d.author, sort: (d) => d.author },
      { key: "posted", label: info.posted, off: true, named: true, text: (d) => day(d.posted_at), sort: (d) => d.posted_at ?? "" },
      { key: "comment", label: tr("common.comment"), off: true, text: (d) => d.comment },
    ],
    act: () => `stock/${kind}`,
    left: (d, env, reload) => (d.can_unpost ? [undo(env, `stock/${kind}`, d.id, "xCircle", reload)] : []),
    draft: (d) => d.editable,
    drop: (d, env) => deleteDraft(env.session, kind, d.id),
    href: (d) => `#/stock/${kind}/${d.id}`,
    filter: {
      none: NO_DOC_FILTERS,
      forms: info.forms,
      fields: (d) => docFilters(kind, { reasons: d?.refs.reasons.filter((r) => r.operation === info.docType), suppliers: d?.suppliers ?? [], authors: d?.list.authors ?? [] }),
      count: async (env, f, q) => (await api.documents(env.session, kind, docQuery(f, q))).count,
    },
    sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.created_at, b.created_at) }, { key: "sum", label: tr("m.sum_down"), by: (a, b) => Math.abs(money(b)) - Math.abs(money(a)) }],
    // Цифры — с сервера; «Итого» — по проведённым, черновики — строкой под таблицей (ADR-0035).
    picked: async (rows, env) => {
      const t = await api.documentTotals(env.session, kind, rows.map((r) => r.id));
      const cost = env.can(COST) && t.all_cost !== null ? t.all_cost : null;
      return dots([unitsText(env.units, t.all_qty), kind === "revaluations" ? signed(t.all_change) : cost === null ? null : kind === "receipts" ? tr("pages.purchase_sum_value", { allCost: formatMoney(cost) }) : tr("pages.at_cost", { allCost: formatMoney(-cost) })]);
    },
    sums: async (rows, env) => {
      const t = await api.documentTotals(env.session, kind, rows.map((r) => r.id));
      const cost = t.total_cost === null ? "" : formatMoney(kind === "writeoffs" ? -t.total_cost : t.total_cost);
      const drafts = kind === "receipts" ? tr("pages.drafts_excluded_cost", { draftCount: t.draft_count, draftCost: env.can(COST) && t.draft_cost !== null ? tr("pages.purchase_sum_suffix", { draftCost: formatMoney(t.draft_cost) }) : "" }) : tr("pages.drafts_excluded", { draftCount: t.draft_count });
      return {
        total: { qty: unitsText(env.units, t.qty), sum: kind === "revaluations" ? signed(t.total_change) : cost, price: kind === "receipts" ? formatMoney(t.total_sale) : "" },
        counted: rows.map((r) => r.status === "posted"),
        summary: t.draft_count ? drafts : undefined,
      };
    },
    print: (rows, env) => {
      const posted = rows.filter((r) => r.status === "posted").map((r) => r.id);
      return { title: info.tab, rows: rows.map((r) => rowOf(def, r, env)), labels: kind !== "writeoffs" && posted.length ? { kind: "goods", byDoc: true, load: () => labelsOfDocs(env.session, posted) } : undefined };
    },
    plus: (env) =>
      env.can(info.draft)
        ? [
            create("new", info.newLabel, () => void newDocument(env, kind)),
            ...(kind === "receipts" ? [{ key: "excel", label: tr("common.new_from_excel"), icon: "file" as const, run: () => void newDocument(env, kind, true) }] : []),
            ...(kind === "receipts" && env.can("ai.chat") ? [{ key: "photo", label: tr("assistant.new_by_photo"), icon: "photo" as const, run: () => void receiptByPhoto(env) }] : []),
          ]
        : [],
  };
  return def;
}

/* Инвентаризация */
const inventory: ListDef<InventoryList, InventoryRow, InventoryFilters> = {
  key: "inventory",
  scan: placeOfLabel,
  icon: "checkCircle",
  load: (env, f, q) => api.inventories(env.session, inventoryQuery(f, q)),
  rows: (d) => d.rows,
  id: (r) => r.id,
  view: (r) => ({
    title: `№ ${noText(r.number)}`,
    value: r.shortage ? `−${formatMoney(Math.abs(r.shortage))}` : undefined,
    tag: { text: rowStatus(r), tone: STATUS_PILL[r.status] ?? "mute" },
    icon: "checkCircle",
  }),
  name: "№",
  fields: [
    { key: "date", label: tr("common.date"), text: (r) => short(localDay(r.created_at)), long: (r) => formatDateTime(r.created_at) },
    { key: "kind", label: tr("inventory.kind"), text: (r) => KIND_TEXT[r.kind], sort: (r) => KIND_TEXT[r.kind] ?? r.kind },
    { key: "places", label: tr("inventory.places"), text: (r) => r.places },
    { key: "shortage", label: tr("inventory.shortage"), at: "value", right: "stock.inventory.post", sort: (r) => Math.abs(r.shortage ?? 0) },
    { key: "surplus", label: tr("inventory.surplus"), right: "stock.inventory.post", text: (r) => Boolean(r.surplus) && signedMoney(r.surplus), sort: (r) => r.surplus ?? 0 },
    { key: "status", label: tr("kit.status"), at: "tag", sort: rowStatus },
    { key: "qty", label: tr("kit.quantity"), off: true, text: (r, env) => unitsText(env.units, r.qty) },
    { key: "regrade", label: tr("inventory.regrade"), off: true, named: true, right: "stock.inventory.post", text: (r, env) => unitsText(env.units, r.regrade) },
    { key: "author", label: tr("pages.author"), off: true, named: true, text: (r) => r.author, sort: (r) => r.author },
    { key: "posted", label: tr("inventory.posted"), off: true, named: true, text: (r) => day(r.posted_at), sort: (r) => r.posted_at ?? "" },
    { key: "comment", label: tr("common.comment"), off: true, text: (r) => r.comment },
  ],
  act: () => "stock/inventory",
  left: (r, env, reload) => (r.decides && ["counting", "review"].includes(r.status) ? [undo(env, "stock/inventory", r.id, "xCircle", reload)] : []),
  draft: (r) => r.status === "draft" && r.decides,
  drop: (r, env) => api.deleteInventory(env.session, r.id),
  href: (r) => `#/stock/inventory/${r.id}`,
  filter: { none: NO_INVENTORY_FILTERS, forms: INVENTORY_FORMS, fields: (d, env) => inventoryFilters({ authors: d?.authors ?? [], places: d?.places ?? [] }, env.can("stock.inventory.post")) },
  sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.created_at, b.created_at) }],
  plus: (env) => (env.can("stock.inventory.post") ? [create("new", tr("inventory.start"), () => go("#/stock/inventory?new=1"))] : []),
};

/* Места хранения */
type Places = PlaceList & { zones: ZoneView[] };
const places: ListDef<Places, PlaceRow, PlaceFilters> = {
  key: "places",
  scan: placeOfLabel,
  icon: "stock",
  load: async (env, f, q) => {
    const [list, zones] = await Promise.all([api.placeList(env.session, placeQuery(f, q)), api.locations(env.session)]);
    return { ...list, zones };
  },
  rows: (d) => d.rows,
  id: (r) => r.place.id,
  group: (r) => r.zone_name,
  view: (r) => ({
    title: r.place.code,
    value: formatMoney(r.amount),
    tag: { text: r.qty ? pairs(r.qty) : tr("places.empty"), tone: r.qty ? "ok" : "mute" },
    icon: "stock",
  }),
  name: tr("common.place"),
  fields: [
    { key: "desc", label: tr("kit.description"), text: (r) => r.place.description },
    { key: "products", label: tr("places.goods_qty"), text: (r) => r.products > 0 && tr("m.goods_count", { n: r.products }), long: (r) => String(r.products), sort: (r) => r.products },
    { key: "qty", label: tr("kit.quantity"), at: "tag", sort: (r) => r.qty },
    { key: "counted", label: tr("places.last_inventory"), text: (r) => (r.place.last_counted_at ? tr("m.counted_on", { date: day(r.place.last_counted_at) }) : tr("places.never")), long: (r) => day(r.place.last_counted_at), sort: (r) => r.place.last_counted_at ?? "" },
    { key: "zone", label: tr("places.zone"), off: true, named: true, text: (r) => `${r.zone_letter} — ${r.zone_name}` },
    { key: "rack", label: tr("places.rack"), off: true, text: (r) => `${tr("places.rack")} ${r.place.rack}`, long: (r) => String(r.place.rack), sort: (r) => r.place.rack },
    { key: "shelf", label: tr("places.shelf"), off: true, text: (r) => r.place.shelf !== null && `${tr("places.shelf")} ${r.place.shelf}`, long: (r) => String(r.place.shelf ?? "—"), sort: (r) => r.place.shelf ?? 0 },
    { key: "amount", label: tr("common.in_sale_prices"), at: "value", sort: (r) => r.amount },
  ],
  left: (r, env, reload) => (env.can("stock.places.manage") && r.qty === 0 && !r.place.disabled ? [cancel(tr("m.remove"), () => removePlace(env, r, reload))] : []),
  picked: (rows) => pairs(add(rows, (r) => r.qty)),
  print: (rows, env) => ({ title: tr("common.storage_places"), rows: rows.map((r) => rowOf(places, r, env)), labels: { kind: "places", places: rows.map((r) => r.place) } }),
  href: (r) => `#/stock/places/${r.place.id}`,
  filter: { none: NO_PLACE_FILTERS, forms: trForms("places.place_forms"), fields: (d) => placeFilters(d?.zones ?? []) },
  plus: (env) => (env.can("stock.places.manage") ? [create("rack", tr("m.new_rack"), () => go("#/stock/places?new=rack")), create("place", tr("m.new_place"), () => go("#/stock/places?new=place"))] : []),
};

/* Поставщики */
const suppliers: ListDef<SupplierList, SupplierRow, SupplierFilters> = {
  key: "suppliers",
  icon: "user",
  load: (env, f, q) => api.supplierList(env.session, supplierQuery(f, q)),
  rows: (d) => d.rows,
  id: (r) => r.supplier.id,
  view: (r) => ({
    title: r.supplier.name,
    value: r.year_cost === null ? undefined : formatMoney(r.year_cost),
    person: true,
  }),
  name: tr("common.supplier"),
  fields: [
    { key: "contact", label: tr("suppliers.contact"), text: (r) => r.supplier.contact_name, sort: (r) => r.supplier.contact_name ?? "" },
    { key: "phone", label: tr("suppliers.phone"), text: (r) => formatPhone(r.supplier.phone) },
    { key: "city", label: tr("suppliers.city"), text: (r) => r.supplier.city, sort: (r) => r.supplier.city ?? "" },
    { key: "receipts", label: tr("suppliers.receipts_qty"), text: (r) => r.receipts > 0 && tr("m.receipts_n", { n: r.receipts }), long: (r) => count(r.receipts), sort: (r) => r.receipts },
    { key: "cost", label: tr("suppliers.purchases_year"), at: "value", right: COST },
    { key: "last", label: tr("suppliers.last_receipt"), text: (r) => r.last_receipt && tr("m.last_receipt", { date: dmy(r.last_receipt.slice(0, 10)) }), long: (r) => (r.last_receipt ? dmy(r.last_receipt.slice(0, 10)) : "—"), sort: (r) => r.last_receipt ?? "" },
    { key: "tax", label: tr("common.bin_iin"), off: true, named: true, text: (r) => r.supplier.tax_id },
    { key: "whatsapp", label: "WhatsApp", off: true, text: (r) => r.supplier.whatsapp && `WhatsApp ${formatPhone(r.supplier.whatsapp)}`, long: (r) => formatPhone(r.supplier.whatsapp) || "—" },
    { key: "delay", label: tr("suppliers.delay"), off: true, text: (r) => Boolean(r.supplier.payment_delay_days) && `${tr("suppliers.delay")}: ${r.supplier.payment_delay_days} ${plural(r.supplier.payment_delay_days ?? 0, DAYS)}`, long: (r) => count(r.supplier.payment_delay_days ?? 0), sort: (r) => r.supplier.payment_delay_days ?? 0 },
    { key: "stock", label: tr("suppliers.stock_left"), off: true, text: (r) => r.stock_qty > 0 && tr("m.stock_rest", { n: pairs(r.stock_qty) }), long: (r) => (r.stock_qty ? pairs(r.stock_qty) : "—"), sort: (r) => r.stock_qty },
    { key: "sold", label: tr("suppliers.sold_percent"), off: true, text: (r) => r.sold_percent !== null && tr("m.sold_percent", { n: r.sold_percent }), long: (r) => (r.sold_percent === null ? "—" : `${r.sold_percent} %`), sort: (r) => r.sold_percent ?? -1 },
  ],
  person: (r, env) => people(r.supplier.phone, r.supplier.whatsapp, env),
  href: (r) => `#/partners/suppliers/${r.supplier.id}`,
  filter: { none: NO_SUPPLIER_FILTERS, forms: trForms("suppliers.forms"), fields: (d) => supplierFilters(d?.cities ?? []) },
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(a.supplier.name, b.supplier.name) },
    { key: "cost", label: tr("m.sum_down"), by: (a, b) => (b.year_cost ?? 0) - (a.year_cost ?? 0) },
  ],
  plus: (env) => (env.can("stock.suppliers.manage") ? [create("new", tr("m.new_supplier"), () => go("#/partners/suppliers?new=1"))] : []),
};

/* Чеки */
const PAY: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") };
const checkSum = (r: ReceiptRow) => (r.kind === "return" ? -r.total : r.total);
const checks: ListDef<ReceiptList, ReceiptRow, ReceiptFilters> = {
  key: "checks",
  // Штрихкод с чека — сам чек, штрихкод товара — чеки с ним.
  scan: (code, env) => (/^99\d{10}$/.test(code) ? code : goodsCode(code, env)),
  icon: "sales",
  load: (env, f, q) => whole((offset) => api.receipts(env.session, { ...receiptQuery(f, q), offset })),
  rows: (d) => d.rows,
  id: (r) => r.id,
  view: (r) => ({
    title: receiptNo(r.kind, r.number),
    value: formatMoney(checkSum(r)),
    tag: r.kind === "return" ? { text: tr("common.return"), tone: "warn" } : { text: PAY[r.pay] ?? r.pay, tone: "mute" },
    icon: r.kind === "return" ? "undo" : "sales",
  }),
  name: "№",
  fields: [
    { key: "at", label: tr("common.date_time"), text: (r) => receiptTime(r.at), long: (r) => formatDateTime(r.at) },
    { key: "seller", label: tr("common.seller"), text: (r) => r.seller, sort: (r) => r.seller ?? "" },
    { key: "items", label: tr("common.goods"), text: (r) => [...r.items, ...(r.more > 0 ? [tr("common.and_more", { more: r.more })] : [])].join(", ") },
    { key: "pay", label: tr("common.payment"), at: "tag" },
    { key: "sum", label: tr("kit.sum"), at: "value" },
    { key: "customer", label: tr("sales.customer"), off: true, text: (r) => r.customer, sort: (r) => r.customer ?? "" },
    { key: "qty", label: tr("kit.quantity"), off: true, text: (r) => pairs(r.qty), sort: (r) => r.qty },
    { key: "discount", label: tr("kit.discount"), off: true, text: (r) => r.discount > 0 && `${tr("kit.discount")} ${formatMoney(r.discount)}`, long: (r) => (r.discount ? formatMoney(r.discount) : "—"), sort: (r) => r.discount },
    { key: "profit", label: tr("money.profit"), off: true, right: "money.profit.view", text: (r) => r.profit !== null && `${tr("money.profit")} ${formatMoney(r.profit)}`, long: (r) => (r.profit === null ? "—" : formatMoney(r.profit)), sort: (r) => r.profit ?? 0 },
    { key: "shift", label: tr("money.shift_number"), off: true, text: (r) => r.shift !== null && tr("common.shift_no", { shift: noText(r.shift) }), sort: (r) => r.shift ?? 0 },
    { key: "fiscal", label: tr("sales.fiscal_no"), off: true, named: true, text: (r) => r.fiscal_number },
  ],
  picked: (rows) => formatMoney(add(rows, checkSum)),
  sums: (rows) => ({ total: { sum: formatMoney(add(rows, checkSum)) } }),
  share: (r, env) => void shareCheck(env, r.id),
  left: (r, env) => (r.kind === "sale" && env.can("pos.sell") && mayStart(env.me, "return") ? [{ key: "undo", label: tr("m.bar_return"), icon: "undo", tone: "bad", run: () => go(`#/pos/return/${r.id}`) }] : []),
  href: (r) => `#/sales/checks/${r.id}`,
  filter: {
    none: NO_RECEIPT_FILTERS,
    forms: trForms("common.check_forms"),
    fields: (d) => receiptFilters(d?.sellers ?? []),
    count: async (env, f, q) => (await api.receipts(env.session, receiptQuery(f, q))).count,
  },
  sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.at, b.at) }, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total }],
};

/* Акции */
type Promo = PromoRow & { sales?: PromoSales };
const promoList: ListDef<Promo[], Promo, promos.PromoFilters> = {
  key: "promos",
  icon: "percent",
  load: async (env) => {
    const [rows, sales] = await Promise.all([api.promos(env.session), api.promoSales(env.session)]);
    return rows.map((r) => ({ ...r, sales: sales.find((s) => s.promo_id === r.id) }));
  },
  rows: (d) => d,
  id: (p) => p.id,
  match: (p, q) => fold(p.name).includes(q),
  keep: (p, f) => promos.matches(p, f, ""),
  view: (p) => ({ title: p.name, value: promos.discountText(p), tag: { text: promos.statusText(p.status), tone: promos.statusTone(p.status) }, icon: "percent" }),
  name: tr("promos.promo"),
  fields: [
    { key: "kind", label: tr("common.kind"), text: (p) => promos.kindText(p.kind), sort: (p) => promos.kindText(p.kind) },
    { key: "disc", label: tr("kit.discount"), at: "value" },
    { key: "what", label: tr("promos.applies_to"), text: (p) => promos.appliesText(p, (n) => `${n} ${plural(n, GOODS)}`) },
    { key: "period", label: tr("common.period"), text: promos.periodText, sort: (p) => p.starts_on },
    { key: "status", label: tr("promos.status"), at: "tag", sort: (p) => promos.STATUSES.findIndex(([k]) => k === p.status) },
    { key: "goods", label: tr("promos.goods_col"), off: true, named: true, text: (p) => (p.all_products ? tr("promos.all") : String(p.products)), sort: (p) => p.products },
    { key: "sold", label: tr("promos.sold"), off: true, text: (p) => Boolean(p.sales?.qty) && `${tr("promos.sold")}: ${pairs(p.sales?.qty ?? 0)}`, long: (p) => (p.sales?.qty ? pairs(p.sales.qty) : "—"), sort: (p) => p.sales?.qty ?? 0 },
    { key: "amount", label: tr("promos.sales_sum"), off: true, text: (p) => p.sales && `${tr("promos.sales_sum")}: ${formatMoney(p.sales.amount)}`, long: (p) => (p.sales ? formatMoney(p.sales.amount) : "—"), sort: (p) => p.sales?.amount ?? 0 },
    { key: "given", label: tr("promos.discount_sum"), off: true, text: (p) => p.sales && `${tr("promos.discount_sum")}: ${formatMoney(p.sales.discount)}`, long: (p) => (p.sales ? formatMoney(p.sales.discount) : "—"), sort: (p) => p.sales?.discount ?? 0 },
    { key: "author", label: tr("promos.author"), off: true, named: true, text: (p) => p.author, sort: (p) => p.author },
  ],
  act: () => "sales/promos",
  left: (p, env, reload) => (p.status === "finished" ? [] : [undo(env, "sales/promos", p.id, "undo", reload, tr("promos.finish_short"))]),
  href: (p) => `#/sales/promos/${p.id}`,
  filter: { none: promos.NO_PROMO_FILTERS, forms: trForms("promos.promo_forms"), fields: promos.promoFilters },
  plus: () => [create("new", tr("m.new_promo"), () => go("#/sales/promos?new=1"))],
};

/* Покупатели */
/** Размерные шкалы магазина — для «Размеров» в строке; приходят вместе со списком. */
let scales: CustomerList["scales"] = [];
const customers: ListDef<CustomerList, Customer, CustomerFilters> = {
  key: "customers",
  icon: "user",
  load: async (env, f, q) => {
    const list = await api.customers(env.session, customerQuery(f, q));
    scales = list.scales;
    return list;
  },
  rows: (d) => d.rows,
  id: (c) => c.id,
  view: (c) => ({
    title: customerName(c),
    value: formatMoney(c.total),
    tag: { text: tr("m.purchases_n", { n: c.purchases }), tone: "mute" },
    person: true,
  }),
  name: tr("sales.customer"),
  fields: [
    { key: "phone", label: tr("suppliers.phone"), text: (c) => formatPhone(c.phone) },
    { key: "purchases", label: tr("customers.purchases"), at: "tag", sort: (c) => c.purchases },
    { key: "total", label: tr("kit.sum"), at: "value" },
    { key: "last", label: tr("customers.last_purchase"), text: (c) => c.last_purchase_at && tr("m.bought_on", { date: day(c.last_purchase_at) }), long: (c) => day(c.last_purchase_at) },
    { key: "birthday", label: tr("customers.birthday"), text: (c) => c.birth_date && `${tr("customers.birthday")}: ${birthdayText(c.birth_date)}`, long: (c) => (c.birth_date ? birthdayText(c.birth_date) : "—"), sort: (c) => c.birth_date?.slice(5) ?? "" },
    { key: "sizes", label: tr("customers.sizes"), off: true, text: (c) => sizesText(c.sizes, scales) },
    { key: "avg", label: tr("customers.avg_check"), off: true, text: (c) => c.avg_check !== null && `${tr("customers.avg_check")} ${formatMoney(c.avg_check)}`, long: (c) => (c.avg_check === null ? "—" : formatMoney(c.avg_check)), sort: (c) => c.avg_check ?? 0 },
    { key: "returns", label: tr("customers.returns"), off: true, text: (c) => c.returns > 0 && `${tr("customers.returns")}: ${c.returns}`, long: (c) => String(c.returns), sort: (c) => c.returns },
    { key: "since", label: tr("customers.since_col"), off: true, text: (c) => `${tr("customers.since_col")} ${day(c.registered_at)}`, long: (c) => day(c.registered_at), sort: (c) => c.registered_at },
    { key: "marketing", label: tr("customers.mailing"), off: true, text: (c) => `${tr("customers.mailing")}: ${tr(c.marketing ? "customers.agreed" : "customers.not_agreed")}`, long: (c) => tr(c.marketing ? "customers.agreed" : "customers.not_agreed"), sort: (c) => String(c.marketing) },
  ],
  person: (c, env) => people(c.phone, null, env),
  href: (c) => `#/partners/customers/${c.id}`,
  filter: { none: NO_CUSTOMER_FILTERS, forms: CUSTOMER_FORMS, fields: (d) => customerFilters(d?.scales ?? []) },
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(customerName(a), customerName(b)) },
    { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total },
    { key: "last", label: tr("m.last_purchase"), by: (a, b) => byText(b.last_purchase_at ?? "", a.last_purchase_at ?? "") },
  ],
  plus: () => [create("invite", tr("m.invite_customer"), () => go("#/partners/customers?new=1"))],
};

/* Заказы онлайн */
const orderList: ListDef<OrderRow[], OrderRow, OrderFilters> = {
  key: "orders",
  scan: async (code, env) => (await api.barcode(env.session, code)).name,
  icon: "sales",
  load: (env, f, q) => api.orders(env.session, orderQuery(f, q)),
  rows: (d) => d,
  id: (o) => o.id,
  view: (o) => ({
    title: orders.orderNo(o.number),
    value: formatMoney(o.total),
    // Не хватает товара — видно в самом списке, как на компьютере.
    tag: o.short ? { text: `${orders.statusText(o.status)} · ${tr("orders.short")}`, tone: "bad" } : { text: orders.statusText(o.status), tone: orders.statusTone(o.status) as Tone },
    icon: "sales",
  }),
  name: "№",
  fields: [
    { key: "at", label: tr("common.date_time"), text: (o) => receiptTime(o.at), long: (o) => formatDateTime(o.at) },
    { key: "name", label: tr("sales.customer"), text: orders.contactName, sort: orders.contactName },
    { key: "goods", label: tr("common.goods"), text: (o) => orders.goodsText(o.goods) },
    { key: "total", label: tr("kit.sum"), at: "value" },
    { key: "paid", label: tr("orders.payment"), text: (o) => orders.paymentText(o.payment), sort: (o) => orders.PAYMENTS.findIndex(([k]) => k === o.payment) },
    { key: "status", label: tr("orders.status"), at: "tag", sort: (o) => orders.STATUSES.findIndex(([k]) => k === o.status) },
    { key: "phone", label: tr("suppliers.phone"), off: true, text: orders.contactPhone },
    { key: "channel", label: tr("sales.channel"), off: true, text: (o) => orders.channelText(o.channel), sort: (o) => orders.channelText(o.channel) },
    { key: "delivery", label: tr("orders.delivery"), off: true, text: (o) => orders.deliveryText(o.delivery), sort: (o) => orders.deliveryText(o.delivery) },
    { key: "qty", label: tr("kit.quantity"), off: true, text: (o) => pairs(o.qty), long: (o) => String(o.qty), sort: (o) => o.qty },
    { key: "comment", label: tr("common.comment"), off: true, text: (o) => o.comment },
  ],
  picked: (rows) => formatMoney(add(rows, (o) => o.total)),
  act: () => "sales/orders",
  left: (o, env, reload) => (orders.isActive(o.status) ? [undo(env, "sales/orders", o.id, "trash", reload)] : []),
  href: (o) => `#/sales/orders/${o.id}`,
  filter: { none: NO_ORDER_FILTERS, forms: trForms("orders.forms"), fields: orderFilters },
  sorts: [byDate, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total }],
  plus: () => [create("new", tr("orders.new"), () => go("#/sales/orders?new=1"))],
};

/* Смены */
const shifts: ListDef<ShiftList, ShiftRowView, ShiftFilters> = {
  key: "shifts",
  icon: "pos",
  load: (env, f, q) => api.shifts(env.session, shiftQuery(f, q)),
  rows: (d) => d.rows,
  id: (s) => s.id,
  view: (s) => ({
    title: `№ ${noText(s.number)}`,
    value: formatMoney(s.revenue),
    tag: s.closed_at === null ? { text: tr("m.is_open"), tone: "warn" } : s.cash_diff ? { text: `${s.cash_diff > 0 ? "+" : "−"}${formatMoney(Math.abs(s.cash_diff))}`, tone: "bad" } : { text: tr("m.is_closed"), tone: "ok" },
    icon: "pos",
  }),
  name: "№",
  fields: [
    { key: "date", label: tr("common.date"), text: (s) => short(localDay(s.opened_at)), long: (s) => day(s.opened_at) },
    { key: "time", label: tr("m.shift_time"), text: (s) => `${hhmm(s.opened_at)}–${s.closed_at ? hhmm(s.closed_at, new Date(s.opened_at)) : ""}` },
    { key: "staff", label: tr("money.sellers"), text: (s) => s.staff.join(", ") },
    { key: "rev", label: tr("common.revenue"), at: "value" },
    { key: "cash", label: tr("common.cash"), text: (s) => `${tr("common.cash")} ${formatMoney(s.cash)}`, long: (s) => formatMoney(s.cash), sort: (s) => s.cash },
    { key: "diff", label: tr("m.shift_state"), at: "tag", sort: (s) => s.cash_diff ?? 0 },
    { key: "checks", label: tr("money.checks_count"), off: true, text: (s) => `${tr("money.checks_count")}: ${s.checks}`, long: (s) => String(s.checks), sort: (s) => s.checks },
    { key: "avg", label: tr("money.avg_check"), off: true, text: (s) => s.avg_check !== null && `${tr("money.avg_check")} ${formatMoney(s.avg_check)}`, long: (s) => (s.avg_check === null ? "—" : formatMoney(s.avg_check)), sort: (s) => s.avg_check ?? 0 },
    { key: "card", label: tr("money.cashless"), off: true, text: (s) => `${tr("money.cashless")} ${formatMoney(s.card)}`, long: (s) => formatMoney(s.card), sort: (s) => s.card },
    { key: "returns", label: tr("common.returns"), off: true, text: (s) => s.returns > 0 && `${tr("common.returns")} ${formatMoney(s.returns)}`, long: (s) => (s.returns ? formatMoney(s.returns) : "—"), sort: (s) => s.returns },
    { key: "discounts", label: tr("settings.discounts"), off: true, text: (s) => s.discounts > 0 && `${tr("settings.discounts")} ${formatMoney(s.discounts)}`, long: (s) => (s.discounts ? formatMoney(s.discounts) : "—"), sort: (s) => s.discounts },
    { key: "profit", label: tr("money.gross"), off: true, right: "money.profit.view", text: (s) => s.profit !== null && `${tr("money.gross")} ${formatMoney(s.profit)}`, long: (s) => (s.profit === null ? "—" : formatMoney(s.profit)), sort: (s) => s.profit ?? 0 },
    { key: "z", label: tr("money.z_report"), off: true, text: (s) => s.z_sum !== null && `${tr("money.z_report")} ${formatMoney(s.z_sum)}`, long: (s) => (s.z_sum === null ? "—" : formatMoney(s.z_sum)), sort: (s) => s.z_sum ?? 0 },
  ],
  picked: (rows) => tr("money.revenue_sum", { revenue: formatMoney(add(rows, (s) => s.revenue)) }),
  sums: (rows) => {
    const sum = (of: (s: ShiftRowView) => number) => formatMoney(add(rows, of));
    return { total: { rev: sum((s) => s.revenue), cash: sum((s) => s.cash), checks: String(add(rows, (s) => s.checks)), card: sum((s) => s.card), returns: sum((s) => s.returns), discounts: sum((s) => s.discounts), profit: sum((s) => s.profit ?? 0), z: sum((s) => s.z_sum ?? 0) } };
  },
  top: (d, _env, _reload, f) => createElement(ShiftsTop, { list: d, period: f.period !== "" }),
  act: () => "money/cash",
  href: (s) => `#/money/shifts/${s.id}`,
  filter: { none: NO_SHIFT_FILTERS, forms: trForms("money.shift_forms"), fields: shiftFilters },
  sorts: [byDate, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.revenue - a.revenue }],
};

/* Расходы */
const expenses: ListDef<ExpenseList, ExpenseRow, ExpenseFilters> = {
  key: "expenses",
  icon: "money",
  load: (env, f, q) => api.expenses(env.session, expenseQuery(f, q)),
  rows: (d) => d.rows,
  id: (e) => e.id,
  view: (e) => ({ title: e.category, value: formatMoney(-e.amount), tag: e.method ? { text: methodText(e.method), tone: "mute" } : undefined, icon: "money" }),
  name: tr("money.category"),
  fields: [
    { key: "date", label: tr("common.date"), text: (e) => short(e.date), long: (e) => dmy(e.date), sort: (e) => e.date },
    { key: "comment", label: tr("common.comment"), text: (e) => e.comment },
    { key: "method", label: tr("common.payment"), at: "tag", sort: (e) => methodText(e.method) },
    { key: "sum", label: tr("kit.sum"), at: "value" },
    { key: "month", label: tr("money.for_month"), off: true, named: true, text: (e) => monthTitle(e.month), sort: (e) => e.month },
    { key: "supplier", label: tr("common.supplier"), off: true, text: (e) => e.receipt?.supplier, sort: (e) => e.receipt?.supplier ?? "" },
    { key: "source", label: tr("money.source"), off: true, named: true, text: (e) => SOURCES[e.source], sort: (e) => SOURCES[e.source] ?? "" },
    { key: "document", label: tr("money.document"), off: true, named: true, text: documentText },
    { key: "author", label: tr("money.author"), off: true, named: true, text: (e) => e.author, sort: (e) => e.author ?? "" },
  ],
  picked: (rows) => formatMoney(add(rows, (e) => e.amount)),
  sums: (rows) => ({ total: { sum: formatMoney(-add(rows, (e) => e.amount)) } }),
  top: (d, _env, reload) => createElement(ExpensesTop, { list: d, reload }),
  left: (e, env, reload) => (e.source === "manual" || e.source === "payroll" ? [{ ...cancel(tr("common.delete"), () => void removeExpense(env, e.id, reload)), icon: "trash" }] : []),
  href: (e) => (e.source === "manual" || e.source === "payroll" ? `#/money/expenses/${e.id}` : sourceHref(e)),
  filter: { none: NO_EXPENSE_FILTERS, forms: trForms("money.expense_forms"), fields: (d) => expenseFilters(d?.categories ?? []) },
  sorts: [byDate, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.amount - a.amount }],
  plus: () => [create("new", tr("m.new_expense"), () => go("#/money/expenses?new=1"))],
};

/* Сотрудники */
const employees: ListDef<EmployeeList, Employee, StaffFilters> = {
  key: "employees",
  icon: "staff",
  load: (env) => api.employees(env.session),
  rows: (d) => d.rows,
  id: (e) => e.user_id,
  match: (e, q) => fold(fullName(e)).includes(q) || findStaff([e], q, NO_FILTERS).length > 0,
  keep: (e, f) => findStaff([e], "", f).length > 0,
  view: (e) => ({ title: fullName(e), value: e.role_name, tag: { text: nowText(e), tone: e.closed_at ? "bad" : e.on_shift ? "ok" : "mute" }, person: true }),
  name: tr("common.employee"),
  fields: [
    { key: "position", label: tr("staff.position"), text: (e) => e.position, sort: (e) => e.position ?? "" },
    { key: "role", label: tr("common.role"), at: "value", sort: (e) => e.role_name },
    { key: "phone", label: tr("suppliers.phone"), text: (e) => formatPhone(e.phone) },
    { key: "now", label: tr("common.now"), at: "tag", sort: nowText },
    { key: "login", label: tr("staff.last_login"), off: true, text: (e) => e.login_at && `${tr("m.login_at")} ${loginText(e)}`, long: (e) => loginText(e), sort: (e) => e.login_at ?? "" },
    { key: "scheme", label: tr("pay.scheme"), off: true, named: true, right: "staff.timesheet.view", text: (e) => schemeText(e.scheme) },
    { key: "due", label: tr("pay.due"), off: true, right: "staff.timesheet.view", text: (e) => e.due !== null && `${tr("pay.due")} ${formatMoney(e.due)}`, long: (e) => (e.due === null ? "—" : formatMoney(e.due)), sort: (e) => e.due ?? 0 },
    { key: "whatsapp", label: "WhatsApp", off: true, text: (e) => e.whatsapp && `WhatsApp ${formatPhone(e.whatsapp)}`, long: (e) => formatPhone(e.whatsapp) || "—" },
    { key: "birth", label: tr("staff.birth_date"), off: true, named: true, text: (e) => e.birth_date && dmy(e.birth_date), sort: (e) => e.birth_date ?? "" },
    { key: "hired", label: tr("staff.works_since"), off: true, text: (e) => e.hired_at && `${tr("staff.works_since")} ${dmy(e.hired_at)}`, long: (e) => (e.hired_at ? dmy(e.hired_at) : "—"), sort: (e) => e.hired_at ?? "" },
    { key: "badge", label: tr("staff.badge_issued"), off: true, text: (e) => e.badge_at && `${tr("staff.badge_issued")} ${day(e.badge_at)}`, long: (e) => day(e.badge_at), sort: (e) => e.badge_at ?? "" },
    { key: "pin", label: tr("kit.pin"), off: true, named: true, text: (e) => tr(e.pin_temporary ? "staff.pin_temporary" : "staff.pin_set"), sort: (e) => String(e.pin_temporary) },
    { key: "access", label: tr("settings.access"), off: true, named: true, text: (e) => tr(e.closed_at ? "staff.access_shut" : "staff.access_open"), sort: (e) => String(e.closed_at !== null) },
    { key: "note", label: tr("common.comment"), off: true, text: (e) => e.note },
  ],
  person: (e, env) => people(e.phone, e.whatsapp, env),
  href: (e) => `#/staff/employees/${e.user_id}`,
  filter: { none: NO_FILTERS, forms: trForms("staff.forms"), fields: (d) => staffFilters(d?.roles ?? []) },
  plus: (env) => (env.can("staff.edit") ? [create("new", tr("m.new_employee"), () => go("#/staff/employees?new=1"))] : []),
};

/** Ключ — «раздел/подраздел», как в адресе. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const LISTS: Record<string, ListDef<any, any, any> | undefined> = {
  "stock/products": products,
  "stock/receipts": documents("receipts"),
  "stock/writeoffs": documents("writeoffs"),
  "stock/revaluations": documents("revaluations"),
  "stock/inventory": inventory,
  "stock/places": places,
  "partners/suppliers": suppliers,
  "sales/checks": checks,
  "sales/promos": promoList,
  "partners/customers": customers,
  "sales/orders": orderList,
  "money/cash": shifts,
  "money/expenses": expenses,
  "staff/employees": employees,
  "staff/timesheet": payroll,
  "partners/history": history("partners"),
  "sales/history": history("sales"),
  "stock/history": history("stock"),
  "money/history": history("money"),
  "staff/history": history("staff"),
  "settings/history": history("settings"),
};
