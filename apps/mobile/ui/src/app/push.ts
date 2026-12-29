import type { Me } from "@desktop/api/client";
import { objectHref } from "@desktop/modules/notify/notify";

/** Нажатие на уведомление с заблокированного экрана (`public/sw.js`): адрес `#/open?id=…&object_kind=…&object_id=…`. */
export const OPEN_SECTION = "open";

/** Запрос разрешения (ADR-0121): отвечают на телефоне, поэтому адрес есть только здесь. */
export const ASK_SECTION = "ask";

/** Куда ведёт уведомление; `null` — некуда. */
export function noteHref(n: Parameters<typeof objectHref>[0], me: Me): string | null {
  if (n.object_kind === "ask" && n.object_id) return `#/${ASK_SECTION}/${n.object_id}`;
  return n.object_kind ? objectHref(n, me) : null;
}

/** Куда ведёт нажатие: объект события; закрыт для вошедшего или уведомлений несколько — список уведомлений. */
export function pushTarget(hash: string, me: Me): { href: string; id: string | null } {
  const q = new URLSearchParams(hash.split("?")[1] ?? "");
  const get = (k: string) => q.get(k) ?? "";
  const n = { event: get("event"), title: get("title"), object_kind: get("object_kind"), object_id: q.get("object_id") };
  return { href: noteHref(n, me) ?? "#/notifications", id: q.get("id") };
}

let tap: ((hash: string) => void) | null = null;

/** Программа открыта и сотрудник вошёл — переход сразу; иначе адрес ждёт входа. */
export function onPushTap(fn: (hash: string) => void): () => void {
  tap = fn;
  return () => {
    if (tap === fn) tap = null;
  };
}

export function listenPushTaps() {
  navigator.serviceWorker?.addEventListener("message", (e: MessageEvent<{ open?: string }>) => {
    const hash = e.data.open;
    if (typeof hash !== "string" || !hash.startsWith(`#/${OPEN_SECTION}`)) return;
    if (tap) tap(hash);
    else window.location.hash = hash;
  });
}
