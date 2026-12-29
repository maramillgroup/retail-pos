// Локальные данные компьютера: токен устройства и личные настройки вида.
// Токен устройства — в хранилище ОС (Связка ключей macOS, Диспетчер учётных данных Windows; замечания 7, 38
// к b1.3): окно читает его при запуске (`prefs.init`) и держит в памяти. В браузере — в хранилище окна.
// Виды списков сотрудника хранятся на сервере (ТЗ 6.2 `user_prefs`, замечание 73 к b1.2); здесь — копия,
// чтобы список открывался сразу в своём виде.
import { osSecretGet, osSecretSet, themeOf, type ThemeId } from "@retail/ui-kit";
import { api, type StoreLook } from "../api/client";
import { LABEL_PAPERS, LABEL_SHIFTS, type LabelPaperKey, type LabelShift } from "../modules/stock/labels/kinds";

const DEVICE_KEY = "retail.device_token";
const STORE_KEY = "retail.store_name";
/** Логотип магазина: id файла и уменьшенная картинка — для запуска и входа до ответа сервера (ADR-0089). */
const LOGO_KEY = "retail.store_logo";
/** Анимация и шрифт запуска — их читает public/boot.js. */
const LOOK_KEY = "retail.store_look";
/** Чей логотип стоит значком программы (ADR-0089, п. 8). */
const ICON_KEY = "retail.app_icon";
const MENU_KEY = "retail.menu_mode";
/** Кто входил последним на этом компьютере — выбран в списке при следующем запуске (замечание 186). */
const LOCAL_FAILURE_KEY = "retail.local_failure";
const LAST_USER_KEY = "retail.last_user";
/** Цифры в окнах PIN-кода — настройка компьютера, не сотрудника (ADR-0036 п. 2). */
const PIN_PAD_KEY = "retail.pin_pad";
/** Что делать с товарным чеком после оплаты (ADR-0038 п. 7) — настройка этого компьютера кассы. */
const AFTER_PAY_KEY = "retail.after_pay";
/** Чековый принтер и лента — этого компьютера кассы (ADR-0044 п. 3). */
const RECEIPT_PRINTER_KEY = "retail.receipt_printer";
const RECEIPT_TAPE_KEY = "retail.receipt_tape";
/** Принтер этикеток и бумага в нём — этого компьютера (ADR-0049). */
const LABEL_PRINTER_KEY = "retail.label_printer";
const LABEL_PAPER_KEY = "retail.label_paper";
const LABEL_SHIFT_KEY = "retail.label_shift";
/** Набранный в кассе чек: программу закрыли — после открытия он уходит в «Отложенные» (ADR-0061). */
const POS_DRAFT_KEY = "retail.pos_draft";
export type AfterPay = "print" | "none" | "ask";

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

/**
 * Сотрудник, вошедший в программу: виды списков, фильтры, период, сортировка и размерный ряд — только на сервере
 * (`user_prefs`, §8.4; замечание 15 к b1.4). В окне — их копия в памяти на время входа, на диск не пишется.
 */
let userId = "";
let session = "";
const mine = new Map<string, unknown>();

/** Записать личную настройку: в память — сразу, на сервер — без ожидания. */
/** Сохранения настроек уходят на сервер по очереди: быстрая смена темы или масштаба не даёт старому значению
 * перезаписать новое (ответы параллельных запросов приходят в любом порядке). */
let saving: Promise<void> = Promise.resolve();

function setMine(key: string, value: unknown) {
  if (value === null) mine.delete(key);
  else mine.set(key, value);
  const s = session;
  if (!s) return;
  saving = saving.then(() => api.savePref(s, { key, value: value === null ? null : value }).then(
    () => undefined,
    () => undefined,
  ));
}

/** Токен компьютера в памяти окна (из хранилища ОС или, в браузере, из хранилища окна). */
let device: string | null = null;

/** Старые ключи без привязки к сотруднику (замечание 72 к b1.2, 7 к b1.3) — убираются при запуске. */
function dropLegacy() {
  try {
    const old: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      // Копии видов и фильтров прежних сборок (retail.u.<сотрудник>.…) — тоже: они теперь только на сервере.
      if (k && (k.startsWith("retail.list.") || k.startsWith("retail.size.from.") || k.startsWith("retail.u."))) old.push(k);
    }
    for (const k of old) window.localStorage.removeItem(k);
  } catch {
    // Хранилище недоступно — убирать нечего.
  }
}

export const prefs = {
  posDraft(): string | null {
    return get(POS_DRAFT_KEY);
  },
  savePosDraft(v: string | null) {
    set(POS_DRAFT_KEY, v);
  },
  afterPay(): AfterPay {
    const v = get(AFTER_PAY_KEY);
    return v === "print" || v === "none" ? v : "ask";
  },
  saveAfterPay(v: AfterPay) {
    set(AFTER_PAY_KEY, v === "ask" ? null : v);
  },
  receiptPrinter(): string | null {
    return get(RECEIPT_PRINTER_KEY);
  },
  saveReceiptPrinter(name: string | null) {
    set(RECEIPT_PRINTER_KEY, name);
  },
  receiptTape(): 80 | 58 {
    return get(RECEIPT_TAPE_KEY) === "58" ? 58 : 80;
  },
  saveReceiptTape(mm: 80 | 58) {
    set(RECEIPT_TAPE_KEY, mm === 80 ? null : "58");
  },
  pinPad(): boolean {
    return get(PIN_PAD_KEY) === "1";
  },
  savePinPad(on: boolean) {
    set(PIN_PAD_KEY, on ? "1" : null);
  },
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
    if (id !== userId) mine.clear();
    userId = id;
    session = s;
  },
  /** Настройки сотрудника — с сервера при входе. */
  loadMine: async (): Promise<void> => {
    if (!session) return;
    const items = await api.prefs(session);
    mine.clear();
    for (const p of items) mine.set(p.key, p.value);
  },
  deviceToken: () => device,
  storeName: () => get(STORE_KEY) ?? "",
  saveStoreName: (name: string) => set(STORE_KEY, name),
  /** `large` — копия в полном размере; прежние сборки хранили 320 точек, такая заменяется при входе. */
  storeLogo: (): { id: string; data: string; large: boolean } | null => {
    try {
      const v = JSON.parse(get(LOGO_KEY) ?? "null") as { id?: unknown; data?: unknown; large?: unknown } | null;
      return typeof v?.id === "string" && typeof v.data === "string" ? { id: v.id, data: v.data, large: v.large === true } : null;
    } catch {
      return null;
    }
  },
  /** Логотип, который уже стоит значком программы на этом компьютере: номер файла; пусто — общий значок. */
  appIcon: (): string => get(ICON_KEY) ?? "",
  saveAppIcon: (id: string) => set(ICON_KEY, id || null),
  saveStoreLook: (look: StoreLook) => set(LOOK_KEY, JSON.stringify(look)),
  saveStoreLogo: (logo: { id: string; data: string } | null) => set(LOGO_KEY, logo && JSON.stringify({ ...logo, large: true })),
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
    set(LOGO_KEY, null);
    set(LOOK_KEY, null);
    set(LAST_USER_KEY, null);
    void osSecretSet(null);
  },
  lastUser: (): string | null => get(LAST_USER_KEY),
  saveLastUser: (id: string) => set(LAST_USER_KEY, id),
  /** «Работа без связи не запустилась» — уведомление с этого компьютера не чаще раза в сутки (ADR-0074). */
  localFailureDue: (): boolean => Date.now() - Number(get(LOCAL_FAILURE_KEY) ?? 0) > 24 * 3600 * 1000,
  saveLocalFailure: () => set(LOCAL_FAILURE_KEY, String(Date.now())),
  menuMode: (): MenuMode | null => {
    const m = get(MENU_KEY);
    return m === "full" || m === "icons" || m === "hidden" ? m : null;
  },
  saveMenuMode: (m: MenuMode) => set(MENU_KEY, m),
  /** Тема и масштаб сотрудника (§8.2; «Мой профиль › Внешний вид»): одна из семи тем, по умолчанию «Классика» (ADR-0045). */
  theme: (): Theme => themeOf(mine.get("look.theme")),
  saveTheme: (t: Theme) => setMine("look.theme", t),
  scale: (): Scale => {
    const v = mine.get("look.scale");
    return v === 90 || v === 115 ? v : 100;
  },
  saveScale: (n: Scale) => setMine("look.scale", n),
  /** Блоки «Главной» сотрудника: порядок и скрытые (ТЗ 2.13); `null` — исходный вид. Доступные блоки определяет сервер. */
  homeBlocks: (): HomeBlocksPref | null => {
    const v = mine.get("home.blocks") as Partial<HomeBlocksPref> | undefined;
    return v && Array.isArray(v.order) && Array.isArray(v.hidden) ? (v as HomeBlocksPref) : null;
  },
  saveHomeBlocks: (v: HomeBlocksPref | null) => setMine("home.blocks", v),
  /** Всё, что поменяли, уже на сервере: экран, который сервер собирает по настройкам, ждёт этого. */
  saved: (): Promise<void> => saving,
  /** Последний выбранный размер «от» в категории (ADR-0031 п. 3): список «от» открывается на нём. */
  sizeFrom: (category: string): string | null => {
    const v = mine.get(`sizefrom.${category}`);
    return typeof v === "string" ? v : null;
  },
  saveSizeFrom: (category: string, id: string) => setMine(`sizefrom.${category}`, id),
  /** Размерный ряд «от — до» и «полуразмеры» в категории — для следующего нового товара (замечание 53 к b1.2). */
  sizeRange: (category: string): { from: string; to: string; half: boolean } | null => {
    const v = mine.get(`size.${category}`) as { from?: unknown; to?: unknown; half?: unknown } | undefined;
    return v && typeof v.from === "string" && typeof v.to === "string" ? { from: v.from, to: v.to, half: v.half === true } : null;
  },
  saveSizeRange: (category: string, r: { from: string; to: string; half: boolean }) => setMine(`size.${category}`, r),
  /** Принтер этикеток этого компьютера и бумага в нём — «Настройки › Печать» (ADR-0049). */
  labelPrinter: (): string | null => get(LABEL_PRINTER_KEY) || null,
  saveLabelPrinter: (name: string) => set(LABEL_PRINTER_KEY, name),
  labelPaper: (): LabelPaperKey => {
    const v = get(LABEL_PAPER_KEY) as LabelPaperKey | null;
    return v && LABEL_PAPERS.includes(v) ? v : "58x40";
  },
  saveLabelPaper: (p: LabelPaperKey) => set(LABEL_PAPER_KEY, p),
  /** Сдвиг печати на термоленте, мм: плюс — вправо, минус — влево (замечание 604). */
  labelShift: (): LabelShift => LABEL_SHIFTS.find((v) => v === Number(get(LABEL_SHIFT_KEY) ?? 0)) ?? 0,
  saveLabelShift: (mm: LabelShift) => set(LABEL_SHIFT_KEY, String(mm)),
  /** Вид списка (⚙): порядок, скрытые столбцы, строк на странице — у каждого списка свой, для каждого сотрудника. */
  listView: (list: string): ListView | null => {
    // Только вид этого сотрудника: общий для компьютера вид (старые версии) не берётся (замечание 72 к b1.2).
    const v = mine.get(`list.${list}`) as Partial<ListView> | undefined;
    return v && Array.isArray(v.order) && Array.isArray(v.hidden) && typeof v.perPage === "number" ? (v as ListView) : null;
  },
  saveListView: (list: string, v: ListView | null) => setMine(`list.${list}`, v),
  /** Фильтры, период, поиск и сортировка списка — для сотрудника, в том числе после перезапуска. */
  listState: <S>(list: string): Partial<S> | null => {
    const v = mine.get(`state.${list}`);
    return v && typeof v === "object" ? (v as Partial<S>) : null;
  },
  saveListState: (list: string, v: unknown) => setMine(`state.${list}`, v),
  /** Последние запросы общего поиска сотрудника, новые первыми (ТЗ §9.10). */
  recentSearches: (): string[] => {
    const v = mine.get("search.recent");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  },
  saveRecentSearch: (q: string) => setMine("search.recent", [q, ...prefs.recentSearches().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 5)),
  /** «Сбросить мои настройки таблиц» (Внешний вид): виды, фильтры и сортировка всех списков этого сотрудника. */
  resetMyTables: () => {
    for (const k of [...mine.keys()]) if (k.startsWith("list.") || k.startsWith("state.")) mine.delete(k);
    if (session) void api.resetMyTables(session).catch(() => undefined);
  },
};

export interface HomeBlocksPref {
  order: string[];
  hidden: string[];
}

export interface ListView {
  order: string[];
  hidden: string[];
  perPage: number;
  /** «Фото товара» в ⚙: `false` — без миниатюры в столбце «Товар»; нет значения — с ней. */
  photo?: boolean;
}

/** Режимы бокового меню (ТЗ 8.1): полное → значки → скрытое → полное. */
export type MenuMode = "full" | "icons" | "hidden";
export type Theme = ThemeId;
export type Scale = 90 | 100 | 115;

/** Тема и масштаб — атрибуты корня страницы: значения токенов меняет только `tokens.css` (§8.2). */
export function applyLook(theme: Theme, scale: Scale) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.scale = String(scale);
}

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
