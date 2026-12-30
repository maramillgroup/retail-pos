// Сервер учёта бывает старше программы: обновляют его раньше компьютеров, но пробные сборки ставят и наоборот. Поля,
// которых он ещё не знает, получают значения нового магазина — окно не остаётся пустым (замечание 478).
import { RIGHT, type ConfirmGroup } from "../app/security";
import type { Me } from "./generated/Me";
import type { PrintSettings } from "./generated/PrintSettings";

/** «PIN и защита» нового магазина — как `SecuritySettings::default()` на сервере. */
const SECURITY: Me["security"] = {
  autolock_min: 30,
  phone_lock_min: 0,
  lock_after_shift: false,
  pin_attempts: 5,
  pin_pause_min: 5,
  confirm: ["unpost", "return", "cash", "discount", "receipt", "writeoff", "inventory", "price"],
};
/** Что сервер до ADR-0119 подтверждал всегда. */
const ALWAYS: ConfirmGroup[] = ["no_stock", "promo", "customer_delete", "customer_private", "month", "payroll", "badges", "access", "roles", "devices", "backup"];

type Later = "security" | "own_device" | "denied" | "return_max";
export type ServerMe = Omit<Me, Later> & Partial<Pick<Me, Later>>;

/** До ADR-0119 подтверждения были общими у магазина и назывались разделами («return»), теперь — права роли. */
function confirms(s: Me["security"]): Me["security"] {
  const on = [...s.confirm, ...ALWAYS, ...(s.confirm.includes("cash") ? ["cash_out"] : [])];
  return { ...s, confirm: on.map((g) => RIGHT[g as ConfirmGroup] ?? g) };
}

export const withSecurity = (me: ServerMe): Me => {
  const security = me.security ?? SECURITY;
  return { ...me, own_device: me.own_device ?? false, denied: me.denied ?? [], return_max: me.return_max ?? null, security: me.denied ? security : confirms(security) };
};

export const withForms = (p: PrintSettings): PrintSettings => ({ ...p, a4_forms: p.a4_forms ?? {} });
