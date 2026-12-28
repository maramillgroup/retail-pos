// Сервер учёта бывает старше программы: обновляют его раньше компьютеров, но пробные сборки ставят и наоборот. Поля,
// которых он ещё не знает, получают значения нового магазина — окно не остаётся пустым (замечание 478).
import type { Me } from "./generated/Me";
import type { PrintSettings } from "./generated/PrintSettings";

/** «PIN и защита» нового магазина — как `SecuritySettings::default()` на сервере. */
const SECURITY: Me["security"] = {
  autolock_min: 30,
  lock_after_shift: false,
  pin_attempts: 5,
  pin_pause_min: 5,
  confirm: ["unpost", "return", "cash", "discount", "receipt", "writeoff", "inventory", "price"],
};

export type ServerMe = Omit<Me, "security" | "own_device"> & Partial<Pick<Me, "security" | "own_device">>;

export const withSecurity = (me: ServerMe): Me => ({ ...me, own_device: me.own_device ?? false, security: me.security ?? SECURITY });

export const withForms = (p: PrintSettings): PrintSettings => ({ ...p, a4_forms: p.a4_forms ?? {} });
