import type { ManyOption } from "@retail/ui-kit";
import type { NotifyEventSetting, NotifyRoleOption, NotifySettings } from "../../api/client";
import { tr } from "../../i18n";

export type Recipients = Pick<NotifyEventSetting, "everyone" | "roles" | "users">;
type Event = Pick<NotifyEventSetting, "code" | "level" | "freq" | "personal"> & Recipients;
type Shop = Pick<NotifySettings, "roles" | "whole">;

/** Есть ли у роли право на раздел события. */
const open = (e: Event, r: NotifyRoleOption) => !r.closed.includes(e.code);
const byRole = (e: Event, r: NotifyRoleOption) => open(e, r) && (e.everyone || e.roles.includes(r.id));

/** Кто получает, одной строкой: «Все», «Владелец, Управляющий», «Владелец и ещё 2». */
export function whoText(e: Event, roles: NotifyRoleOption[]): string {
  if (e.personal) return tr(e.code === "assistant.ticket_reply" ? "notify.who_asked" : "notify.who_did");
  if (e.everyone) return tr("notify.everyone");
  const names = [
    ...roles.filter((r) => e.roles.includes(r.id)).map((r) => r.name),
    ...roles.flatMap((r) => r.users.filter((u) => e.users.includes(u.id) && !e.roles.includes(r.id)).map((u) => u.name)),
  ];
  if (names.length === 0) return tr("notify.nobody");
  return names.length <= 2 ? names.join(", ") : tr("notify.and_more", { name: names[0], n: names.length - 1 });
}

/** Пункты «Кому»: все, роли, сотрудники. Без права на раздел и чужие роли — видны, но не отмечаются. */
export function whoOptions(e: Event, { roles, whole }: Shop): ManyOption[] {
  const why = (r: NotifyRoleOption) => (!open(e, r) ? tr("notify.no_right") : !r.allowed ? tr("notify.not_your_role") : undefined);
  const fixed = e.everyone && !whole ? tr("notify.not_your_role") : undefined;
  return [
    { key: "all", label: tr("notify.everyone"), on: e.everyone, why: whole ? undefined : tr("notify.not_all_roles") },
    ...roles.map((r) => ({ key: `role:${r.id}`, label: r.name, group: tr("notify.roles"), on: byRole(e, r), why: why(r) ?? fixed })),
    ...roles.flatMap((r) =>
      r.users.map((u) => ({
        key: `user:${u.id}`,
        label: u.name,
        group: tr("notify.staff"),
        on: byRole(e, r) || (open(e, r) && e.users.includes(u.id)),
        why: why(r) ?? fixed ?? (byRole(e, r) ? tr("notify.by_role") : undefined),
      })),
    ),
  ];
}

/** Нажали пункт «Кому»: новые получатели или, если снимается последний, — почему нельзя. */
export function pickWho(e: Event, roles: NotifyRoleOption[], key: string): Recipients | string {
  const [kind, id] = key.split(":");
  const next = ((): Recipients => {
    // «Все» сняли — остаётся первая роль (Владелец): дальше отмечают нужных.
    if (kind === "all") return e.everyone ? { everyone: false, roles: roles.slice(0, 1).map((r) => r.id), users: [] } : { everyone: true, roles: [], users: [] };
    if (kind === "user") return { everyone: false, roles: e.roles, users: e.users.includes(id) ? e.users.filter((u) => u !== id) : [...e.users, id] };
    if (e.everyone) return { everyone: false, roles: roles.filter((r) => r.id !== id && open(e, r)).map((r) => r.id), users: [] };
    if (e.roles.includes(id)) return { everyone: false, roles: e.roles.filter((r) => r !== id), users: e.users };
    // Роль отметили — её сотрудники отдельно уже не нужны.
    const own = roles.find((r) => r.id === id)?.users.map((u) => u.id) ?? [];
    return { everyone: false, roles: [...e.roles, id], users: e.users.filter((u) => !own.includes(u)) };
  })();
  const empty = !next.everyone && next.roles.length + next.users.length === 0;
  return empty && e.freq !== "off" ? tr(e.level === "error" ? "notify.error_needs_someone" : "notify.needs_someone") : next;
}
