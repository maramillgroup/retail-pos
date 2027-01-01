import { useEffect, useRef, useState } from "react";
import { movedHash } from "@desktop/modules/partners/links";

/**
 * Переходы: адрес экрана — тот же `#/…`, что у программы для компьютера, поэтому ссылки из уведомлений, поиска и
 * событий ведут сюда без переделки. «Назад» телефона сначала закрывает открытый снизу лист или окно, потом — экран.
 *
 * В каждой записи истории лежит её номер от начала раздела. Номера ещё нет — это переход вперёд, есть — «Назад».
 */
const layers: (() => void)[] = [];
let current = "";
let depth = 0;
let fromStart = false;
/** «Назад» нажала сама программа: документ удалён, форма сохранена — окно подтверждения её не держит. */
let ownBack = false;

const numberOf = (): number | null => (window.history.state as { n?: number } | null)?.n ?? null;

/** До остальных обработчиков адреса: лист закрывается, а экран под ним остаётся. */
export function installNav() {
  window.history.replaceState({ n: 0 }, "", movedHash(window.location.hash) ?? undefined);
  current = window.location.hash;
  window.addEventListener(
    "hashchange",
    (e) => {
      // Прежний адрес покупателей и поставщиков — экран «Контрагентов» (ADR-0143).
      const moved = movedHash(window.location.hash);
      if (moved) window.history.replaceState(window.history.state, "", moved);
      const n = numberOf();
      const top = layers.at(-1);
      // Камера из списка — сама и экран, и окно: её крестик ведёт «Назад», и удерживать его нельзя (замечание 902).
      if (n !== null && top && !ownBack) {
        e.stopImmediatePropagation();
        window.history.pushState({ n: depth }, "", current || "#/");
        top();
        return;
      }
      // Открытое окно закрывается первым, как кнопкой Esc на компьютере: несохранённое оно спросит само. Номер прежний —
      // экран сам заменил свой адрес (черновик удалён), это не «Назад».
      if (n !== null && n !== depth && !ownBack && document.querySelector('[aria-modal="true"]')) {
        e.stopImmediatePropagation();
        window.history.pushState({ n: depth }, "", current || "#/");
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return;
      }
      if (n === null) {
        depth = fromStart ? 0 : depth + 1;
        window.history.replaceState({ n: depth }, "");
      } else depth = n;
      fromStart = false;
      ownBack = false;
      current = window.location.hash;
    },
    true,
  );
}

export function go(href: string) {
  if (href !== window.location.hash) window.location.hash = href;
}

/** Экран уточнил свой адрес сам, без перехода. */
export function syncHash() {
  current = window.location.hash;
}

/** Другой раздел из меню — новая история: «Назад» в шапке из него не ведёт в прежний раздел. */
export function goRoot(href: string) {
  if (href === window.location.hash) return;
  fromStart = true;
  window.location.hash = href;
}

/** Адрес — только переход к другому экрану: сам в истории не остаётся. */
export function replaceRoot(href: string) {
  fromStart = true;
  window.location.replace(href);
}

/** «Назад» в шапке: по истории, а если экран открыли сразу (уведомление, меню) — к его списку. */
export function goBack(parent: string) {
  if (depth > 0) {
    ownBack = true;
    return window.history.back();
  }
  fromStart = true;
  window.location.replace(parent);
}

export function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

/** Открытый лист закрывается кнопкой «Назад» телефона. */
export function useBackLayer(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const layer = () => close.current();
    layers.push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
    };
  }, []);
}

export interface Route {
  section: string;
  tab: string;
  id: string | null;
  query: URLSearchParams;
}

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const [section = "", tab = "", id = ""] = path.split("/");
  return { section, tab, id: id || null, query: new URLSearchParams(query) };
}
