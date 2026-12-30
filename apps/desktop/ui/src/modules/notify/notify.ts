import type { NotifyItem, OsNotified } from "@retail/ui-kit";
import type { Me, NotificationView } from "../../api/client";
import { sectionFromHash } from "../../app/sections";
import { tr } from "../../i18n";

/** Журнал уведомлений — открывается из центра уведомлений и с Главной; в боковом меню его нет (ADR-0046 п. 6). */
export const NOTIFY_LOG_HASH = "#/notifications";
/** «Настройки › Уведомления» — у каждого сотрудника («Мои уведомления»), даже без других настроек. */
export const NOTIFY_SETTINGS_HASH = "#/settings/notify";
/** «Настройки › Уведомления» с раскрытым событием. */
export const notifySettingsHref = (event: string) => `${NOTIFY_SETTINGS_HASH}?event=${event}`;

type Target = Pick<NotificationView, "object_kind" | "object_id"> & Partial<Pick<NotificationView, "event" | "title">>;
/** Кому показываются уведомления: разделы меню и права. */
export type Viewer = Pick<Me, "menu" | "permissions">;

/** С каким правом открывается объект (хватит любого): без него нажатие ведёт в закрытое место (замечание 570). */
const NEEDS: Record<string, string[]> = {
  assistant: ["settings.assistant"],
  expense: ["money.expenses.manage"],
  expenses: ["money.expenses.manage"],
  role: ["settings.roles"],
  device: ["settings.company"],
  printer: ["settings.company"],
  shift: ["money.cash.view"],
  check: ["sales.receipts.view"],
  product: ["stock.products.view"],
  receipt: ["stock.receipt.draft", "stock.receipt.post"],
  writeoff: ["stock.writeoff.draft", "stock.writeoff.post"],
  revalue: ["stock.revalue.draft", "stock.revalue.post"],
  inventory: ["stock.inventory.count", "stock.inventory.post"],
  order: ["sales.orders.manage"],
  promo: ["sales.promos.manage"],
  user: ["staff.view"],
};

function hrefOf(n: Target): string | null {
  switch (n.object_kind) {
    // Своей записи у события нет — открывается раздел.
    case "assistant":
      return "#/settings/assist";
    // Сводка — журнал с её событиями.
    case "digest":
      return n.event ? `${NOTIFY_LOG_HASH}?${new URLSearchParams({ event: n.event, name: (n.title ?? "").split(": ")[0] }).toString()}` : NOTIFY_LOG_HASH;
    case "printer":
      return "#/settings/print";
    case "expense":
    case "expenses":
      return "#/money/expenses";
    case "role":
      return "#/settings/roles";
    case "device":
      return "#/settings/security/devices";
  }
  if (!n.object_id) return null;
  switch (n.object_kind) {
    case "shift":
      return `#/money/shifts/${n.object_id}`;
    case "check":
      return `#/sales/checks/${n.object_id}`;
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

/** Куда ведёт нажатие на уведомление: объект события. Раздел или объект закрыт для вошедшего — никуда. */
export function objectHref(n: Target, me?: Viewer | null): string | null {
  const href = hrefOf(n);
  if (!href || n.object_kind === "digest" || !me) return href;
  const right = NEEDS[n.object_kind];
  if (right && !right.some((p) => me.permissions.includes(p))) return null;
  return sectionFromHash(href, me.menu.map((m) => m.section)) ? href : null;
}

/** Уведомления о заказах в кассе остаются, пока их не откроют или не закроют; остальные гаснут сами. */
export const staysInTill = (n: Pick<NotificationView, "section">) => n.section === "orders";

/** Пришло новое уведомление: открытые списки уведомлений загружаются заново (замечание 1203). */
export const NEWS_EVENT = "retail:news";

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

/** Сколько раз пробовать показать одно системное уведомление. */
const OS_TRIES = 3;

/**
 * Системные уведомления о новом: не показанное из-за сбоя системы повторяется при следующей проверке, пока не
 * прочитано, — раньше оно пропадало молча (замечание 826). Запрет системы не повторяется. Причина — в журнал, без
 * текста уведомления.
 *
 * Возвращает то, о чём должна сказать строка в программе: система этого не показала и больше пробовать не будет.
 * Одно событие показывается один раз — либо системой, либо строкой (замечание 1202).
 */
export function osNotifier(show: (title: string, sub: string) => Promise<OsNotified>, log: (text: string) => void) {
  let again: { n: NotificationView; tries: number }[] = [];
  return async (added: NotificationView[], news: NotificationView[]): Promise<NotificationView[]> => {
    const live = new Set(news.map((n) => n.id));
    const due = [...again.filter((x) => live.has(x.n.id)), ...added.filter((n) => n.desktop).map((n) => ({ n, tries: 0 }))];
    again = [];
    const left = new Set(added.filter((n) => !n.desktop).map((n) => n.id));
    await Promise.all(
      due.map(async ({ n, tries }) => {
        try {
          const shown = await show(n.title, n.sub);
          if (shown === "denied") log(tr("notify.os_denied", { event: n.event }));
          if (shown !== "shown") left.add(n.id);
        } catch (e) {
          log(tr("notify.os_failed", { event: n.event, reason: e instanceof Error ? e.message : String(e) }));
          if (tries + 1 < OS_TRIES) again.push({ n, tries: tries + 1 });
          else left.add(n.id);
        }
      }),
    );
    // Порядок — как в ответе сервера: свежие сверху.
    return news.filter((n) => left.has(n.id));
  };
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
export function toItem(n: NotificationView, manyStores: boolean, now = new Date(), me?: Viewer | null): NotifyItem {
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
    opens: objectHref(n, me) !== null,
    store: manyStores ? n.store : undefined,
  };
}
