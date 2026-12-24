import { formatMoney, formatPercentBp } from "@retail/ui-kit";
import type { ProfitMonth } from "../../api/client";
import { tr } from "../../i18n";

/** Строка «Прибыли и убытков»: значения по месяцам, как на экране. Суммы посчитал сервер. */
export interface ProfitLine {
  key: string;
  title: string;
  /** Тиыны со знаком: расходы и себестоимость — с минусом; `null` — процент. */
  amounts: number[] | null;
  texts: string[];
  strong?: boolean;
  /** Куда ведёт строка: из чего она сложилась. */
  href: string | null;
}

/** `one` — выбранный месяц, если показан один: расходы открываются за него. */
export function profitLines(months: ProfitMonth[], one: string | null): ProfitLine[] {
  const money = (key: string, title: string, of: (m: ProfitMonth) => number, href: string | null = null, strong = false): ProfitLine => {
    const amounts = months.map(of);
    return { key, title, amounts, texts: amounts.map((n) => (n ? formatMoney(n) : "—")), href, strong };
  };
  const categories = new Map(months.flatMap((m) => m.expenses.map((e) => [e.category_id, e.name] as const)));
  const expenses = (id: string) => `#/money/expenses?${new URLSearchParams({ category: id, ...(one ? { month: one } : {}) }).toString()}`;
  return [
    money("sales", tr("common.sales"), (m) => m.sales, "#/sales"),
    money("returns", tr("common.returns"), (m) => -m.returns, "#/sales"),
    money("revenue", tr("common.revenue"), (m) => m.revenue, null, true),
    money("cogs", tr("money.cogs"), (m) => -m.cogs),
    ...(months.some((m) => m.without_cost) ? [money("without_cost", tr("money.without_cost"), (m) => -m.without_cost)] : []),
    money("gross", tr("money.gross"), (m) => m.gross, null, true),
    {
      key: "margin",
      title: tr("money.margin"),
      amounts: null,
      texts: months.map((m) => (m.gross_margin_bp === null ? "—" : formatPercentBp(m.gross_margin_bp))),
      href: null,
    },
    ...[...categories].map(([id, name]) => money(id, name, (m) => -(m.expenses.find((e) => e.category_id === id)?.amount ?? 0), expenses(id))),
    money("writeoffs", tr("money.writeoffs"), (m) => -m.writeoffs, "#/stock/writeoffs"),
    money("net", tr("money.net"), (m) => m.net, null, true),
  ];
}
