import { periodDates, todayIso } from "@retail/ui-kit";
import type { CustomerScale } from "../../api/client";
import type { FilterDef, Option } from "../../app/filters";
import { tr } from "../../i18n";

/** Фильтры «Покупателей» — одни на компьютере и на телефоне (ADR-0101). */
export interface CustomerFilters {
  /** Дата регистрации. */
  period: string;
  birthday: string;
  purchases: string;
  idle_months: string;
  birthday_discount: string;
  marketing: string;
  size: string;
}

type Choice = Exclude<keyof CustomerFilters, "period" | "size">;

export const NO_CUSTOMER_FILTERS: CustomerFilters = { period: "", birthday: "", purchases: "", idle_months: "", birthday_discount: "", marketing: "", size: "" };

/** Фильтры с готовыми ответами: подпись, варианты и текст таблетки. */
const CHOICES: { key: Choice; label: string; options: [string, string][] }[] = [
  {
    key: "purchases",
    label: tr("customers.purchases_list"),
    options: [
      ["yes", tr("customers.has_purchases")],
      ["no", tr("customers.no_purchases")],
    ],
  },
  {
    key: "idle_months",
    label: tr("customers.idle"),
    options: [
      ["6", tr("customers.idle_6")],
      ["12", tr("customers.idle_12")],
      ["24", tr("customers.idle_24")],
      ["36", tr("customers.idle_36")],
    ],
  },
  {
    key: "birthday",
    label: tr("customers.birthday"),
    options: [
      ["week", tr("customers.next_7_days")],
      ["month", tr("customers.this_month")],
    ],
  },
  {
    key: "birthday_discount",
    label: tr("customers.birthday_discount"),
    options: [
      ["yes", tr("customers.received_this_year")],
      ["no", tr("customers.not_received_this_year")],
    ],
  },
  {
    key: "marketing",
    label: tr("customers.mailing"),
    options: [
      ["yes", tr("customers.agreed")],
      ["no", tr("customers.not_agreed")],
    ],
  },
];

export function customerQuery({ period, ...rest }: CustomerFilters, q: string) {
  return { ...rest, ...periodDates(period, todayIso()), idle_months: rest.idle_months ? Number(rest.idle_months) : null, q: q.trim() };
}

export const customerFilters = (scales: CustomerScale[]): FilterDef<CustomerFilters>[] => [
  { key: "period", label: tr("customers.registered"), at: "period", type: "period", chip: (period) => tr("customers.registered_chip", { period }) },
  ...CHOICES.map((c) => ({ ...c, at: "status" as const, type: "one" as const, chip: (text: string) => `${c.label}: ${text.toLowerCase()}` })),
  {
    key: "size",
    label: tr("customers.size"),
    at: "goods",
    type: "many",
    options: scales.flatMap((x) => x.values.map((v): Option => [v, v, x.name])),
    chip: (size) => tr("customers.size_chip", { size }),
  },
];
