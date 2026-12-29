import { createContext, useContext, useMemo, useState, type ComponentProps } from "react";
import { ConfirmDialog, PosConfirm } from "@retail/ui-kit";
import type { AskInput, AskView, Me } from "../api/client";
import { AskSend, AskWait } from "./AskPhone";

/** Право, которое проверяет сервер у того, кто подтверждает. Спрашивать ли бейдж или PIN-код, решает роль (ADR-0119). */
export const RIGHT = {
  unpost: "stock.unpost",
  return: "pos.return",
  cash: "pos.cash_in_out",
  cash_out: "pos.cash_out",
  no_stock: "pos.sell.no_stock",
  discount: "pos.discount.manual",
  remove_line: "pos.line.remove",
  shift: "pos.shift.open_close",
  receipt: "stock.receipt.post",
  writeoff: "stock.writeoff.post",
  inventory: "stock.inventory.post",
  price: "stock.revalue.post",
  promo: "sales.promos.manage",
  customer_delete: "sales.customers.delete",
  customer_private: "sales.customers.edit_birthdate",
  month: "money.month.close",
  payroll: "staff.payroll.pay",
  badges: "staff.badges",
  access: "staff.access.close",
  roles: "settings.roles",
  devices: "settings.devices",
  backup: "settings.backup.restore",
} as const;

export type ConfirmGroup = keyof typeof RIGHT;

type Actor = Pick<Me, "security" | "permissions"> & Partial<Pick<Me, "menu" | "denied">>;

export const ActorContext = createContext<Actor | null>(null);

/** Меню и права вошедшего: ссылка туда, что для него закрыто, не показывается. */
export function useViewer(): Pick<Me, "menu" | "permissions"> | null {
  const actor = useContext(ActorContext);
  return useMemo(() => (actor?.menu ? { menu: actor.menu, permissions: actor.permissions } : null), [actor]);
}

/** Спрашивать ли бейдж или PIN-код: так у роли вошедшего либо права у него нет — подтверждает другой. */
export function needsPin(actor: Actor | null, group: ConfirmGroup): boolean {
  const right = RIGHT[group];
  return !actor || actor.security.confirm.includes(right) || !actor.permissions.includes(right);
}

/** Действие не запрещено: сотрудник делает его сам или с разрешением другого (ADR-0119). */
export const mayStart = (actor: Partial<Pick<Me, "denied">> | null, group: ConfirmGroup): boolean => !actor?.denied?.includes(RIGHT[group]);

export function useNeedsPin(group: ConfirmGroup): boolean {
  return needsPin(useContext(ActorContext), group);
}

export function useMayStart(group: ConfirmGroup): boolean {
  return mayStart(useContext(ActorContext), group);
}

/** Окно подтверждения действия: PIN-код у роли выключен — тот же вопрос без него. */
export function ActionConfirm({ group, ...rest }: { group: ConfirmGroup } & Omit<ComponentProps<typeof ConfirmDialog>, "pin">) {
  return <ConfirmDialog {...rest} pin={useNeedsPin(group)} />;
}

/** Что просят разрешить с телефона: сумма, строки для того, кто отвечает, и чем закончить без разрешения. */
export type AskAbout = Pick<AskInput, "lines" | "amount" | "percent_bp"> & { session: string; title: string; without?: string };

/**
 * То же в кассе: подтвердить может другой сотрудник, у которого есть право. `over` — больше своего предела: нужен PIN-код.
 * `ask` — разрешить можно и с телефона (ADR-0121): кнопка есть, когда самому сотруднику действие не разрешено.
 */
export function PosActionConfirm({ group, over = false, ask, ...rest }: { group: ConfirmGroup; over?: boolean; ask?: AskAbout } & Omit<ComponentProps<typeof PosConfirm>, "pin" | "right" | "below">) {
  const actor = useContext(ActorContext);
  const pin = useNeedsPin(group);
  const [sent, setSent] = useState<AskView | null>(null);
  const right = RIGHT[group];
  if (ask && sent) return <AskWait about={ask} first={sent} onAgain={setSent} onAllowed={(id) => rest.onConfirm({ by: "asked", ask: id })} onClose={rest.onClose} />;
  const foreign = over || !actor?.permissions.includes(right);
  return <PosConfirm {...rest} right={right} pin={pin || over} below={ask && foreign && <AskSend about={ask} right={right} onSent={setSent} />} />;
}
