import { Fragment, createContext, useContext, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Button, ConfirmDialog, ConfirmPeopleContext, NoBreak, PosConfirm, formatMoney, formatPercentBp, type ConfirmPeople } from "@retail/ui-kit";
import type { AskInput, AskView, Me } from "../api/client";
import { tr } from "../i18n";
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
export type AskAbout = Pick<AskInput, "lines" | "amount" | "percent_bp"> & { session: string; title: string; without?: { label: string; run: () => void } };

type Person = ConfirmPeople["people"][number];

/** Предел сотрудника для действия; `null` — без предела. */
const limitOf = (p: Person | undefined, group: ConfirmGroup): number | null => (group === "discount" ? (p?.discount_max ?? null) : group === "return" ? (p?.return_max ?? null) : null);

/**
 * Чьё решение нужно в кассе. Смотрят право и предел вошедшего, а не продавца в чеке: продавца выбирают без PIN-кода.
 * `need` — какой предел нужен (доля скидки, сумма возврата). `others` — кто может разрешить, кроме вошедшего; пока список
 * сотрудников не загружен — `null`.
 */
export function whoDecides(group: ConfirmGroup, may: boolean, staff: Pick<ConfirmPeople, "people" | "me" | "loading"> | null, need: number | null, over = false) {
  const me = staff?.people.find((p) => p.id === staff.me);
  const limit = limitOf(me, group);
  const above = may && (over || (need !== null && limit !== null && need > limit));
  const enough = (p: Person) => {
    const max = limitOf(p, group);
    return need === null || max === null || need <= max;
  };
  const others = staff && !staff.loading ? staff.people.filter((p) => p.id !== staff.me && p.rights?.includes(RIGHT[group]) && enough(p)) : null;
  return { me, above, limit, foreign: !may || above, others };
}

/**
 * То же в кассе: подтвердить может другой сотрудник, у которого есть право. `over` — сервер уже ответил, что это больше
 * своего предела; `need` — какой предел нужен. Окно называет, кто выполняет действие, а если ему не разрешено — его предел и
 * кто может разрешить. `ask` — разрешить можно и с телефона (ADR-0121): кнопка есть, только когда самому сотруднику действие
 * не разрешено и есть кого спросить.
 */
export function PosActionConfirm({
  group,
  over = false,
  need = null,
  ask,
  text,
  ...rest
}: { group: ConfirmGroup; over?: boolean; need?: number | null; ask?: AskAbout } & Omit<ComponentProps<typeof PosConfirm>, "pin" | "right" | "below" | "skip" | "blocked">) {
  const actor = useContext(ActorContext);
  const staff = useContext(ConfirmPeopleContext);
  const pin = useNeedsPin(group);
  const [sent, setSent] = useState<AskView | null>(null);
  const right = RIGHT[group];
  if (ask && sent) return <AskWait about={ask} first={sent} onAgain={setSent} onAllowed={(id) => rest.onConfirm({ by: "asked", ask: id })} onClose={rest.onClose} />;
  const { me, above, limit, foreign, others } = whoDecides(group, Boolean(actor?.permissions.includes(right)), staff, need, over);
  const nobody = foreign && others?.length === 0;
  const about: ReactNode[] = [text];
  if (me?.name && (pin || foreign)) about.push(tr("ask.actor", { name: me.name }));
  if (above && limit !== null) about.push(group === "discount" ? tr("ask.limit_discount", { max: formatPercentBp(limit) }) : tr("ask.limit_return", { max: formatMoney(limit) }));
  else if (foreign) about.push(tr("ask.not_allowed"));
  if (foreign && others?.length) about.push(tr("ask.who_may", { names: others.map((p) => p.name ?? p.label).join(", ") }));
  return (
    <PosConfirm
      {...rest}
      text={about.filter(Boolean).map((t, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          {typeof t === "string" ? <NoBreak text={t} /> : t}
        </Fragment>
      ))}
      right={right}
      pin={pin || foreign}
      skip={foreign && others && staff ? staff.people.filter((p) => !others.includes(p)).map((p) => p.id) : undefined}
      blocked={nobody ? tr("ask.nobody_may") : undefined}
      below={
        foreign && ask && (<>
          {!nobody && <AskSend about={ask} right={right} onSent={setSent} />}
          {ask.without && (
            <Button variant="secondary" size="lg" block onClick={ask.without.run}>
              {ask.without.label}
            </Button>
          )}
        </>)
      }
    />
  );
}
