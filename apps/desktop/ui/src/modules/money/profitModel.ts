import { formatMoney, formatPercentBp, monthOf, periodDates, periodText, todayIso } from "@retail/ui-kit";
import type { ProfitMonth } from "../../api/client";
import { tr } from "../../i18n";
import { monthChoices } from "./months";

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

/** Сроки «Прибыли»: пусто — текущий месяц, дни, квартал, год и прошлые месяцы; любые другие даты — в календаре. */
export function profitTerms(current: string): [string, string][] {
  const [now, ...before] = monthChoices(current, 23);
  return [["", now?.[1] ?? ""], ...["today", "yesterday", "7", "30"].map((v): [string, string] => [v, periodText(v)]), ["quarter", tr("money.quarter")], ["year", tr("money.year")], ...before];
}

/** Что выбрано: `ask` — период для сервера, `month` — месяц, если показан один, `text` — подпись. */
export function profitPeriod(value: string, today = todayIso()): { ask: string; month: string | null; text: string } {
  const current = today.slice(0, 7);
  const text = profitTerms(current).find(([v]) => v === value)?.[1] ?? periodText(value);
  if (value === "quarter" || value === "year") return { ask: value, month: null, text };
  const month = monthOf(value || current);
  if (/^\d{4}-\d{2}$/.test(month)) return { ask: value && month, month, text };
  const { from, to } = periodDates(value, today);
  return { ask: `${from}..${to}`, month: null, text };
}

/** `partial` — свои даты: расходов и чистой прибыли в отчёте нет (ADR-0132). `one` — выбранный месяц, если показан один: расходы открываются за него. `zero` — как показать нулевую сумму. */
export function profitLines(months: ProfitMonth[], one: string | null, zero = "—", partial = false): ProfitLine[] {
  const money = (key: string, title: string, of: (m: ProfitMonth) => number, href: string | null = null, strong = false): ProfitLine => {
    const amounts = months.map(of);
    return { key, title, amounts, texts: amounts.map((n) => (n ? formatMoney(n) : zero)), href, strong };
  };
  // Нет чеков или скидок (и месяц, закрытый прежней версией) — прочерк.
  const plain = (key: string, title: string, of: (m: ProfitMonth) => string | null): ProfitLine => ({ key, title, amounts: null, texts: months.map((m) => of(m) ?? "—"), href: null });
  const categories = new Map(months.flatMap((m) => m.expenses.map((e) => [e.category_id, e.name] as const)));
  const expenses = (id: string) => `#/money/expenses?${new URLSearchParams({ category: id, ...(one ? { month: one } : {}) }).toString()}`;
  return [
    money("sales", tr("common.sales"), (m) => m.sales, "#/sales"),
    money("returns", tr("common.returns"), (m) => -m.returns, "#/sales"),
    money("revenue", tr("common.revenue"), (m) => m.revenue, null, true),
    money("cogs", tr("money.cogs"), (m) => -m.cogs),
    ...(months.some((m) => m.without_cost) ? [money("without_cost", tr("money.without_cost"), (m) => -m.without_cost)] : []),
    money("gross", tr("money.gross"), (m) => m.gross, null, true),
    plain("margin", tr("money.margin"), (m) => (m.gross_margin_bp === null ? null : formatPercentBp(m.gross_margin_bp))),
    ...[...categories].map(([id, name]) => money(id, name, (m) => -(m.expenses.find((e) => e.category_id === id)?.amount ?? 0), expenses(id))),
    money("writeoffs", tr("money.writeoffs"), (m) => -m.writeoffs, "#/stock/writeoffs"),
    ...(partial
      ? []
      : [
          money("net", tr("money.net"), (m) => m.net, null, true),
          plain("net_margin", tr("money.net_margin"), (m) => (m.net_margin_bp === null ? null : formatPercentBp(m.net_margin_bp))),
        ]),
    plain("checks", tr("money.checks_count"), (m) => (m.checks ? String(m.checks) : null)),
    plain("avg_check", tr("money.avg_check"), (m) => (m.avg_check === null ? null : formatMoney(m.avg_check))),
    plain("discounts", tr("money.discounts_given"), (m) => (m.discounts ? formatMoney(m.discounts) : null)),
  ];
}
