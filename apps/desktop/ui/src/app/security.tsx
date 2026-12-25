import { createContext, useContext, useMemo, type ComponentProps } from "react";
import { ConfirmDialog, PosConfirm } from "@retail/ui-kit";
import type { Me } from "../api/client";
import type { Section } from "../api/generated/Section";

/** Действия, для которых магазин сам решает, спрашивать ли бейдж или PIN-код («Настройки › PIN и защита», ADR-0068). */
export type ConfirmGroup = "unpost" | "return" | "cash" | "discount" | "remove_line" | "shift" | "receipt" | "writeoff" | "inventory" | "price";

/** Право, которое проверяет сервер у того, кто подтверждает. У «Удаления товара из чека» отдельного права нет. */
const RIGHT: Record<ConfirmGroup, string | null> = {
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

/** Действия списка по порядку макета SetSecurity. */
export const CONFIRM_GROUPS = Object.keys(RIGHT) as ConfirmGroup[];

type Actor = Pick<Me, "security" | "permissions"> & Partial<Pick<Me, "menu">>;

export const ActorContext = createContext<Actor | null>(null);

/** Разделы меню вошедшего: ссылка в закрытый для него раздел не показывается. */
export function useAllowedSections(): Section[] | undefined {
  const menu = useContext(ActorContext)?.menu;
  return useMemo(() => menu?.map((m) => m.section), [menu]);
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

/** То же в кассе. */
export function PosActionConfirm({ group, ...rest }: { group: ConfirmGroup } & Omit<ComponentProps<typeof PosConfirm>, "pin">) {
  return <PosConfirm {...rest} pin={useNeedsPin(group)} />;
}
