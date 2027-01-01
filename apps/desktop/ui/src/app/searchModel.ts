import { dmy, fold, formatDateTime, formatMoney, formatPhone, type IconName, type SearchRow, type SearchSection } from "@retail/ui-kit";
import type { Me, SearchHit, SearchResult } from "../api/client";
import { tr } from "../i18n";
import { receiptNo } from "../modules/sales/Receipts";
import { orderHref, orderNo, statusText, statusTone } from "../modules/sales/orders/model";
import { printParts, securityParts, settingsTabs, type PrintPart, type SecurityPart } from "../modules/settings/tabs";
import { KB_HASH, TICKETS_HASH } from "../modules/assistant/links";
import { stockTabs } from "../modules/stock/StockSection";
import { KIND_BY_TYPE, KINDS, stockHref } from "../modules/stock/kinds";
import { STATUS_PILL, STATUS_TEXT } from "../modules/stock/inventory/text";
import { noText } from "./docNumber";
import { partnersHref } from "../modules/partners/links";
import { partnersTabs } from "../modules/partners/PartnersSection";

/** Общий поиск (ТЗ §9.10, ADR-0056): что показать и куда вести. Данные и права на них — с сервера. */

/** Разделов и настроек в группе. */
const SHOWN = 5;

const GROUP_TITLE: Record<string, string> = {
  products: tr("common.goods"),
  checks: tr("sales.checks"),
  orders: tr("sales.online_orders"),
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
  orders: { href: "#/sales/orders", title: tr("sales.online_orders") },
  receipt: { href: stockHref("receipts"), title: KINDS.receipts.tab },
  writeoff: { href: stockHref("writeoffs"), title: KINDS.writeoffs.tab },
  revalue: { href: stockHref("revaluations"), title: KINDS.revaluations.tab },
  inventory: { href: stockHref("inventory"), title: tr("common.inventory") },
  suppliers: { href: partnersHref("suppliers"), title: tr("common.suppliers") },
  places: { href: stockHref("places"), title: tr("common.storage_places") },
  staff: { href: "#/staff/employees", title: tr("settings.employees") },
  customers: { href: partnersHref("customers"), title: tr("common.customers") },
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
    case "order":
      return {
        ...row,
        icon: "sales",
        title: tr("orders.order_no", { no: orderNo(h.number ?? 0) }),
        sub: dots([h.at && formatDateTime(h.at), ...h.notes]),
        side: h.amount === null ? undefined : formatMoney(h.amount),
        pill: h.status ? { kind: statusTone(h.status), text: statusText(h.status) } : undefined,
        href: orderHref(h.id),
      };
    case "supplier":
      return { ...row, icon: "partners", title: h.name, sub: dots(h.notes), href: listHref("suppliers", h.name, h.id) };
    case "place":
      return { ...row, icon: "stock", title: h.name, sub: dots(h.notes), href: listHref("places", h.name, h.id) };
    case "customer":
      return { ...row, icon: "user", title: h.name, sub: dots(h.notes.map(formatPhone)), href: partnersHref("customers", h.id) };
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
  /** Строки карточки настроек: найдена по строке — она в пути. */
  rows?: string[];
  /** Другие слова, которыми ищут. */
  words?: string;
}

/** Карточка настроек: название и строки в ней — ищут и «Принтер этикеток», и «Часы работы» (замечание 599). */
type Card = [title: string, ...rows: string[]];
const SETTINGS: Record<string, Card[]> = {
  company: [
    [tr("settings.store"), tr("common.store_name"), tr("settings.work_time"), tr("settings.open_time"), tr("settings.days_off")],
    [tr("settings.organization"), tr("settings.legal_form"), tr("settings.legal_name"), tr("common.bin_iin"), tr("settings.vat_payer"), tr("settings.vat_rate")],
    [tr("settings.bank_details"), tr("settings.bank"), tr("settings.iban"), tr("settings.bic")],
    [tr("settings.contacts"), tr("common.phone"), tr("settings.city"), tr("common.address")],
  ],
  general: [
    [tr("settings.numbers_rounding"), tr("settings.price_decimals"), tr("settings.percent_decimals"), tr("settings.price_rounding")],
    [tr("settings.sales_way"), tr("settings.sales_share")],
    [tr("common.inventory"), tr("settings.inventory_sales"), tr("settings.inventory_sell"), tr("settings.inventory_stop")],
    [tr("settings.region"), tr("common.country"), tr("settings.currency"), tr("settings.time_zone"), tr("settings.app_language")],
  ],
  security: [
    [tr("settings.autolock"), tr("settings.autolock_after"), tr("settings.phone_lock"), tr("settings.lock_after_shift")],
    [tr("settings.wrong_pin"), tr("settings.wrong_pin_after"), tr("settings.wrong_pin_notice")],
    [tr("settings.sign_in"), tr("settings.sign_in_how"), tr("settings.owner_password")],
    [tr("settings.protection"), tr("settings.check_pins"), tr("settings.check_money")],
    [tr("settings.devices_of_store"), tr("settings.device_unlink")],
    [tr("settings.tills"), tr("settings.till_own"), tr("settings.till_shared")],
    [tr("settings.this_computer"), tr("settings.unlink_line")],
    [tr("settings.test_tools"), tr("settings.pin_free")],
  ],
  customers: [
    [tr("customers.form")],
    [tr("customers.rules_and_consent"), tr("customers.rules"), tr("customers.pd_consent"), tr("customers.ask_marketing"), tr("customers.keep")],
    [tr("customers.invitation"), tr("customers.link"), tr("customers.message"), tr("customers.poster")],
  ],
  print: [
    [tr("settings.check_printer"), tr("settings.tape"), tr("settings.after_payment"), tr("settings.test_print")],
    [tr("kit.check"), tr("settings.check_footer"), tr("settings.check_text_size"), tr("settings.logo"), tr("settings.return_copy")],
    [tr("settings.label_printer"), tr("settings.label_paper")],
    [tr("settings.product_labels"), tr("settings.default_kind"), tr("settings.after_receipt"), tr("settings.label_price"), tr("settings.label_shop"), tr("settings.label_fields")],
    [tr("settings.place_marks"), tr("settings.default_mark"), tr("settings.mark_fields")],
    [tr("settings.a4_docs"), tr("settings.doc_logo"), tr("settings.doc_signature_lines"), tr("settings.margins")],
    [tr("settings.default_form"), tr("common.receipt"), tr("settings.inventory"), tr("settings.shift")],
  ],
  sync: [
    [tr("settings.link_state"), tr("settings.unsent"), tr("settings.program_server"), tr("settings.offline_work")],
    [tr("settings.backups"), tr("settings.new_copy"), tr("settings.restore_from_copy")],
    [tr("settings.export_data")],
    [tr("settings.test_tools"), tr("settings.offline_test")],
  ],
  look: [[tr("kit.theme")], [tr("settings.text_size")], [tr("settings.home_blocks")], [tr("settings.my_tables")], [tr("settings.menu_left")], [tr("settings.start"), tr("settings.start_animation"), tr("settings.name_font")]],
};

/** Карточки «Конфиденциальности и безопасности» — каждая в своей части (ADR-0109). */
const SECURITY_AT: Record<string, SecurityPart> = {
  [tr("settings.autolock")]: "login",
  [tr("settings.wrong_pin")]: "login",
  [tr("settings.sign_in")]: "login",
  [tr("settings.protection")]: "overview",
  [tr("settings.devices_of_store")]: "devices",
  [tr("settings.tills")]: "devices",
  [tr("settings.this_computer")]: "devices",
  [tr("settings.test_tools")]: "login",
};

/** Карточки «Печати» — каждая в своей части (ADR-0112 п. 10). */
const PRINT_AT: Record<string, PrintPart> = {
  [tr("settings.label_printer")]: "labels",
  [tr("settings.product_labels")]: "labels",
  [tr("settings.place_marks")]: "labels",
  [tr("settings.a4_docs")]: "docs",
  [tr("settings.default_form")]: "docs",
};

/** Как ещё ищут вкладку: «роль», «права», «телеграм». */
const TAB_WORDS: Record<string, string> = {
  company: tr("search.words_company"),
  general: tr("search.words_general"),
  customers: tr("search.words_customers"),
  roles: tr("search.words_roles"),
  security: `${tr("search.words_security")} ${tr("search.words_devices")}`,
  notify: tr("search.words_notify"),
  print: tr("search.words_print"),
  sync: tr("search.words_sync"),
  look: tr("search.words_look"),
};

const ANALYTICS: [string, string][] = [
  ["overview", tr("analytics.tab_overview")],
  ["goods", tr("analytics.tab_goods")],
  ["stock", tr("analytics.tab_stock")],
  ["sizes", tr("analytics.tab_sizes")],
  ["sellers", tr("analytics.tab_sellers")],
];

/** Прежнее название раздела: по нему ищут и дальше (ADR-0100). */
const SECTION_WORDS: Partial<Record<Me["menu"][number]["section"], string>> = { money: tr("search.words_money") };

/** Разделы, вкладки и настройки, которые сотруднику доступны; вкладок «скоро» нет. */
/** `tests` — на этом компьютере есть «Средства проверки» (замечание 1316). */
export function pagesOf(me: Pick<Me, "menu" | "permissions">, phone = false, tests = false): Page[] {
  const can = (p: string) => me.permissions.includes(p);
  const name = (s: string) => me.menu.find((m) => m.section === s)?.title;
  const settings = tr("settings.settings");
  const tabs = settingsTabs(me.permissions, phone).filter((t) => t.href);
  const parts = securityParts(me.permissions, phone);
  return [
    ...me.menu.map((m): Page => ({ title: m.title, href: `#/${m.section}`, icon: m.section, words: SECTION_WORDS[m.section] })),
    ...(name("stock") ? stockTabs({ me: me as Me }).map((t): Page => ({ title: t.label, path: name("stock"), href: t.href, icon: "stock" })) : []),
    ...(name("sales") && can("sales.receipts.view") ? [{ title: tr("sales.checks"), path: name("sales"), href: "#/sales", icon: "sales" as const }] : []),
    ...(name("sales") && can("sales.orders.manage") ? [{ title: tr("sales.online_orders"), path: name("sales"), href: "#/sales/orders", icon: "sales" as const }] : []),
    ...(name("sales") && can("sales.promos.manage") ? [{ title: tr("sales.promos"), path: name("sales"), href: "#/sales/promos", icon: "sales" as const }] : []),
    ...(name("partners") ? partnersTabs(me).map((t): Page => ({ title: t.label, path: name("partners"), href: t.href, icon: "partners" })) : []),
    ...(name("money") && can("money.cash.view") ? [{ title: tr("kit.till"), path: name("money"), href: "#/money", icon: "money" as const }] : []),
    ...(name("money") && can("money.expenses.manage") ? [{ title: tr("money.expenses"), path: name("money"), href: "#/money/expenses", icon: "money" as const }] : []),
    ...(name("money") && can("money.profit.view") ? [{ title: tr("money.profit"), path: name("money"), href: "#/money/profit", icon: "money" as const }] : []),
    ...(name("analytics") ? ANALYTICS.map(([key, title]): Page => ({ title, path: name("analytics"), href: `#/analytics/${key}`, icon: "analytics" })) : []),
    ...(name("staff") && can("staff.view") ? [{ title: tr("settings.employees"), path: name("staff"), href: "#/staff", icon: "staff" as const }] : []),
    ...(name("staff") && can("staff.timesheet.view") ? [{ title: tr("settings.timesheet_and_pay"), path: name("staff"), href: "#/staff/timesheet", icon: "staff" as const }] : []),
    ...(name("assistant") ? [{ title: tr("assistant.kb"), path: name("assistant"), href: KB_HASH, icon: "assistant" as const }] : []),
    ...(name("assistant") && can("ai.tickets.all") ? [{ title: tr("assistant.tickets"), path: name("assistant"), href: TICKETS_HASH, icon: "assistant" as const }] : []),
    ...tabs.map((t): Page => ({ title: t.label, path: settings, href: t.href ?? "", icon: "settings", words: TAB_WORDS[t.key] })),
    ...tabs.flatMap((t) =>
      (SETTINGS[t.key] ?? []).flatMap(([title, ...rows]): Page[] => {
        // «Внешний вид» есть у каждого, а «Запуск программы» в нём — по праву «Компания» (ADR-0112).
        if (title === tr("settings.start") && !can("settings.company")) return [];
        // «Устройства» открыты и по праву «Компания» — ради этого компьютера; у телефона он в «Этом телефоне».
        if ((title === tr("settings.devices_of_store") || title === tr("settings.tills")) && !can("settings.devices")) return [];
        if (title === tr("settings.this_computer") && phone) return [];
        if (title === tr("settings.test_tools") && !tests) return [];
        // Части нет — нет и права: в поиске карточки не показывать.
        const part = t.key === "security" ? parts.find((p) => p.key === SECURITY_AT[title]) : t.key === "print" ? printParts().find((p) => p.key === (PRINT_AT[title] ?? "checks")) : t;
        return part ? [{ title, rows, path: `${settings} › ${t.label}`, href: part.href ?? "", icon: "settings" }] : [];
      }),
    ),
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
  // По строке карточки и другим словам — после найденного по названию.
  const inside = pages.flatMap((p): Page[] => {
    if (found.includes(p)) return [];
    const row = p.rows?.find((r) => words.every((w) => fold(r).includes(w)));
    if (row) return [{ ...p, path: `${p.path} › ${row}` }];
    return p.words && words.every((w) => fold(p.words ?? "").includes(w)) ? [p] : [];
  });
  const rows = [...found.filter(starts), ...found.filter((p) => !starts(p)), ...inside].slice(0, SHOWN);
  return rows.length
    ? [{ key: "pages", title: tr("search.pages"), rows: rows.map((p) => ({ key: `${p.href} ${p.title}`, icon: p.icon, title: p.title, sub: p.path, href: p.href })) }]
    : [];
}

/** Запомнить в «Последних запросах»: кодам и телефонам там не место. */
export const keepsRecent = (q: string) => q.length >= 2 && q.replace(/\D/g, "").length < 8;
