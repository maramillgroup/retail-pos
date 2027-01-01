import { dmy, formatDateTime, formatMoney, localDay, periodDates, todayIso } from "@retail/ui-kit";
import type { HistoryCard, HistoryLink, HistoryOptions, HistoryQuery, HistoryRow } from "../../api/client";
import type { FilterDef } from "../../app/filters";
import { tr, trForms } from "../../i18n";
import { stockHref } from "../stock/kinds";
import { partnersHref } from "../partners/links";

/** «История» раздела (ADR-0135): отбор, подписи и состав карточки — одни на компьютере и на телефоне. */
export type HistoryPart = "sales" | "stock" | "partners" | "money" | "staff" | "settings";

/** Вкладка «История» — последняя в разделе. */
export const historyTab = (part: HistoryPart) => ({ key: "history" as const, label: tr("common.history"), href: `#/${part}/history` });

export interface HistoryFilters {
  period: string;
  section: string;
  op: string;
  user: string;
  confirm: string;
  device: string;
  important: string;
}
export const NO_HISTORY_FILTERS: HistoryFilters = { period: "", section: "", op: "", user: "", confirm: "", device: "", important: "" };
export const HISTORY_FORMS = trForms("history.forms");
export const HISTORY_SHOW_FORMS = trForms("history.show_forms");

export function historyQuery({ period, important, ...f }: HistoryFilters, q: string): Partial<HistoryQuery> {
  return { ...periodDates(period, todayIso()), ...f, important: important ? true : null, q: q.trim() };
}

const CONFIRM: Record<string, string> = { pin: tr("kit.pin"), badge: tr("receipt.badge"), face: "Face ID", none: tr("history.by_none") };

export function historyFilters(o: HistoryOptions | null): FilterDef<HistoryFilters>[] {
  const named = (list: { code: string; name: string }[] = []) => list.map(({ code, name }): [string, string] => [code, name]);
  return [
    { key: "period", label: tr("common.period"), at: "period", type: "period" },
    { key: "section", label: tr("history.section"), at: "kind", type: "many", options: named(o?.sections) },
    { key: "op", label: tr("history.op_type"), at: "kind", type: "groups", groups: (o?.ops ?? []).map((g) => ({ key: g.code, title: g.name, options: named(g.ops) })) },
    { key: "important", label: tr("history.importance"), at: "kind", type: "one", options: [["1", tr("history.important")]] },
    { key: "user", label: tr("common.employee"), at: "who", type: "many", options: named(o?.users) },
    { key: "confirm", label: tr("history.confirm"), at: "who", type: "many", options: Object.entries(CONFIRM) },
    { key: "device", label: tr("history.device"), at: "where", type: "many", options: named(o?.devices) },
  ];
}

export const userText = (r: HistoryRow) => r.user ?? tr("history.program");
export const confirmText = (r: HistoryRow) => (r.confirm === "none" ? "—" : (CONFIRM[r.confirm] ?? r.confirm));
export const amountText = (n: number | null) => (n === null ? "" : n < 0 ? `−${formatMoney(-n)}` : formatMoney(n));

const PLATFORM: Record<string, string> = { windows: tr("history.pc_windows"), macos: tr("history.pc_macos"), android: tr("history.phone_android"), ios: tr("history.phone_ios") };

export interface CardFact {
  label: string;
  value: string;
}
const facts = (items: [string, string | null][]): CardFact[] => items.map(([label, value]) => ({ label, value: value || "—" }));

export const operationFacts = (c: HistoryCard) =>
  facts([
    [tr("history.date"), dmy(localDay(c.row.at))],
    [tr("history.time"), new Date(c.row.at).toTimeString().slice(0, 8)],
    [tr("history.op_type"), c.row.op],
    [tr("history.path"), c.path],
    [tr("history.object"), c.object],
    [tr("history.reason"), c.reason],
  ]);
export const personFacts = (c: HistoryCard) =>
  facts([
    [tr("common.employee"), userText(c.row)],
    [tr("history.role"), c.role],
    [tr("history.confirm"), c.row.confirm === "none" ? tr("history.not_needed") : confirmText(c.row)],
    [tr("history.confirmed_by"), c.confirmed_user],
  ]);
export const deviceFacts = (c: HistoryCard) =>
  facts([
    [tr("history.device"), c.row.device],
    [tr("history.device_type"), c.platform && (PLATFORM[c.platform] ?? null)],
    [tr("history.link"), c.received_at ? tr("history.offline", { at: formatDateTime(c.received_at) }) : c.row.device && tr("history.online")],
  ]);

export const itemLines = (c: HistoryCard) => c.items.map((i) => ({ name: i.name, qty: i.qty, sum: amountText(i.sum) }));
export const itemsMore = (c: HistoryCard) => (c.items_more > 0 ? tr("history.items_more", { n: c.items_more }) : null);
export const relatedSub = (r: HistoryRow) => `${formatDateTime(r.at)}, ${userText(r)}`;

const OPENS: Record<string, (id: string) => string> = {
  check: (id) => `#/sales/checks/${id}`,
  promo: (id) => `#/sales/promos/${id}`,
  customer: (id) => partnersHref("customers", id),
  order: (id) => `#/sales/orders/${id}`,
  product: (id) => stockHref("products", id),
  receipt: (id) => stockHref("receipts", id),
  writeoff: (id) => stockHref("writeoffs", id),
  revalue: (id) => stockHref("revaluations", id),
  inventory: (id) => stockHref("inventory", id),
  supplier: (id) => `${partnersHref("suppliers")}?id=${id}`,
  shift: (id) => `#/money/shifts/${id}`,
  expense: (id) => `#/money/expenses?id=${id}`,
  employee: (id) => `#/staff/employees/${id}`,
  role: () => "#/settings/roles",
};
/** Куда ведёт «Открыть»; удалённое открывать нечего. */
export const linkHref = (l: HistoryLink | null) => (l && OPENS[l.kind]?.(l.id)) ?? null;

/** Подразделы «Истории» по адресу экрана: к чему относится печать или выгрузка. */
const SECTION_OF: Record<string, Record<string, string>> = {
  sales: { "": "checks", checks: "checks", promos: "promos", orders: "orders" },
  stock: { "": "products", products: "products", receipts: "receipts", writeoffs: "writeoffs", revaluations: "revalue", inventory: "inventory", places: "places" },
  partners: { customers: "customers", suppliers: "suppliers" },
  money: { "": "cash", cash: "cash", shifts: "cash", expenses: "expenses", profit: "profit" },
  staff: { "": "employees", employees: "employees", timesheet: "pay" },
  settings: { print: "print", roles: "roles", customers: "custset", company: "company" },
  pos: { "": "checks" },
};

/** Что напечатали или выгрузили — по адресу экрана: раздел «Истории» и документ или карточка. */
export function placeOf(hash: string): { section: string | null; object_id: string | null } {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const [part = "", tab = "", id = ""] = path.split("/");
  const q = new URLSearchParams(query);
  const object = [id, q.get("id"), q.get("item")].find((x) => x && /^[0-9a-f-]{36}$/.test(x));
  return { section: SECTION_OF[part]?.[tab] ?? null, object_id: object ?? null };
}
