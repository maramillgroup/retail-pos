import { api, type NotifyMine } from "../../api/client";
import { prefs } from "../../app/prefs";

/**
 * Уведомления на заблокированный экран телефона (ADR-0104). Телефон получает адрес у службы своей системы (Apple,
 * Google) и отдаёт его серверу; показывает уведомления `sw.js`, даже когда программа закрыта.
 */
const KEY = "retail.push";

const text = (data: ArrayBuffer | null) =>
  btoa(String.fromCharCode(...new Uint8Array(data ?? new ArrayBuffer(0))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export type PushSupport = "yes" | "icon" | "old";

/** iPhone показывает такие уведомления только у программы, открытой со значка на экране «Домой». */
export function pushSupport(): PushSupport {
  if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "yes";
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return apple && !window.matchMedia("(display-mode: standalone)").matches ? "icon" : "old";
}

export const pushAllowed = () => "Notification" in window && Notification.permission === "granted";

export class PushDenied extends Error {}

const offBy = (user: string) => `off:${user}`;

/** Кто выключил на этом телефоне сам: ему при входе не включаем. */
function remember(value: string | null) {
  try {
    if (value) window.localStorage.setItem(KEY, value);
    else window.localStorage.removeItem(KEY);
  } catch {
    // Хранилище недоступно — выключенное включится при следующем входе.
  }
}

async function subscribe(session: string, key: string) {
  // Код магазина — для значка уведомления; не ответил — значок общий.
  const shop = await api.phoneLink(prefs.deviceToken() ?? "").then((p) => p.code, () => null);
  await navigator.serviceWorker.register(shop ? `./sw.js?s=${shop}` : "./sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  let sub = await pushManager.getSubscription();
  // У сервера новый ключ: с прежним адресом он отправлять не сможет.
  if (sub && text(sub.options.applicationServerKey) !== key) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  await api.pushOn(session, { endpoint: sub.endpoint, p256dh: text(sub.getKey("p256dh")), auth: text(sub.getKey("auth")) });
}

/** Включить. Разрешение спрашивается первым делом: iPhone показывает вопрос только сразу после нажатия. */
export async function enablePush(session: string, key: string) {
  if ((await Notification.requestPermission()) !== "granted") throw new PushDenied();
  await subscribe(session, key);
  remember(null);
}

/** Телефон забывает адрес: выключили или отвязали телефон. Подключат снова — при входе включится само. */
export async function forgetPush() {
  remember(null);
  if (!("serviceWorker" in navigator)) return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager?.getSubscription();
  await sub?.unsubscribe();
}

export async function disablePush(session: string, user: string) {
  await api.pushOff(session);
  await forgetPush();
  remember(offBy(user));
}

/**
 * При входе на личном телефоне, где уведомления разрешены: телефон мог сменить адрес, сервер — ключ, а сам телефон
 * могли отвязать и подключить к другому магазину. Не включаем только тому, кто выключил их здесь сам.
 */
export async function renewPush(session: string, user: string) {
  if (window.localStorage.getItem(KEY) === offBy(user) || pushSupport() !== "yes" || !pushAllowed()) return;
  const { mine }: { mine: NotifyMine } = await api.notifySettings(session);
  if (mine.push_key && mine.own_device) await subscribe(session, mine.push_key);
}
