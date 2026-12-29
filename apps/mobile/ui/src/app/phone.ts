/** Настройки самого телефона — «Настройки › Этот телефон»: хранятся на нём, а не у сотрудника. */
export interface PhonePrefs {
  /** Раздел, с которого открывается программа; пусто — «Главная». */
  start: string;
  look: "rows" | "compact";
  vibrate: boolean;
  /** Кому на личном телефоне уже предлагали Face ID: само предложение — один раз. */
  faceAsked: string;
}

const KEY = "retail.phone";
const DEFAULTS: PhonePrefs = { start: "", look: "rows", vibrate: true, faceAsked: "" };

export function phonePrefs(): PhonePrefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Partial<PhonePrefs>) };
  } catch {
    return DEFAULTS;
  }
}

export function savePhonePrefs(p: Partial<PhonePrefs>): PhonePrefs {
  const next = { ...phonePrefs(), ...p };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Хранилище недоступно — выбор действует до закрытия программы.
  }
  return next;
}

export const phonePlatform = (userAgent: string): "android" | "ios" => (/Android/i.test(userAgent) ? "android" : "ios");

type Internals = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
const shell = (): Internals | null => (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__ ?? null;

/** Установленное приложение, а не страница в браузере. */
export const inApp = () => shell() !== null;

/** Короткая вибрация: отсканировано, строка выделена. */
export function buzz() {
  if (!phonePrefs().vibrate) return;
  const app = shell();
  if (app) void app.invoke("haptic").catch(() => undefined);
  else navigator.vibrate?.(20);
}

/** «Поделиться» текстом: системное меню; его нет — в буфер обмена. `copied` — текст скопирован. */
export async function shareText(text: string): Promise<"shared" | "copied"> {
  const app = shell();
  if (app) {
    await app.invoke("share_text", { text });
    return "shared";
  }
  if (navigator.share) {
    // Меню закрыли, ничего не выбрав, — это не ошибка.
    await navigator.share({ text }).catch(() => undefined);
    return "shared";
  }
  await navigator.clipboard.writeText(text);
  return "copied";
}

/** Оболочка приложения; `null` — страница открыта в браузере (iPhone через Safari, ADR-0095). */
export const nativeShell = shell;

/**
 * Сколько экрана закрыла клавиатура iPhone: переменные `--view-top` и `--view-bottom` для экрана и окон. `data-osk` —
 * клавиатура открыта (и на Android, где экран над ней становится ниже): круглым цифрам PIN-кода места нет (ADR-0120).
 */
export function followKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const root = document.documentElement;
  let width = 0;
  let tall = 0;
  const fit = () => {
    if (width !== view.width) [width, tall] = [view.width, 0];
    if (view.scale <= 1.01) {
      tall = Math.max(tall, view.height, window.innerHeight);
      root.toggleAttribute("data-osk", tall - view.height > 120);
    }
    // Страницу увеличили пальцами — это не клавиатура.
    const hidden = view.scale > 1.01 ? 0 : Math.round(window.innerHeight - view.height);
    root.style.setProperty("--view-top", hidden > 80 ? `${Math.round(view.offsetTop)}px` : "0px");
    root.style.setProperty("--view-bottom", hidden > 80 ? `${Math.max(0, hidden - Math.round(view.offsetTop))}px` : "0px");
  };
  // Клавиатура встала: поле, в которое набирают, — выше закреплённых кнопок (`scroll-margin` в стилях, замечание 952).
  const show = () => {
    const el = document.activeElement;
    if (el instanceof HTMLElement && el.matches("input, textarea")) el.scrollIntoView({ block: "nearest" });
  };
  let later = 0;
  const settle = () => {
    window.clearTimeout(later);
    later = window.setTimeout(show, 120);
  };
  fit();
  view.addEventListener("resize", () => {
    fit();
    settle();
  });
  view.addEventListener("scroll", fit);
  document.addEventListener("focusin", settle);
}

/** Когда проверять сдвиг после поворота, мс: iPhone переставляет экран не сразу, а за несколько кадров. */
const SETTLE = [0, 100, 300, 700];

/**
 * После поворота со значка iOS 27 оставляет страницу сдвинутой на высоту полосы с часами: нарисовано всё на месте, а
 * касания попадают мимо кнопок (замечание 967). Сама программа страницу не прокручивает — прокручиваются только области
 * внутри неё, поэтому любой сдвиг лишний. Пока открыта клавиатура или страница увеличена, сдвиг ведёт сам телефон.
 */
export function keepPageInPlace() {
  const view = window.visualViewport;
  const root = document.documentElement;
  const fix = () => {
    if (view && (view.scale > 1.01 || window.innerHeight - view.height > 80)) return;
    // `scrollY` при этом сдвиге бывает и 0 — его видно по положению страницы и видимой области.
    const off = [window.scrollX, window.scrollY, view?.offsetTop ?? 0, root.getBoundingClientRect().top];
    if (off.some((v) => Math.abs(v) >= 1)) window.scrollTo(0, 0);
  };
  let timers: number[] = [];
  const settle = () => {
    timers.forEach((t) => window.clearTimeout(t));
    timers = SETTLE.map((ms) => window.setTimeout(fix, ms));
  };
  view?.addEventListener("resize", settle);
  for (const e of ["resize", "orientationchange", "pageshow"]) window.addEventListener(e, settle);
  document.addEventListener("visibilitychange", settle);
  // Сдвиг появился позже: первое же касание возвращает страницу на место.
  document.addEventListener("touchstart", fix, { capture: true, passive: true });
}

/** Полоса под часами — в цвет экрана: тема меняется — меняется и она (замечание 841). */
export function followTheme() {
  const root = document.documentElement;
  const paint = () => {
    const ground = getComputedStyle(root).getPropertyValue("--ground").trim();
    if (!ground) return;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", ground);
    // Новые iPhone берут цвет полосы не из `theme-color`, а из фона самой страницы.
    root.style.background = ground;
    document.body.style.background = ground;
  };
  paint();
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
}

/**
 * Поля программы — не анкета: телефон не предлагает вписать контакт и не исправляет артикулы и коды мест. Своя
 * подсказка остаётся там, где поле её просит само (`autocomplete` у входа).
 */
export function quietFields() {
  const quiet = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement) || el.dataset.quiet !== undefined) return;
    el.dataset.quiet = "";
    if (!el.hasAttribute("autocomplete")) el.setAttribute("autocomplete", "off");
    el.setAttribute("autocorrect", "off");
    el.setAttribute("spellcheck", "false");
  };
  // Касание — раньше фокуса: Safari решает про подсказку, когда поле получает фокус.
  document.addEventListener("pointerdown", quiet, true);
  document.addEventListener("focusin", quiet, true);
}

const TEXT = 'textarea, input:not([type="checkbox"], [type="radio"], [type="file"], [type="button"], [type="submit"], [type="range"], [type="color"])';

/**
 * Клавиатура телефона открывается только по касанию поля (замечание 950). Экраны компьютера сами ставят курсор в первое
 * поле окна: на телефоне это поднимает клавиатуру на пол-экрана. Курсор ставится сам, где кроме набора делать нечего:
 * PIN-код без других полей в окне и поиск, открытый своим значком (`data-keyboard`), — и при переходе между полями
 * одной формы, когда клавиатура уже открыта. Касание и «Далее» на клавиатуре сюда не попадают: их ведёт сам браузер.
 */
export function quietFocus() {
  const native = HTMLElement.prototype.focus;
  const around = (e: Element) => e.closest('[role="dialog"], [role="alertdialog"], form') ?? document.body;
  HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) {
    if (!this.matches(TEXT) || this.matches("[data-keyboard]")) return native.call(this, options);
    const box = around(this);
    if (this.matches('[data-scan="badge"]') && [...box.querySelectorAll(TEXT)].every((e) => e.matches('[data-scan="badge"]'))) return native.call(this, options);
    const now = document.activeElement;
    if (!(now instanceof HTMLElement) || !now.matches(TEXT)) return;
    if (around(now) === box && box !== document.body) native.call(this, options);
    else now.blur();
  };
}
