// Локальные данные компьютера: токен устройства и личные настройки вида.
// Токен устройства — в хранилище ОС (Связка ключей macOS, Диспетчер учётных данных Windows; замечания 7, 38
// к b1.3): окно читает его при запуске (`prefs.init`) и держит в памяти. В браузере — в хранилище окна.
// Виды списков сотрудника хранятся на сервере (ТЗ 6.2 `user_prefs`, замечание 73 к b1.2); здесь — копия,
// чтобы список открывался сразу в своём виде.
import { osSecretGet, osSecretSet } from "@retail/ui-kit";
import { api } from "../api/client";

const DEVICE_KEY = "retail.device_token";
const STORE_KEY = "retail.store_name";
const MENU_KEY = "retail.menu_mode";

function get(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function set(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Хранилище недоступно: компьютер придётся зарегистрировать заново при следующем запуске.
  }
}

/** Сотрудник, вошедший в программу: виды списков, фильтры и сортировка запоминаются для каждого (ADR-0031 п. 10). */
let userId = "";
let session = "";
const userKey = (k: string) => `retail.u.${userId}.${k}`;

/** Личные ключи сотрудника в копии на компьютере. */
function userKeys(match: (k: string) => boolean): string[] {
  const prefix = userKey("");
  const keys: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(prefix) && match(k.slice(prefix.length))) keys.push(k);
    }
  } catch {
    // Хранилище недоступно — копии нет.
  }
  return keys;
}

/** Записать личную настройку: копия — сразу, на сервер — без ожидания (нет связи — останется копия). */
function setMine(key: string, value: unknown) {
  set(userKey(key), value === null ? null : JSON.stringify(value));
  if (session) void api.savePref(session, { key, value: value === null ? null : value }).catch(() => undefined);
}

/** Токен компьютера в памяти окна (из хранилища ОС или, в браузере, из хранилища окна). */
let device: string | null = null;

/** Старые ключи без привязки к сотруднику (замечание 72 к b1.2, 7 к b1.3) — убираются при запуске. */
function dropLegacy() {
  try {
    const old: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && (k.startsWith("retail.list.") || k.startsWith("retail.size.from."))) old.push(k);
    }
    for (const k of old) window.localStorage.removeItem(k);
  } catch {
    // Хранилище недоступно — убирать нечего.
  }
}

export const prefs = {
  /**
   * При запуске: токен — из хранилища ОС; токен старых сборок из хранилища окна переносится туда и удаляется.
   * Хранилища ОС нет (браузер) или запись не удалась — токен остаётся в хранилище окна, вход не теряется.
   */
  init: async (): Promise<void> => {
    dropLegacy();
    const old = get(DEVICE_KEY);
    const fromOs = await osSecretGet();
    if (fromOs === undefined) {
      device = old;
      return;
    }
    if (fromOs) {
      device = fromOs;
      if (old) set(DEVICE_KEY, null);
      return;
    }
    device = old;
    if (old && (await osSecretSet(old))) set(DEVICE_KEY, null);
  },
  setUser: (id: string, s = "") => {
    userId = id;
    session = s;
  },
  /** Настройки сотрудника с сервера заменяют копию на компьютере; сервер недоступен — остаётся копия. */
  loadMine: async (): Promise<void> => {
    if (!session) return;
    const items = await api.prefs(session);
    for (const k of userKeys((x) => x.startsWith("list.") || x.startsWith("state."))) set(k, null);
    for (const p of items) set(userKey(p.key), JSON.stringify(p.value));
  },
  deviceToken: () => device,
  storeName: () => get(STORE_KEY) ?? "",
  saveDevice: (token: string, storeName: string) => {
    device = token;
    set(STORE_KEY, storeName);
    void osSecretSet(token).then((inOs) => set(DEVICE_KEY, inOs ? null : token));
  },
  /** Компьютер отвязан или подключается другой магазин: токен удаляется отовсюду. */
  forgetDevice: () => {
    device = null;
    set(DEVICE_KEY, null);
    set(STORE_KEY, null);
    void osSecretSet(null);
  },
  menuMode: (): MenuMode | null => {
    const m = get(MENU_KEY);
    return m === "full" || m === "icons" || m === "hidden" ? m : null;
  },
  saveMenuMode: (m: MenuMode) => set(MENU_KEY, m),
  /** Последний выбранный размер «от» в категории (ADR-0031 п. 3): список «от» открывается на нём. */
  sizeFrom: (category: string): string | null => get(userKey(`sizefrom.${category}`)),
  saveSizeFrom: (category: string, id: string) => set(userKey(`sizefrom.${category}`), id),
  /** Размерный ряд «от — до» и «полуразмеры» в категории — для следующего нового товара (замечание 53 к b1.2). */
  sizeRange: (category: string): { from: string; to: string; half: boolean } | null => {
    const raw = get(userKey(`size.${category}`));
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as { from?: unknown; to?: unknown; half?: unknown };
      return typeof v.from === "string" && typeof v.to === "string" ? { from: v.from, to: v.to, half: v.half === true } : null;
    } catch {
      return null;
    }
  },
  saveSizeRange: (category: string, r: { from: string; to: string; half: boolean }) => setMine(`size.${category}`, r),
  /** Принтер для вида этикетки на этом компьютере (ADR-0031 п. 1); `""` — «Другой принтер…» (окно системы). */
  labelPrinter: (kind: string): string | null => get(`retail.labels.printer.${kind}`),
  saveLabelPrinter: (kind: string, name: string) => set(`retail.labels.printer.${kind}`, name),
  /** Вид списка (⚙): порядок, скрытые столбцы, строк на странице — у каждого списка свой, для каждого сотрудника. */
  listView: (list: string): ListView | null => {
    // Только вид этого сотрудника: общий для компьютера вид (старые версии) не берётся (замечание 72 к b1.2).
    const raw = get(userKey(`list.${list}`));
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as Partial<ListView>;
      return Array.isArray(v.order) && Array.isArray(v.hidden) && typeof v.perPage === "number" ? (v as ListView) : null;
    } catch {
      return null;
    }
  },
  saveListView: (list: string, v: ListView | null) => setMine(`list.${list}`, v),
  /** Фильтры, период, поиск и сортировка списка — для сотрудника, в том числе после перезапуска. */
  listState: <S>(list: string): Partial<S> | null => {
    const raw = get(userKey(`state.${list}`));
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as unknown;
      return v && typeof v === "object" ? (v as Partial<S>) : null;
    } catch {
      return null;
    }
  },
  saveListState: (list: string, v: unknown) => setMine(`state.${list}`, v),
  /** «Сбросить мои настройки таблиц» (Внешний вид): виды, фильтры и сортировка всех списков этого сотрудника. */
  resetMyTables: () => {
    for (const k of userKeys((x) => x.startsWith("list.") || x.startsWith("state."))) set(k, null);
    if (session) void api.resetMyTables(session).catch(() => undefined);
  },
};

export interface ListView {
  order: string[];
  hidden: string[];
  perPage: number;
}

/** Режимы бокового меню (ТЗ 8.1): полное → значки → скрытое → полное. */
export type MenuMode = "full" | "icons" | "hidden";

export function nextMenuMode(m: MenuMode): MenuMode {
  return m === "full" ? "icons" : m === "icons" ? "hidden" : "full";
}

/** Без выбора пользователя: на окне уже 1100 px — значки (ТЗ 8.5). */
export function defaultMenuMode(windowWidth: number): MenuMode {
  return windowWidth < 760 ? "hidden" : windowWidth < 1100 ? "icons" : "full";
}

/**
 * Режим меню на этой ширине окна (ТЗ 8.5, ADR-0031 п. 5): выбор сотрудника, но уже 1100 px — не шире значков, уже
 * 760 px — скрыто (выезжает при наведении). Иначе на узком окне меню съедает рабочую область.
 */
export function effectiveMenuMode(chosen: MenuMode, windowWidth: number): MenuMode {
  if (windowWidth < 760) return "hidden";
  if (windowWidth < 1100 && chosen === "full") return "icons";
  return chosen;
}

/** Платформа компьютера для регистрации устройства. */
export function detectPlatform(userAgent: string): "windows" | "macos" {
  return /Mac OS X|Macintosh/i.test(userAgent) ? "macos" : "windows";
}
