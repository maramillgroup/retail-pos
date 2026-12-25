import type { NotifyItem } from "@retail/ui-kit";
import type { Section } from "../../api/generated/Section";
import type { NotificationView } from "../../api/client";
import { sectionFromHash } from "../../app/sections";
import { tr } from "../../i18n";

/** Журнал уведомлений — открывается из центра уведомлений и с Главной; в боковом меню его нет (ADR-0046 п. 6). */
export const NOTIFY_LOG_HASH = "#/notifications";
/** «Настройки › Уведомления» — у каждого сотрудника (своя роль, «Мои каналы»), даже без других настроек. */
export const NOTIFY_SETTINGS_HASH = "#/settings/notify";

function hrefOf(n: Pick<NotificationView, "object_kind" | "object_id">): string | null {
  switch (n.object_kind) {
    // Своей записи у события нет — открывается раздел.
    case "assistant":
      return "#/settings/assist";
    case "digest":
      return NOTIFY_LOG_HASH;
    case "expense":
    case "expenses":
      return "#/money/expenses";
    case "role":
      return "#/settings/roles";
    case "device":
      return "#/settings/sync";
  }
  if (!n.object_id) return null;
  switch (n.object_kind) {
    case "shift":
      return `#/money/shifts/${n.object_id}`;
    case "product":
      return `#/stock/products/${n.object_id}`;
    case "receipt":
      return `#/stock/receipts/${n.object_id}`;
    case "writeoff":
      return `#/stock/writeoffs/${n.object_id}`;
    case "revalue":
      return `#/stock/revaluations/${n.object_id}`;
    case "inventory":
      return `#/stock/inventory/${n.object_id}`;
    case "ticket":
      return `#/assistant/tickets/${n.object_id}`;
    case "order":
      return `#/sales/orders/${n.object_id}`;
    case "promo":
      return `#/sales/promos/${n.object_id}`;
    case "user":
      return `#/staff/employees/${n.object_id}`;
    default:
      return null;
  }
}

/** Куда ведёт нажатие на уведомление: объект события. Раздел закрыт для роли — никуда (`allowed` — разделы меню). */
export function objectHref(n: Pick<NotificationView, "object_kind" | "object_id">, allowed?: readonly Section[]): string | null {
  const href = hrefOf(n);
  if (!href || href === NOTIFY_LOG_HASH || !allowed) return href;
  return sectionFromHash(href, allowed) ? href : null;
}

/** Уведомления о заказах в кассе остаются, пока их не откроют или не закроют; остальные гаснут сами. */
export const staysInTill = (n: Pick<NotificationView, "section">) => n.section === "orders";

/** Сколько свежих непрочитанных спрашивает каркас. */
export const NEWS_LIMIT = 20;

/**
 * Что пришло с прошлой проверки. Прошлый список был полон — за ним стояли и более старые: прочитали одно, и старое
 * заняло его место; новым оно не стало (замечание 560). `seen` — всё, что уже приходило, `last` — прошлый ответ;
 * при входе (`null`) нового нет.
 */
export function newNews(items: NotificationView[], last: NotificationView[] | null, seen: ReadonlySet<string>): NotificationView[] {
  if (!last) return [];
  const tail = last.length >= NEWS_LIMIT ? Date.parse(last[last.length - 1].at) : -Infinity;
  return items.filter((n) => !seen.has(n.id) && Date.parse(n.at) > tail);
}

/**
 * Очередь уведомлений в полосе кассы: сначала те, что гаснут сами, за ними — заказы. `news` — свежий ответ сервера:
 * прочитанное на другом экране или компьютере из очереди уходит.
 */
export function tillQueue(queue: NotificationView[], added: NotificationView[], news: NotificationView[], full: boolean): NotificationView[] {
  const live = new Set(news.map((n) => n.id));
  const next = [...queue.filter((n) => full || live.has(n.id)), ...added.filter((n) => n.till)];
  return [...next.filter((n) => !staysInTill(n)), ...next.filter(staysInTill)];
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
export function toItem(n: NotificationView, manyStores: boolean, now = new Date(), allowed?: readonly Section[]): NotifyItem {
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
    opens: objectHref(n, allowed) !== null,
    store: manyStores ? n.store : undefined,
  };
}
