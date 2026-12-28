import type { CartLineInput, CheckView } from "../../api/client";

/**
 * Ответ на оплату потерялся, а чек на экране успели изменить (замечание 1101): что из него уже продано, а что нет.
 * `rest` — добавленное после оплаты, без ручной скидки: её подтверждали для прежнего чека; `gone` — в проведённом чеке
 * есть то, чего на экране уже нет.
 */
export function afterPosted(cart: CartLineInput[], posted: Pick<CheckView, "lines">): { rest: CartLineInput[]; gone: boolean } {
  const sold = new Map<string, number>();
  for (const l of posted.lines) sold.set(l.sku_id, (sold.get(l.sku_id) ?? 0) + l.qty);
  const rest = cart.flatMap((l) => {
    const was = sold.get(l.sku_id) ?? 0;
    const used = Math.min(was, l.qty);
    sold.set(l.sku_id, was - used);
    return l.qty > used ? [{ sku_id: l.sku_id, qty: l.qty - used, discount: 0, discount_bp: null }] : [];
  });
  return { rest, gone: [...sold.values()].some((n) => n > 0) };
}
