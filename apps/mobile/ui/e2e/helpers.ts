import { readFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

/** Вывод `retail-server seed-demo … --goods` (файл из переменной SEED_FILE). */
export function readSeed() {
  const file = process.env.SEED_FILE;
  if (!file) throw new Error("SEED_FILE не задан");
  const text = readFileSync(file, "utf8");
  const head = /e-mail (\S+), пароль (\S+)/.exec(text);
  const pin = /PIN для входа (\d{4})/.exec(text);
  if (!head?.[1] || !head[2] || !pin?.[1]) throw new Error("в выводе seed-demo нет e-mail, пароля или PIN-кода");
  return { email: head[1], password: head[2], pin: pin[1], badge: /Дарья .*бейдж (\S+)/.exec(text)?.[1] ?? "" };
}

/** Подключить телефон: общий или личный — `owner`, часть имени владельца (ADR-0107). */
export async function register(page: Page, name = "Телефон продавца", owner?: string) {
  const seed = readSeed();
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Подключение телефона" })).toBeVisible();
  await page.getByRole("button", { name: "Войти как владелец" }).click();
  await page.getByLabel("E-mail").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByLabel("Название телефона").fill(name);
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByRole("heading", { name: "Чей это телефон?" })).toBeVisible();
  const connect = page.getByRole("button", { name: "Подключить телефон" });
  if (owner) {
    // Владелец магазина выбран сразу (ADR-0113).
    await expect(page.getByRole("button", { name: /^Чей это телефон.*Дарья/ })).toBeVisible();
    await expect(connect).toBeEnabled();
    await page.getByRole("button", { name: /^Чей это телефон/ }).click();
    await page.getByRole("dialog").getByRole("radio", { name: new RegExp(owner) }).click();
  } else await page.getByRole("radio", { name: "Общий" }).click();
  await connect.click();
  if (owner) await expect(page.getByRole("button", { name: "Цифра 1", exact: true })).toBeVisible();
  else await expect(person(page)).toBeVisible();
}

/** Вход на общем телефоне: кто войдёт — кнопка, которая открывает список. */
export const person = (page: Page) => page.getByRole("button", { name: /^Сотрудник: ./ });
export async function pickPerson(page: Page, name: RegExp) {
  await person(page).click();
  await page.getByRole("dialog", { name: "Сотрудник" }).getByRole("radio", { name }).click();
}

/** Вход: круглые цифры на экране. */
export async function typePin(page: Page, pin: string) {
  for (const d of pin) await page.getByRole("button", { name: `Цифра ${d}`, exact: true }).click();
}

/** Окно подтверждения: круглые цифры программы; поля с курсором нет, клавиатура телефона не открывается (1150, ADR-0120). */
export async function confirmPin(page: Page, pin = readSeed().pin) {
  const w = page.getByRole("dialog").last();
  const pad = w.locator(".uk-pinpad");
  await expect(pad).toBeVisible();
  await expect(w.locator(".uk-pin-input input")).toHaveCount(0);
  await expect(w.getByRole("button", { name: /Показать цифры|Скрыть цифры/ })).toHaveCount(0);
  for (const d of pin) await pad.getByRole("button", { name: d, exact: true }).click();
  expect(await page.evaluate(() => document.activeElement?.matches("input, textarea") ?? false)).toBe(false);
}

/** Свой новый PIN-код: дважды круглыми цифрами, четвёртая ведёт к повтору. */
export async function newPin(page: Page, pin: string) {
  const pad = page.locator(".uk-pinpad");
  for (const d of pin + pin) await pad.getByRole("button", { name: d, exact: true }).click();
}

export async function login(page: Page) {
  const digit = page.getByRole("button", { name: "Цифра 1", exact: true });
  await expect(digit).toBeVisible();
  // Личный телефон: имя не выбирают.
  await expect(person(page).or(page.locator(".m-entry__own"))).toBeVisible();
  if (await person(page).count()) await pickPerson(page, /Дарья/);
  await typePin(page, readSeed().pin);
  await expect(bottom(page)).toBeVisible();
}

/** Программу свернули или погас экран телефона, `back` — и вернулись (ADR-0139). */
export async function leave(page: Page, back = true) {
  await page.evaluate((returned) => {
    const turn = (to: string) => {
      Object.defineProperty(document, "visibilityState", { value: to, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    turn("hidden");
    if (!returned) return;
    turn("visible");
    Reflect.deleteProperty(document, "visibilityState");
  }, back);
}
export const lockedScreen = (page: Page) => page.getByRole("heading", { name: "Программа заблокирована" });

/** Меню внизу: пять постоянных кнопок (ADR-0127). */
export const bottom = (page: Page) => page.getByRole("navigation", { name: "Меню" });
/** Действия документа, карточки и выбранных строк — на месте меню. */
export const actions = (page: Page) => page.getByRole("group", { name: "Действия" });

/** Названия действий внизу по порядку (ADR-0149). */
export const actionNames = (page: Page) => actions(page).last().getByRole("button").evaluateAll((all) => all.map((e) => e.getAttribute("aria-label")));
/** Кнопка окна «Поделиться»: у Excel печати нет. */
export const SEND = /^(Напечатать, сохранить, отправить|Сохранить или отправить)$/;
/** Галочка в шапке верхней страницы документа: «К данным», «Провести», «Добавить», «Сохранить» (ADR-0149). */
export const finish = (page: Page) => page.locator(".m-finish button").last();
/** Крестик или стрелка верхней страницы документа. */
export const leftTop = (page: Page) => page.locator(".m-head > .m-ib:first-child, .uk-sp__back").last();
/** Закрыть «Добавить товар»: новый документ открывает его сам. */
export async function closeGoods(page: Page) {
  await expect(page.locator(".uk-sp")).toBeVisible();
  await leftTop(page).click();
  await expect(page.locator(".uk-sp")).toHaveCount(0);
}
/** Списание и переоценка: найти товар в «Выберите товары» и открыть его размеры или цену. */
export async function pickGoods(page: Page, q: string) {
  await page.getByRole("button", { name: "Найти товар" }).last().click();
  await page.locator(".uk-gp__q").fill(q);
  await page.locator(".uk-sp .m-row").first().click();
  // Списание открывает размеры нажатием на строку, переоценка отмечает товар и ждёт галочки.
  const next = finish(page).and(page.getByRole("button", { name: "Далее", exact: true }));
  await expect(next.or(page.locator(".uk-sp:not(:has(.uk-gp))")).first()).toBeVisible();
  if (await next.count()) await next.click();
}

/** «+» списка: один способ — сразу форма, несколько — лист с выбором. */
export async function add(page: Page, name: string) {
  const one = page.locator(".m-head").getByRole("button", { name, exact: true });
  const many = page.locator(".m-head").getByRole("button", { name: "Добавить", exact: true });
  await expect(one.or(many)).toBeVisible();
  if (await one.count()) return one.click();
  await many.click();
  await page.getByRole("dialog", { name: "Добавить" }).getByRole("button", { name, exact: true }).click();
}
/** Вкладка документа: «Товары 3» или «Данные» (ADR-0149). */
export const docStep = (page: Page, name: string) => page.getByRole("navigation", { name: "Разделы документа" }).getByRole("button", { name: new RegExp(`^${name}`) });
/** Раздел — плиткой на «Главной». */
export async function tile(page: Page, name: string) {
  await page.evaluate(() => (window.location.hash = "#/home"));
  await page.getByRole("navigation", { name: "Разделы" }).getByRole("button", { name, exact: true }).click();
}

/** Сдвиг строки пальцем: `by` — на сколько точек, вправо больше нуля. */
export async function swipe(page: Page, row: ReturnType<Page["locator"]>, by: number) {
  // Список после открытия читается заново: строку могли заменить между поиском и замером.
  const boxOf = async () => {
    const found = await row.boundingBox();
    if (!found) throw new Error("строки нет на экране");
    return found;
  };
  let box = { x: 0, y: 0, width: 0, height: 0 };
  await expect(async () => {
    box = await boxOf();
  }).toPass({ timeout: 5000 });
  const x = box.x + (by > 0 ? 40 : box.width - 40);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + by / 2, y, { steps: 4 });
  await page.mouse.move(x + by, y, { steps: 4 });
  await page.mouse.up();
}

/** Надпись на кнопке видна: контраст с фоном не ниже 3 (замечание 827 — тёмный текст на тёмной кнопке). */
export async function readable(page: Page, where: string) {
  const bad = await page.evaluate(() => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const rgba = (color: string): number[] => {
      if (!ctx) return [0, 0, 0, 0];
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const light = (c: number[]) => {
      const [r = 0, g = 0, b = 0] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    /** Ближайший непрозрачный фон; полупрозрачный или картинка — проверить нельзя. */
    const back = (el: Element | null): number[] | null => {
      for (let e = el; e; e = e.parentElement) {
        const s = getComputedStyle(e);
        if (s.backgroundImage !== "none") return null;
        const c = rgba(s.backgroundColor);
        if (c[3] === 255) return c;
        if ((c[3] ?? 0) > 0) return null;
      }
      return null;
    };
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("button:not(:disabled), .m-toast")) {
      const r = el.getBoundingClientRect();
      const shown = el.innerText?.trim();
      const bg = shown && r.width > 0 && r.height > 0 ? back(el) : null;
      if (!bg) continue;
      const [a, b] = [light(rgba(getComputedStyle(el).color)), light(bg)];
      const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (contrast < 3) out.push(`не видна надпись «${shown}»: ${contrast.toFixed(1)}`);
    }
    return out;
  });
  expect.soft(bad, where).toEqual([]);
}

/** Надпись и значок — по центру кнопки, переключателя и метки; строки списков и поля выбора — слева, у них свой вид. */
async function centred(page: Page, where: string) {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    const rows = ".m-row, .m-line, .m-nav, .uk-guide button, .uk-set-entry, .uk-pick__btn, .uk-chat__tile, .uk-morefields, .uk-steps__item, .uk-themes__tile, .m-swipe__side button";
    for (const el of document.querySelectorAll<HTMLElement>("button, [role=radio], [role=tab], .m-tag, .uk-pill")) {
      const box = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (el.matches(rows) || box.width < 8 || box.height < 8 || s.visibility === "hidden" || s.backgroundColor === "rgba(0, 0, 0, 0)") continue;
      const parts: DOMRect[] = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
      while (walk.nextNode()) {
        const n = walk.currentNode;
        // Число у значка стоит в его углу.
        if ((n instanceof Element ? n : n.parentElement)?.closest(".m-badge")) continue;
        if (n instanceof Text && n.data.trim() && !n.parentElement?.closest(".uk-visually-hidden")) {
          const range = document.createRange();
          range.selectNodeContents(n);
          parts.push(...range.getClientRects());
        } else if (n instanceof SVGSVGElement || n instanceof HTMLImageElement || (n instanceof HTMLElement && getComputedStyle(n).backgroundColor !== "rgba(0, 0, 0, 0)")) parts.push(n.getBoundingClientRect());
      }
      const seen = parts.filter((r) => r.width >= 1 && r.height >= 1);
      if (!seen.length) continue;
      const [l, r] = [Math.min(...seen.map((x) => x.left)), Math.max(...seen.map((x) => x.right))];
      const [t, b] = [Math.min(...seen.map((x) => x.top)), Math.max(...seen.map((x) => x.bottom))];
      const [dx, dy] = [(l + r - box.left - box.right) / 2, (t + b - box.top - box.bottom) / 2];
      const name = el.innerText.trim() || el.ariaLabel || el.className;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) out.push(`не по центру «${name}»: ${dx.toFixed(1)}, ${dy.toFixed(1)}`);
      if (l < box.left - 1 || r > box.right + 1 || t < box.top - 1 || b > box.bottom + 1) out.push(`не помещается «${name}»`);
    }
    return [...new Set(out)];
  });
  expect.soft(bad, where).toEqual([]);
}

/** Экран помещается по ширине, а всё, что нажимают, — не мельче пальца. */
export async function fits(page: Page, where: string) {
  await readable(page, where);
  await centred(page, where);
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    const wide = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > wide) out.push(`страница шире экрана: ${document.documentElement.scrollWidth}`);
    for (const el of document.querySelectorAll<HTMLElement>(".m-app button, .m-sheet button")) {
      if (el.closest(".m-desk, .m-pos .uk-rmk__scrim")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 40 && !el.closest(".m-facts")) out.push(`мелкая кнопка «${el.textContent ?? ""}» ${Math.round(r.height)}`);
      if (!el.closest(".m-chips, .m-who, .m-swipe__side") && (r.right > wide + 1 || r.left < -1)) out.push(`за краем экрана: «${el.textContent ?? el.ariaLabel ?? ""}»`);
    }
    return out;
  });
  expect.soft(bad, where).toEqual([]);
}

/** Ошибки страницы и сервера: после каждого шага их не должно быть. `interactive-widget` — для Android, Safari его пропускает. */
export function watch(page: Page): string[] {
  const errors: string[] = [];
  // Страницу открыли заново, а ответ ещё шёл: Safari пишет прерванный запрос как «due to access control checks». Для адреса
  // самой страницы (и её blob:) настоящего отказа по источнику не бывает; ошибки сервера ловит `response` ниже.
  const cut = (text: string) => text.endsWith("due to access control checks.") && text.includes(`/${new URL(page.url()).host}/`);
  page.on("pageerror", (e) => !cut(e.message) && errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !cut(m.text()) && !/Failed to load resource|interactive-widget/.test(m.text()) && errors.push(m.text()));
  page.on("response", (r) => r.status() >= 500 && errors.push(`${r.status()} ${r.url()}`));
  return errors;
}

/** Открыть экран по адресу и дождаться данных. */
export const opener = (page: Page) => async (hash: string) => {
  await page.evaluate((h) => (window.location.hash = h), hash);
  await expect(page.locator(".m-loading")).toHaveCount(0);
};

/** Штрихкод EAN-13 полосами: 1 — чёрная. */
function bars(code: string) {
  const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
  const order = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"][Number(code[0])] ?? "";
  const flip = (s: string) => s.replace(/./g, (b) => (b === "1" ? "0" : "1"));
  const digit = (i: number) => L[Number(code[i])] ?? "";
  const left = [...order].map((k, i) => (k === "L" ? digit(i + 1) : [...flip(digit(i + 1))].reverse().join("")));
  const right = [0, 1, 2, 3, 4, 5].map((i) => flip(digit(i + 7)));
  return `101${left.join("")}01010${right.join("")}101`;
}

/**
 * Камера телефона для проверки: в кадре — штрихкод `code`; пустой — в кадре ничего нет. WebKit для Linux показывает
 * съёмку холста только один раз на страницу (второе видео — кадр 0×0), поэтому там, где камеру открывают несколько раз,
 * кадр берётся прямо с холста (`direct`), а настоящий показ видео проверяет касса. Съёмка там же иногда замирает на
 * первом коде: следующие коды в WebKit тоже берутся с холста, первый уже прочитан с видео.
 */
export async function fakeCamera(page: Page, code: string, direct = false) {
  const webkit = page.context().browser()?.browserType().name() === "webkit";
  await page.evaluate(([stripes, still, stalls]) => {
    const w = window as unknown as { cameraBars?: string; cameraDirect?: () => void };
    const first = w.cameraBars === undefined;
    if (stalls && w.cameraBars && stripes) w.cameraDirect?.();
    w.cameraBars = stripes;
    if (!first) return;
    // На прототипе: свойство самого `mediaDevices` WebKit теряет, когда создаёт объект заново.
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");
    const draw = () => {
      if (!ctx) return;
      ctx.fillStyle = "#e8e4dc";
      ctx.fillRect(0, 0, 1280, 720);
      ctx.fillStyle = "#111";
      [...(w.cameraBars ?? "")].forEach((b, i) => b === "1" && ctx.fillRect(400 + i * 5, 260, 5, 200));
      window.requestAnimationFrame(draw);
    };
    draw();
    const real = CanvasRenderingContext2D.prototype.drawImage as (this: CanvasRenderingContext2D, ...a: unknown[]) => void;
    w.cameraDirect = () => {
      CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, from: unknown, ...rest: unknown[]) {
        real.call(this, from instanceof HTMLVideoElement ? canvas : from, ...rest);
      } as typeof CanvasRenderingContext2D.prototype.drawImage;
    };
    if (!still) {
      MediaDevices.prototype.getUserMedia = () => Promise.resolve(canvas.captureStream(15));
      return;
    }
    MediaDevices.prototype.getUserMedia = () => Promise.resolve(new MediaStream());
    HTMLMediaElement.prototype.play = () => Promise.resolve();
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { get: () => canvas.width });
    Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { get: () => canvas.height });
    w.cameraDirect();
  }, [code && bars(code), direct, webkit] as const);
}

/** Проверка упала: что на экране и работает ли в этом браузере камера. */
export async function explain(page: Page, status?: string) {
  if (status === "failed" || status === "timedOut") console.log(await cameraFacts(page), await page.locator("body").innerText());
}

/** Что умеет браузер проверки с камерой: печатается, если камера не открылась. */
const cameraFacts = (page: Page) =>
  page.evaluate(async () => {
    const soon = (p: Promise<unknown>) => Promise.race([p.then(() => "да", (e: unknown) => String(e)), new Promise<string>((r) => window.setTimeout(() => r("не ответил"), 2500))]);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    let stream = "нет";
    try {
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: true });
      stream = "да";
    } catch (e) {
      stream = String(e);
    }
    document.body.append(video);
    const plays = await soon(video.play());
    await new Promise((r) => window.setTimeout(r, 1000));
    const size = `${video.videoWidth}×${video.videoHeight}`;
    video.remove();
    return `камера: ${stream}; показ: ${plays}; кадр: ${size}; на экране: ${document.querySelector(".m-cam")?.textContent ?? ""}`;
  });

/** Раздел кассы внизу экрана (ADR-0145). */
export const part = (page: Page, name: "Продажа" | "Возврат" | "Отложенные" | "Чеки" | "Смена") => page.getByRole("navigation", { name: "Разделы кассы" }).getByRole("button", { name, exact: true });

/** Найти товар в кассе и добавить размер, которого хватит на две пары; `one` — последнюю пару: пары для других проверок не тратятся. */
export async function addGoods(page: Page, what = "кож", one = false) {
  await page.getByRole("button", { name: "Поиск", exact: true }).click();
  await page.getByRole("searchbox").fill(what);
  await page.locator(".m-sizes button", { has: page.locator("small", { hasText: one ? /^1$/ : /^([2-9]|\d\d)$/ }) }).first().click();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
}

/** Закрыть смену без расхождения: следующая проверка откроет свою. */
export async function closeShift(page: Page, look?: () => Promise<void>) {
  await part(page, "Смена").click();
  await page.locator(".m-pay").getByRole("button", { name: "Закрыть смену" }).click();
  const w = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = w.locator(".uk-rmk__row", { hasText: "Должно быть" }).locator("span").nth(1);
  await w.getByLabel("Посчитано в кассе").fill((await expected.innerText()).replace(/[^\d,]/g, ""));
  await expect(w.getByText("сходится", { exact: true })).toBeVisible();
  await look?.();
  await w.getByRole("button", { name: "Закрыть смену" }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Смена № .+ закрыта$/ })).toBeVisible();
  // Закрывший остаётся в программе, на «Главной» (замечание 1145).
  await expect(page.locator(".m-head").getByText("Главная", { exact: true })).toBeVisible();
}

/** Меню «Поделиться» телефона: запоминает файлы вместо показа. `deny` — первый раз отказывает: нажатие уже не действует. */
export async function catchShare(page: Page, deny = false) {
  await page.evaluate((refuse) => {
    const w = window as unknown as { sentFiles: File[]; refuse: boolean };
    w.sentFiles = [];
    w.refuse = refuse;
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "userActivation", { value: { isActive: false }, configurable: true });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: (d: { files: File[] }) => {
        if (w.refuse) {
          w.refuse = false;
          return Promise.reject(new DOMException("нажатие не действует", "NotAllowedError"));
        }
        w.sentFiles.push(...d.files);
        return Promise.resolve();
      },
    });
  }, deny);
}

/** Отправленный файл (приёмка из проверки загрузки — 442 товара, 31 страница: на машине CI это секунды): имя, первые знаки, страницы и доля чёрного на первой странице; `like` — снимок, с которым она сверяется. */
export async function sharedFile(page: Page, like?: Buffer, edge = 0) {
  await expect.poll(() => page.evaluate(() => (window as unknown as { sentFiles: File[] }).sentFiles.length), { timeout: 30_000 }).toBe(1);
  return page.evaluate(
    async ([shot, cut]) => {
      const file = (window as unknown as { sentFiles: File[] }).sentFiles[0];
      if (!file) throw new Error("файла нет");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const raw = new TextDecoder("latin1").decode(bytes);
      const out = { name: file.name, head: raw.slice(0, 4), pages: raw.split("/Type /Page ").length - 1, size: /MediaBox \[0 0 (\S+) (\S+)\]/.exec(raw)?.slice(1).map(Number) ?? [], ink: 0, differs: 0 };
      const image = /\/DCTDecode \/Length (\d+) >>\nstream\n/.exec(raw);
      if (!image) return out;
      // Темнота по клеткам: 17 на 25.
      const cells = async (from: BlobPart, side: number) => {
        const m = await createImageBitmap(new Blob([from]));
        const c = document.createElement("canvas");
        c.width = 340;
        c.height = 500;
        const g = c.getContext("2d");
        g?.drawImage(m, m.width * side, 0, m.width * (1 - 2 * side), m.height, 0, 0, 340, 500);
        const d = g?.getImageData(0, 0, 340, 500).data ?? [];
        const sum = new Array<number>(425).fill(0);
        for (let i = 0; i < 170000; i++) {
          const at = Math.floor(i / 340 / 20) * 17 + Math.floor((i % 340) / 20);
          sum[at] = (sum[at] ?? 0) + (255 - (d[i * 4 + 1] ?? 255)) / 255 / 400;
        }
        return sum;
      };
      const total = (x: number[]) => x.reduce((a, b) => a + b, 0);
      const at = image.index + image[0].length;
      const drawn = await cells(bytes.slice(at, at + Number(image[1])), cut);
      out.ink = total(drawn) / 425;
      if (shot) {
        const seen = await cells(Uint8Array.from(atob(shot), (c) => c.charCodeAt(0)), 0);
        out.differs = total(drawn.map((v, i) => Math.abs(v - (seen[i] ?? 0)))) / total(seen);
      }
      return out;
    },
    [like?.toString("base64") ?? "", edge] as const,
  );
}
