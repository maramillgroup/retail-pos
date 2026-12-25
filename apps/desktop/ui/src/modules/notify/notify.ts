import type { NotifyItem } from "@retail/ui-kit";
import type { NotificationView } from "../../api/client";
import { tr } from "../../i18n";

/** Журнал уведомлений — открывается из центра уведомлений и с Главной; в боковом меню его нет (ADR-0046 п. 6). */
export const NOTIFY_LOG_HASH = "#/notifications";
/** «Настройки › Уведомления» — у каждого сотрудника (своя роль, «Мои каналы»), даже без других настроек. */
export const NOTIFY_SETTINGS_HASH = "#/settings/notify";

/** Куда ведёт нажатие на уведомление: объект события. */
export function objectHref(n: Pick<NotificationView, "object_kind" | "object_id">): string | null {
  // Предел Помощника — у события нет своей записи, открываются его настройки.
  if (n.object_kind === "assistant") return "#/settings/assist";
  if (!n.object_id) return null;
  switch (n.object_kind) {
    case "shift":
      return `#/money/shifts/${n.object_id}`;
    case "product":
      return `#/stock/products/${n.object_id}`;
    case "ticket":
      return `#/assistant/tickets/${n.object_id}`;
    case "order":
      return `#/sales/orders/${n.object_id}`;
    case "promo":
      return `#/sales/promos/${n.object_id}`;
    default:
      return null;
  }
}

/**
 * Свежий список с уже открытыми строками: уведомление без объекта после нажатия остаётся на месте прочитанным, а не
 * исчезает из непрочитанных (замечание 398). `kept` — нажатые, `shown` — что было на экране.
 */
export function keepRead(fresh: NotificationView[], shown: NotificationView[], kept: ReadonlySet<string>): NotificationView[] {
  const ids = new Set(fresh.map((n) => n.id));
  const stay = shown.filter((n) => kept.has(n.id) && !ids.has(n.id)).map((n) => ({ ...n, read: true }));
  if (stay.length === 0) return fresh;
  return [...fresh, ...stay].sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
}

const pad = (x: number) => String(x).padStart(2, "0");

function dayStart(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Строка центра уведомлений: группа «Сегодня · Вчера · Ранее», время «18:42» или «18.12, 16:00». */
export function toItem(n: NotificationView, manyStores: boolean, now = new Date()): NotifyItem {
  const at = new Date(n.at);
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  const hm = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  return {
    id: n.id,
    section: n.section,
    level: n.level,
    title: n.title,
    sub: n.sub,
    time: days <= 0 ? hm : `${pad(at.getDate())}.${pad(at.getMonth() + 1)}, ${hm}`,
    group: days <= 0 ? tr("kit.today") : days === 1 ? tr("kit.yesterday") : tr("notify.earlier"),
    unread: !n.read,
    opens: objectHref(n) !== null,
    store: manyStores ? n.store : undefined,
  };
}
