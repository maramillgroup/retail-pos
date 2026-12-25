import { RequestError, type Me } from "../../api/client";
import { stockHref } from "./kinds";

/** Окружение экранов склада: сессия, права, выход на экран блокировки при истёкшей сессии. */
export interface StockEnv {
  session: string;
  me: Me;
  onLock: (reason: string | null) => void;
}

export function can(env: Pick<StockEnv, "me">, permission: string): boolean {
  return env.me.permissions.includes(permission);
}

/** Строка с товаром открывает его карточку целиком; без права на товары строка не нажимается. */
export function productRows(permissions: string[]): ((row: { product_id: string }) => string) | undefined {
  return permissions.includes("stock.products.view") ? (r) => stockHref("products", r.product_id) : undefined;
}

/** Текст ошибки для экрана; истёкшая сессия — экран блокировки (тогда `null`). */
export function errorText(env: StockEnv, e: unknown, fallback: string): string | null {
  if (e instanceof RequestError && e.status === 401) {
    env.onLock(null);
    return null;
  }
  // Нет связи — одна общая плашка каркаса, без второй красной на экране (замечание 193).
  if (e instanceof RequestError && e.offline) return null;
  return e instanceof RequestError ? e.message : fallback;
}
