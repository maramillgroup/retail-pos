import { DOC_STATUS, dmy, fold, formatMoney, formatPhone, plural, todayIso } from "@retail/ui-kit";
import { api, type Customer, type CustomerList, type DocKind, type DocumentList, type DocumentSummary, type Employee, type EmployeeList, type ExpenseList, type ExpenseRow, type InventoryList, type InventoryRow, type OrderRow, type PlaceList, type PlaceRow, type ProductList, type ProductRow, type PromoRow, type ReceiptList, type ReceiptRow, type References, type ShiftList, type ShiftRowView, type SupplierList, type SupplierRow, type SupplierView, type ZoneView } from "@desktop/api/client";
import { loadRest, type Portion } from "@desktop/api/portions";
import { noText } from "@desktop/app/docNumber";
import { NO_EXPENSE_FILTERS, expenseFilters, expenseQuery, type ExpenseFilters } from "@desktop/modules/money/expenseFilters";
import { methodText } from "@desktop/modules/money/methods";
import { NO_SHIFT_FILTERS, shiftFilters, shiftQuery, type ShiftFilters } from "@desktop/modules/money/shiftFilters";
import { labelsOfDocs, labelsOfSkus } from "@desktop/modules/print/model";
import { NO_CUSTOMER_FILTERS, customerFilters, customerQuery, type CustomerFilters } from "@desktop/modules/sales/customerFilters";
import { CUSTOMER_FORMS, customerName } from "@desktop/modules/sales/customerModel";
import { NO_RECEIPT_FILTERS, receiptFilters, receiptQuery, type ReceiptFilters } from "@desktop/modules/sales/receiptFilters";
import { receiptNo, receiptTime } from "@desktop/modules/sales/Receipts";
import { NO_ORDER_FILTERS, orderFilters, orderQuery, type OrderFilters } from "@desktop/modules/sales/orders/filters";
import * as orders from "@desktop/modules/sales/orders/model";
import * as promos from "@desktop/modules/sales/promos/model";
import { NO_FILTERS, findStaff, fullName, nowText, staffFilters, type StaffFilters } from "@desktop/modules/staff/model";
import { openDraftOf } from "@desktop/modules/stock/drafts";
import { NO_INVENTORY_FILTERS, inventoryFilters, inventoryQuery, type InventoryFilters } from "@desktop/modules/stock/inventory/filters";
import { INVENTORY_FORMS, KIND_TEXT, STATUS_PILL, rowStatus } from "@desktop/modules/stock/inventory/text";
import { KINDS, namesCell, qtyText, unitsText } from "@desktop/modules/stock/kinds";
import { reasonCell } from "@desktop/modules/stock/pages/WriteoffList";
import { NO_DOC_FILTERS, docFilters, docQuery, type DocFilters } from "@desktop/modules/stock/pages/filters";
import { NO_PLACE_FILTERS, placeFilters, placeQuery, type PlaceFilters } from "@desktop/modules/stock/places/filters";
import { NO_PRODUCT_FILTERS, pricesOk, productFilters, productQuery, type ProductFilters } from "@desktop/modules/stock/products/filters";
import { NO_SUPPLIER_FILTERS, supplierFilters, supplierQuery, type SupplierFilters } from "@desktop/modules/stock/suppliers/filters";
import { failText, type Env } from "../app/env";
import { go } from "../app/nav";
import { tr, trForms } from "../i18n";
import type { ActionItem, Tone } from "../ui/parts";
import { payroll } from "../staff/payroll";
import type { ListDef } from "./ListScreen";

/** Списки программы: что загрузить и как показать строку. Права, отбор и суммы — на сервере, те же, что на компьютере. */

const dots = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join("\u00a0· ");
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

const say = (env: Env, e: unknown, text: string) => {
  const t = failText(env, e, text);
  if (t) env.toast(t);
};
const create = (key: string, label: string, run: () => void): ActionItem => ({ key, label, icon: "plusBold", run });
const byText = (a: string, b: string) => a.localeCompare(b, "ru");
const byDate = { key: "", label: tr("m.new_first"), by: () => 0 };

/* Товары */
type Goods = { list: ProductList; refs: References; suppliers: SupplierView[] };
const products: ListDef<Goods, ProductRow, ProductFilters> = {
  key: "products",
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
    sub: dots([p.article, p.sizes.filter((s) => s.qty > 0 && s.label).map((s) => (s.qty > 1 ? `${s.label}×${s.qty}` : s.label)).join(", ")]),
    value: formatMoney(p.price),
    tag: { text: p.qty > 0 ? qtyText(env.units, p.qty, p.unit_code) : tr("products.out_of_stock"), tone: p.qty === 0 ? "mute" : p.qty <= 2 ? "warn" : "ok" },
    photo: p.photo_file_id,
  }),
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
    view: (d, env) => ({
      title: d.number === null ? tr("kit.draft") : `№ ${noText(d.number)}`,
      sub: dots([dmy(d.doc_date).slice(0, 5), unitsText(env.units, d.qty_units), DOC_TITLE[kind](d), namesCell(d.items)].filter((x) => x !== "—")),
      value: kind === "revaluations" ? signed(money(d)) : formatMoney(money(d)),
      tag: d.status === "posted" ? { text: DOC_STATUS.posted, tone: "ok" } : { text: tr("kit.draft"), tone: "warn" },
      icon: kind === "receipts" ? "stock" : kind === "writeoffs" ? "trash" : "tag",
    }),
    href: (d) => `#/stock/${kind}/${d.id}`,
    filter: {
      none: NO_DOC_FILTERS,
      forms: info.forms,
      fields: (d) => docFilters(kind, { reasons: d?.refs.reasons.filter((r) => r.operation === info.docType), suppliers: d?.suppliers ?? [], authors: d?.list.authors ?? [] }),
      count: async (env, f, q) => (await api.documents(env.session, kind, docQuery(f, q))).count,
    },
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
const inventory: ListDef<InventoryList, InventoryRow, InventoryFilters> = {
  key: "inventory",
  icon: "checkCircle",
  load: (env, f, q) => api.inventories(env.session, inventoryQuery(f, q)),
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
  filter: { none: NO_INVENTORY_FILTERS, forms: INVENTORY_FORMS, fields: (d, env) => inventoryFilters({ authors: d?.authors ?? [], places: d?.places ?? [] }, env.can("stock.inventory.post")) },
  sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.created_at, b.created_at) }],
  plus: (env) => (env.can("stock.inventory.post") ? [create("new", tr("inventory.start"), () => go("#/stock/inventory?new=1"))] : []),
};

/* Места хранения */
type Places = PlaceList & { zones: ZoneView[] };
const places: ListDef<Places, PlaceRow, PlaceFilters> = {
  key: "places",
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
    sub: dots([r.place.description, r.place.last_counted_at ? tr("m.counted_on", { date: dmy(r.place.last_counted_at.slice(0, 10)) }) : tr("places.never")]),
    value: formatMoney(r.amount),
    tag: { text: r.qty ? pairs(r.qty) : tr("places.empty"), tone: r.qty ? "ok" : "mute" },
    icon: "stock",
  }),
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
    sub: dots([r.supplier.city, r.supplier.phone && formatPhone(r.supplier.phone), r.last_receipt && tr("m.last_receipt", { date: dmy(r.last_receipt.slice(0, 10)) })]),
    value: r.year_cost === null ? undefined : formatMoney(r.year_cost),
    tag: r.sold_percent === null ? undefined : { text: tr("m.sold_percent", { n: r.sold_percent }), tone: "mute" },
    person: true,
  }),
  href: (r) => `#/stock/suppliers/${r.supplier.id}`,
  filter: { none: NO_SUPPLIER_FILTERS, forms: trForms("suppliers.forms"), fields: (d) => supplierFilters(d?.cities ?? []) },
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(a.supplier.name, b.supplier.name) },
    { key: "cost", label: tr("m.sum_down"), by: (a, b) => (b.year_cost ?? 0) - (a.year_cost ?? 0) },
  ],
  plus: (env) => (env.can("stock.suppliers.manage") ? [create("new", tr("m.new_supplier"), () => go("#/stock/suppliers?new=1"))] : []),
};

/* Чеки */
const PAY: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") };
const checks: ListDef<ReceiptList, ReceiptRow, ReceiptFilters> = {
  key: "checks",
  icon: "sales",
  load: (env, f, q) => whole((offset) => api.receipts(env.session, { ...receiptQuery(f, q), offset })),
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
  filter: {
    none: NO_RECEIPT_FILTERS,
    forms: trForms("common.check_forms"),
    fields: (d) => receiptFilters(d?.sellers ?? []),
    count: async (env, f, q) => (await api.receipts(env.session, receiptQuery(f, q))).count,
  },
  sorts: [byDate, { key: "old", label: tr("m.old_first"), by: (a, b) => byText(a.at, b.at) }, { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total }],
};

/* Акции */
const promoList: ListDef<PromoRow[], PromoRow, promos.PromoFilters> = {
  key: "promos",
  icon: "percent",
  load: (env) => api.promos(env.session),
  rows: (d) => d,
  id: (p) => p.id,
  match: (p, q) => fold(p.name).includes(q),
  keep: (p, f) => promos.matches(p, f, ""),
  view: (p) => ({ title: p.name, sub: dots([promos.kindText(p.kind), promos.periodText(p)]), value: promos.discountText(p), tag: { text: promos.statusText(p.status), tone: promos.statusTone(p.status) }, icon: "percent" }),
  href: (p) => `#/sales/promos/${p.id}`,
  filter: { none: promos.NO_PROMO_FILTERS, forms: trForms("promos.promo_forms"), fields: promos.promoFilters },
  plus: () => [create("new", tr("m.new_promo"), () => go("#/sales/promos?new=1"))],
};

/* Покупатели */
const customers: ListDef<CustomerList, Customer, CustomerFilters> = {
  key: "customers",
  icon: "user",
  load: (env, f, q) => api.customers(env.session, customerQuery(f, q)),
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
  filter: { none: NO_CUSTOMER_FILTERS, forms: CUSTOMER_FORMS, fields: (d) => customerFilters(d?.scales ?? []) },
  sorts: [
    { key: "", label: tr("m.by_name"), by: (a, b) => byText(customerName(a), customerName(b)) },
    { key: "sum", label: tr("m.sum_down"), by: (a, b) => b.total - a.total },
    { key: "last", label: tr("m.last_purchase"), by: (a, b) => byText(b.last_purchase_at ?? "", a.last_purchase_at ?? "") },
  ],
  plus: () => [create("invite", tr("m.invite_customer"), () => go("#/sales/customers?new=1"))],
};

/* Заказы онлайн */
const orderList: ListDef<OrderRow[], OrderRow, OrderFilters> = {
  key: "orders",
  icon: "sales",
  load: (env, f, q) => api.orders(env.session, orderQuery(f, q)),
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
    sub: dots([receiptTime(s.opened_at), s.staff.join(", ")]),
    value: formatMoney(s.revenue),
    tag: s.closed_at === null ? { text: tr("m.is_open"), tone: "warn" } : s.cash_diff ? { text: `${s.cash_diff > 0 ? "+" : "−"}${formatMoney(Math.abs(s.cash_diff))}`, tone: "bad" } : { text: tr("m.is_closed"), tone: "ok" },
    icon: "pos",
  }),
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
  view: (e) => ({ title: e.category, sub: dots([dmy(e.date).slice(0, 5), e.comment, e.author]), value: formatMoney(-e.amount), tag: e.method ? { text: methodText(e.method), tone: "mute" } : undefined, icon: "money" }),
  href: (e) => `#/money/expenses/${e.id}`,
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
  view: (e) => ({ title: fullName(e), sub: dots([e.phone && formatPhone(e.phone), e.position]), value: e.role_name, tag: { text: nowText(e), tone: e.closed_at ? "bad" : e.on_shift ? "ok" : "mute" }, person: true }),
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
