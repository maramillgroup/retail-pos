import { createContext, useContext, useMemo, type ComponentProps } from "react";
import { ConfirmDialog, PosConfirm } from "@retail/ui-kit";
import type { Me } from "../api/client";

/** Действия, для которых магазин сам решает, спрашивать ли бейдж или PIN-код («Настройки › PIN и защита», ADR-0068). */
export type ConfirmGroup = "unpost" | "return" | "cash" | "discount" | "remove_line" | "shift" | "receipt" | "writeoff" | "inventory" | "price";

/** Право, которое проверяет сервер у того, кто подтверждает. У «Удаления товара из чека» отдельного права нет. */
export const RIGHT: Record<ConfirmGroup, string | null> = {
  unpost: "stock.unpost",
  return: "pos.return",
  cash: "pos.cash_in_out",
  discount: "pos.discount.manual",
  remove_line: null,
  shift: "pos.shift.open_close",
  receipt: "stock.receipt.post",
  writeoff: "stock.writeoff.post",
  inventory: "stock.inventory.post",
  price: "stock.revalue.post",
};

type Actor = Pick<Me, "security" | "permissions"> & Partial<Pick<Me, "menu">>;

export const ActorContext = createContext<Actor | null>(null);

/** Меню и права вошедшего: ссылка туда, что для него закрыто, не показывается. */
export function useViewer(): Pick<Me, "menu" | "permissions"> | null {
  const actor = useContext(ActorContext);
  return useMemo(() => (actor?.menu ? { menu: actor.menu, permissions: actor.permissions } : null), [actor]);
}

/** Спрашивать ли бейдж или PIN-код: действие отмечено в настройках либо права у вошедшего нет — подтверждает другой. */
export function needsPin(actor: Actor | null, group: ConfirmGroup): boolean {
  const right = RIGHT[group];
  return !actor || actor.security.confirm.includes(group) || (right !== null && !actor.permissions.includes(right));
}

export function useNeedsPin(group: ConfirmGroup): boolean {
  return needsPin(useContext(ActorContext), group);
}

/** Окно подтверждения действия из списка «PIN и защита»: подтверждение выключено — тот же вопрос без PIN-кода. */
export function ActionConfirm({ group, ...rest }: { group: ConfirmGroup } & Omit<ComponentProps<typeof ConfirmDialog>, "pin">) {
  return <ConfirmDialog {...rest} pin={useNeedsPin(group)} />;
}

/** То же в кассе: подтвердить может другой сотрудник, у которого есть право. */
export function PosActionConfirm({ group, ...rest }: { group: ConfirmGroup } & Omit<ComponentProps<typeof PosConfirm>, "pin" | "right">) {
  return <PosConfirm {...rest} right={RIGHT[group] ?? "pos.sell"} pin={useNeedsPin(group)} />;
}
