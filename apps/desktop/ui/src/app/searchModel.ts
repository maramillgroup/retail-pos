import { dmy, fold, formatDateTime, formatMoney, formatPhone, type IconName, type SearchRow, type SearchSection } from "@retail/ui-kit";
import type { Me, SearchHit, SearchResult } from "../api/client";
import { tr } from "../i18n";
import { receiptNo } from "../modules/sales/Receipts";
import { settingsTabs } from "../modules/settings/tabs";
import { KB_HASH, TICKETS_HASH } from "../modules/assistant/links";
import { stockTabs } from "../modules/stock/StockSection";
import { KIND_BY_TYPE, KINDS, stockHref } from "../modules/stock/kinds";
import { STATUS_PILL, STATUS_TEXT } from "../modules/stock/inventory/text";
import { noText } from "./docNumber";

/** Общий поиск (ТЗ §9.10, ADR-0056): что показать и куда вести. Данные и права на них — с сервера. */

/** Разделов и настроек в группе. */
const SHOWN = 5;

const GROUP_TITLE: Record<string, string> = {
  products: tr("common.goods"),
  checks: tr("sales.checks"),
  documents: tr("search.documents"),
  suppliers: tr("common.suppliers"),
  places: tr("common.storage_places"),
  staff: tr("settings.employees"),
  customers: tr("common.customers"),
};

/** Список, который открывает «Показать все ›», и его название. */
const LISTS: Record<string, { href: string; title: string }> = {
  products: { href: stockHref("products"), title: tr("common.goods") },
  checks: { href: "#/sales/checks", title: tr("sales.checks") },
  receipt: { href: stockHref("receipts"), title: KINDS.receipts.tab },
  writeoff: { href: stockHref("writeoffs"), title: KINDS.writeoffs.tab },
  revalue: { href: stockHref("revaluations"), title: KINDS.revaluations.tab },
  inventory: { href: stockHref("inventory"), title: tr("common.inventory") },
  suppliers: { href: stockHref("suppliers"), title: tr("common.suppliers") },
  places: { href: stockHref("places"), title: tr("common.storage_places") },
  staff: { href: "#/staff/employees", title: tr("settings.employees") },
  customers: { href: "#/sales/customers", title: tr("common.customers") },
};

/** Список с запросом; без запроса («приход») — просто список. */
export const listHref = (list: string, q: string, id?: string) => {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (id) p.set("id", id);
  const query = p.toString();
  return `${LISTS[list].href}${query ? `?${query}` : ""}`;
};

const dots = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** Находка сервера — строкой: название, пояснение, сумма или дата, адрес. */
export function hitRow(h: SearchHit): SearchRow {
  const row = { key: h.id };
  switch (h.kind) {
    case "product": {
      const stock = !h.qty ? tr("search.none_in_stock") : h.sizes.length ? tr("search.sizes", { sizes: h.sizes.join(", ") }) : tr("search.in_stock", { qty: h.qty });
      return {
        ...row,
        icon: "tag",
        title: h.name,
        sub: dots([...h.notes, stock, h.places.length ? tr("search.place", { places: h.places.join(", ") }) : null]),
        side: h.amount === null ? undefined : formatMoney(h.amount),
        href: `${stockHref("products", h.id)}${h.sku_id ? `?sku=${h.sku_id}` : ""}`,
      };
    }
    case "sale":
    case "return":
      return {
        ...row,
        icon: "sales",
        title: `${h.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(h.kind, h.number)}`,
        sub: dots([h.at && formatDateTime(h.at), ...h.notes]),
        side: h.amount === null ? undefined : formatMoney(h.kind === "return" ? -h.amount : h.amount),
        href: `#/sales/checks/${h.id}`,
      };
    case "supplier":
      return { ...row, icon: "stock", title: h.name, sub: dots(h.notes), href: listHref("suppliers", h.name, h.id) };
    case "place":
      return { ...row, icon: "stock", title: h.name, sub: dots(h.notes), href: listHref("places", h.name, h.id) };
    case "customer":
      return { ...row, icon: "user", title: h.name, sub: dots(h.notes.map(formatPhone)), href: `#/sales/customers/${h.id}` };
    case "employee":
      return {
        ...row,
        icon: "user",
        title: h.name,
        sub: dots(h.notes),
        pill: h.status === "closed" ? { kind: "mute", text: tr("staff.access_closed") } : undefined,
        href: `#/staff/employees/${h.id}`,
      };
    default: {
      const kind = KIND_BY_TYPE[h.kind];
      const status = h.status ?? "";
      return {
        ...row,
        icon: "doc",
        title: `${kind ? KINDS[kind].title : tr("common.inventory")} № ${noText(h.number)}`,
        sub: dots([h.at && dmy(h.at), ...h.notes]),
        // Проведён — обычное состояние, отметки не нужно.
        pill: status === "posted" || !STATUS_TEXT[status] ? undefined : { kind: STATUS_PILL[status], text: STATUS_TEXT[status] },
        href: stockHref(kind ?? "inventory", h.id),
      };
    }
  }
}

export function resultSections(r: SearchResult): SearchSection[] {
  return r.groups.map((g) => ({
    key: g.kind,
    title: GROUP_TITLE[g.kind] ?? "",
    rows: g.hits.map(hitRow),
    more: g.more.map((m) => ({
      key: m.list,
      // У документов список у каждого вида свой.
      label: g.kind === "documents" ? tr("search.show_all_of", { list: LISTS[m.list].title }) : tr("search.show_all"),
      href: listHref(m.list, m.q),
    })),
  }));
}

interface Page {
  title: string;
  /** Где находится: «Склад», «Настройки › Печать». */
  path?: string;
  href: string;
  icon: IconName;
}

/** Карточки настроек, которые ищут по названию, а не по вкладке. */
const SETTINGS: Record<string, string[]> = {
  company: [tr("settings.store"), tr("settings.organization"), tr("settings.bank_details"), tr("settings.sales_way"), tr("settings.contacts"), tr("settings.numbers_rounding"), tr("settings.region")],
  security: [tr("settings.autolock"), tr("settings.wrong_pin"), tr("settings.confirm_till"), tr("settings.confirm_stock")],
  customers: [tr("customers.form"), tr("customers.rules_and_consent"), tr("customers.invitation")],
  print: [tr("settings.check_printer"), tr("settings.label_printer"), tr("settings.product_labels"), tr("settings.place_marks"), tr("settings.a4_docs")],
  sync: [tr("settings.link_state"), tr("settings.backups"), tr("settings.export_data"), tr("settings.this_computer")],
  look: [tr("kit.theme"), tr("settings.text_size"), tr("settings.my_tables"), tr("settings.menu_left")],
};

const ANALYTICS: [string, string][] = [
  ["overview", tr("analytics.tab_overview")],
  ["goods", tr("analytics.tab_goods")],
  ["stock", tr("analytics.tab_stock")],
  ["sizes", tr("analytics.tab_sizes")],
  ["sellers", tr("analytics.tab_sellers")],
];

/** Разделы, вкладки и настройки, которые сотруднику доступны; вкладок «скоро» нет. */
export function pagesOf(me: Pick<Me, "menu" | "permissions">): Page[] {
  const can = (p: string) => me.permissions.includes(p);
  const name = (s: string) => me.menu.find((m) => m.section === s)?.title;
  const settings = tr("settings.settings");
  const tabs = settingsTabs(me.permissions).filter((t) => t.href);
  return [
    ...me.menu.map((m): Page => ({ title: m.title, href: `#/${m.section}`, icon: m.section })),
    ...(name("stock") ? stockTabs({ me: me as Me }).map((t): Page => ({ title: t.label, path: name("stock"), href: t.href, icon: "stock" })) : []),
    ...(name("sales") && can("sales.receipts.view") ? [{ title: tr("sales.checks"), path: name("sales"), href: "#/sales", icon: "sales" as const }] : []),
    ...(name("sales") && can("sales.orders.manage") ? [{ title: tr("sales.online_orders"), path: name("sales"), href: "#/sales/orders", icon: "sales" as const }] : []),
    ...(name("sales") && can("sales.promos.manage") ? [{ title: tr("sales.promos"), path: name("sales"), href: "#/sales/promos", icon: "sales" as const }] : []),
    ...(name("sales") && can("sales.customers.view") ? [{ title: tr("common.customers"), path: name("sales"), href: "#/sales/customers", icon: "sales" as const }] : []),
    ...(name("money") && can("money.cash.view") ? [{ title: tr("kit.till"), path: name("money"), href: "#/money", icon: "money" as const }] : []),
    ...(name("money") && can("money.expenses.manage") ? [{ title: tr("money.expenses"), path: name("money"), href: "#/money/expenses", icon: "money" as const }] : []),
    ...(name("money") && can("money.profit.view") ? [{ title: tr("money.profit"), path: name("money"), href: "#/money/profit", icon: "money" as const }] : []),
    ...(name("analytics") ? ANALYTICS.map(([key, title]): Page => ({ title, path: name("analytics"), href: `#/analytics/${key}`, icon: "analytics" })) : []),
    ...(name("staff") && can("staff.view") ? [{ title: tr("settings.employees"), path: name("staff"), href: "#/staff", icon: "staff" as const }] : []),
    ...(name("staff") && can("staff.timesheet.view") ? [{ title: tr("settings.timesheet_and_pay"), path: name("staff"), href: "#/staff/timesheet", icon: "staff" as const }] : []),
    ...(name("assistant") ? [{ title: tr("assistant.kb"), path: name("assistant"), href: KB_HASH, icon: "assistant" as const }] : []),
    ...(name("assistant") && can("ai.tickets.all") ? [{ title: tr("assistant.tickets"), path: name("assistant"), href: TICKETS_HASH, icon: "assistant" as const }] : []),
    ...tabs.map((t): Page => ({ title: t.label, path: settings, href: t.href ?? "", icon: "settings" })),
    ...tabs.flatMap((t) => (SETTINGS[t.key] ?? []).map((title): Page => ({ title, path: `${settings} › ${t.label}`, href: t.href ?? "", icon: "settings" }))),
  ];
}

/** Каждое слово запроса — в названии или пути; начало названия — первым. */
export function findPages(pages: Page[], q: string): SearchSection[] {
  const text = fold(q.trim());
  if (text.length < 2) return [];
  const words = text.split(/\s+/);
  const starts = (p: Page) => fold(p.title).startsWith(text);
  const found = pages.filter((p) => {
    const hay = fold(p.title);
    const path = fold(p.path ?? "");
    // Одно «настройки» — это раздел, а не все его карточки: в самом названии должно быть хотя бы одно слово.
    return words.some((w) => hay.includes(w)) && words.every((w) => hay.includes(w) || path.includes(w));
  });
  const rows = [...found.filter(starts), ...found.filter((p) => !starts(p))].slice(0, SHOWN);
  return rows.length
    ? [{ key: "pages", title: tr("search.pages"), rows: rows.map((p) => ({ key: `${p.href} ${p.title}`, icon: p.icon, title: p.title, sub: p.path, href: p.href })) }]
    : [];
}

/** Запомнить в «Последних запросах»: кодам и телефонам там не место. */
export const keepsRecent = (q: string) => q.length >= 2 && q.replace(/\D/g, "").length < 8;
