// Локальные данные компьютера: токен устройства и личные настройки вида.
// Токен устройства в этапе 1 хранится в хранилище окна приложения; перенос в защищённое
// хранилище ОС — вместе с локальной БД кассы (веха В2).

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

export const prefs = {
  deviceToken: () => get(DEVICE_KEY),
  storeName: () => get(STORE_KEY) ?? "",
  saveDevice: (token: string, storeName: string) => {
    set(DEVICE_KEY, token);
    set(STORE_KEY, storeName);
  },
  forgetDevice: () => {
    set(DEVICE_KEY, null);
    set(STORE_KEY, null);
  },
  menuMode: (): MenuMode | null => {
    const m = get(MENU_KEY);
    return m === "full" || m === "icons" || m === "hidden" ? m : null;
  },
  saveMenuMode: (m: MenuMode) => set(MENU_KEY, m),
  /** Вид списка (⚙): порядок, скрытые столбцы, строк на странице — у каждого списка свой. */
  listView: (list: string): ListView | null => {
    const raw = get(`retail.list.${list}`);
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as Partial<ListView>;
      return Array.isArray(v.order) && Array.isArray(v.hidden) && typeof v.perPage === "number" ? (v as ListView) : null;
    } catch {
      return null;
    }
  },
  saveListView: (list: string, v: ListView | null) => set(`retail.list.${list}`, v ? JSON.stringify(v) : null),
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
  return windowWidth < 1100 ? "icons" : "full";
}

/** Платформа компьютера для регистрации устройства. */
export function detectPlatform(userAgent: string): "windows" | "macos" {
  return /Mac OS X|Macintosh/i.test(userAgent) ? "macos" : "windows";
}
