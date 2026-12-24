import { tr } from "../../i18n";

const NAMES = [tr("kit.month_1_cap"), tr("kit.month_2_cap"), tr("kit.month_3_cap"), tr("kit.month_4_cap"), tr("kit.month_5_cap"), tr("kit.month_6_cap"), tr("kit.month_7_cap"), tr("kit.month_8_cap"), tr("kit.month_9_cap"), tr("kit.month_10_cap"), tr("kit.month_11_cap"), tr("kit.month_12_cap")];

/** «2026-12» → «Декабрь 2026». */
export function monthTitle(m: string): string {
  return `${NAMES[Number(m.slice(5, 7)) - 1] ?? m} ${m.slice(0, 4)}`;
}

/** «2026-12» и −1 → «2026-11». */
export function shiftMonth(m: string, by: number): string {
  const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
}

/** Месяцы списком выбора: от `after` месяцев вперёд до `before` назад, новые сверху. */
export function monthChoices(current: string, before: number, after = 0): [string, string][] {
  return Array.from({ length: before + after + 1 }, (_, i) => shiftMonth(current, after - i)).map((m) => [m, monthTitle(m)]);
}
