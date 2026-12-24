import { dmy, plural, type KitKey } from "@retail/ui-kit";
import { API_BASE, type Customer, type CustomerEvent, type CustomerScale, type SignupInvite } from "../../api/client";
import { tr, trForms, type StringKey } from "../../i18n";

export const CUSTOMER_FORMS: [string, string, string] = trForms("customers.forms");

/** «Серикова Айжан» — фамилия первой, как в списке сервера. */
export const customerName = (c: { first_name: string; last_name: string | null }) => [c.last_name, c.first_name].filter(Boolean).join(" ");

/** «20 ноября» — день рождения без года; на входе `ГГГГ-ММ-ДД` или `ММ-ДД`. */
export function birthdayText(iso: string): string {
  const [m, d] = iso.split("-").slice(-2).map(Number);
  return tr("customers.day_month", { day: d, month: tr("customers.months_of").split("|")[m - 1] ?? "" });
}

/** Размеры — в порядке шкал магазина: «Обувь: 37 · Одежда: 44». */
export const sizesText = (sizes: Customer["sizes"], scales: CustomerScale[]) =>
  scales.flatMap((s) => (sizes[s.id] ? [`${s.name}: ${sizes[s.id]}`] : [])).join(" · ");

/** Версия правил: «24.12.2026», вторая за день («2026-12-24.2») — «24.12.2026 (2)». */
export function rulesVersion(v: string): string {
  const [day, n] = v.split(".");
  return n ? `${dmy(day)} (${n})` : dmy(day);
}

/** Адрес страницы регистрации — на сервере учёта: телефон покупателя видит его, а не компьютер магазина. */
export const signupLink = (invite: SignupInvite, source: "qr" | "link") => `${API_BASE}${invite.path}?s=${source}`;

/** Страница, на которой покупатель принимает новые правила: код показывает касса. */
export const rulesLink = (invite: SignupInvite, customerId: string) => `${API_BASE}${invite.path}?c=${customerId}`;

const FIELDS: Record<string, StringKey> = {
  first_name: "staff.first_name",
  last_name: "staff.last_name",
  phone: "suppliers.phone",
  birth_date: "staff.birth_date",
  sizes: "customers.sizes",
  city: "customers.city",
  email: "customers.email",
  preferences: "customers.note",
  marketing: "customers.mailing",
};
const EVENTS: Record<string, StringKey> = {
  register: "customers.event_register",
  update: "customers.event_update",
  rules: "customers.event_rules",
  erase: "customers.event_erase",
  expired: "customers.event_expired",
};
const CONFIRMED: Record<string, StringKey | KitKey> = { pin: "kit.pin", badge: "receipt.badge" };

/** Строка «Истории»: журнал хранит только названия полей, без значений — личных данных в нём нет. */
export function customerEvent(h: CustomerEvent): { action: string; author: string; confirmed: string; note: string } {
  const action = EVENTS[h.event];
  const confirmed = CONFIRMED[h.confirmed_by];
  return {
    action: action ? tr(action) : h.event,
    author: h.author ?? tr("customers.self"),
    confirmed: confirmed ? tr(confirmed) : "—",
    note: h.fields.map((f) => (FIELDS[f] ? tr(FIELDS[f]) : f)).join(", ") || "—",
  };
}

export const customersCount = (n: number) => `${n} ${plural(n, CUSTOMER_FORMS)}`;
