import type { Me } from "@desktop/api/client";
import type { Section } from "@desktop/api/generated/Section";
import { KB_HASH, TICKETS_HASH } from "@desktop/modules/assistant/links";
import { historyTab, type HistoryPart } from "@desktop/modules/history/model";
import { partnersTabs } from "@desktop/modules/partners/PartnersSection";
import { settingsTabs } from "@desktop/modules/settings/tabs";
import { stockTabs } from "@desktop/modules/stock/StockSection";
import { tr } from "../i18n";

export interface TabItem {
  key: string;
  label: string;
  href: string;
}

/** Подразделы — те же и по тем же правам, что в программе для компьютера. */
export function tabsOf(me: Me, section: Section): TabItem[] {
  const can = (p: string) => me.permissions.includes(p);
  const list = (items: [string, string, string, boolean][]): TabItem[] => items.filter((i) => i[3]).map(([key, label, href]) => ({ key, label, href }));
  // «История» — последней и только там, где есть что открыть (ADR-0135).
  const withHistory = (items: [string, string, string, boolean][], part: HistoryPart): TabItem[] => {
    const tabs = list(items);
    return tabs.length ? [...tabs, historyTab(part)] : tabs;
  };
  switch (section) {
    case "stock":
      return stockTabs({ me });
    case "sales":
      return withHistory([
        ["checks", tr("sales.checks"), "#/sales/checks", can("sales.receipts.view")],
        ["promos", tr("sales.promos"), "#/sales/promos", can("sales.promos.manage")],
        ["orders", tr("sales.online_orders"), "#/sales/orders", can("sales.orders.manage")],
      ], "sales");
    case "partners":
      return partnersTabs(me);
    case "money":
      return withHistory([
        ["cash", tr("kit.till"), "#/money/cash", can("money.cash.view")],
        ["expenses", tr("money.expenses"), "#/money/expenses", can("money.expenses.manage")],
        ["profit", tr("money.profit"), "#/money/profit", can("money.profit.view")],
      ], "money");
    case "analytics":
      return list([
        ["overview", tr("analytics.tab_overview"), "#/analytics/overview", true],
        ["goods", tr("analytics.tab_goods"), "#/analytics/goods", true],
        ["stock", tr("analytics.tab_stock"), "#/analytics/stock", true],
        ["sizes", tr("analytics.tab_sizes"), "#/analytics/sizes", true],
        ["sellers", tr("analytics.tab_sellers"), "#/analytics/sellers", true],
      ]);
    // «Мой профиль» — у каждого: владельцу последним, остальным первым.
    case "staff": {
      const own: [string, string, string, boolean] = ["me", tr("app.my_profile"), "#/staff/me", true];
      const people = can("staff.view");
      return list([
        ...(people ? [] : [own]),
        ["employees", tr("settings.employees"), "#/staff/employees", can("staff.view")],
        ["timesheet", tr("settings.timesheet_and_pay"), "#/staff/timesheet", can("staff.timesheet.view")],
        ...(people ? [own] : []),
        ["history", tr("common.history"), "#/staff/history", people || can("staff.timesheet.view")],
      ]);
    }
    case "assistant":
      return list([
        ["chat", tr("assistant.chat"), "#/assistant", can("ai.chat")],
        ["kb", tr("assistant.kb"), KB_HASH, true],
        ["tickets", tr("assistant.tickets"), TICKETS_HASH, can("ai.tickets.all")],
      ]);
    case "settings":
      return settingsTabs(me.permissions, true).flatMap((t) => {
        const phone = { key: "phone", label: tr("m.phone_page"), href: "#/settings/phone" };
        const own = t.href && t.key ? [{ key: t.key, label: t.label, href: t.href }] : [];
        // «Этот телефон» — после вкладок компьютера, «История» — последней.
        return t.key === "look" ? [...own, phone] : own;
      });
    default:
      return [];
  }
}
