import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, pick, saving, typePin, typeSetting } from "./helpers";
import { readSeed } from "./seed";

/** «Профиль компании»: логотип в круге, запуск программы и название магазина в заголовке (ADR-0089). */
const seed = readSeed();
const LOGO = "/api/v1/core/company/logo";

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

/** На экране запуска что-то нарисовано поверх фона: в верхней половине (логотип) и в нижней (название). На медленном
 * компьютере логотип и название — отдельными холстами поверх общего. */
const drawn = (boot: Locator) =>
  boot.evaluate((b) => {
    const all = [...b.querySelectorAll("canvas")];
    const box = all[0]?.getBoundingClientRect();
    if (!box?.width) return false;
    const c = Object.assign(document.createElement("canvas"), { width: Math.round(box.width), height: Math.round(box.height) });
    const g = c.getContext("2d");
    if (!g) return false;
    for (const l of all) {
      const r = l.getBoundingClientRect();
      g.globalAlpha = Number(getComputedStyle(l).opacity);
      g.drawImage(l, r.x - box.x, r.y - box.y, r.width, r.height);
    }
    const marks = (y0: number, y1: number) => {
      const d = g.getImageData(0, Math.round(c.height * y0), c.width, Math.round(c.height * (y1 - y0))).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 244) + Math.abs(d[i + 1] - 242) + Math.abs(d[i + 2] - 237) > 90) n++;
      return n > 60;
    };
    return marks(0.2, 0.6) && marks(0.6, 0.85);
  });

/** Картинка 600×200: красная слева, синяя справа. */
async function picture(page: Page) {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 200;
    const g = c.getContext("2d");
    if (g) {
      g.fillStyle = "red";
      g.fillRect(0, 0, 300, 200);
      g.fillStyle = "blue";
      g.fillRect(300, 0, 300, 200);
    }
    return c.toDataURL("image/png").split(",")[1];
  });
  return { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

test("логотип: загрузка, сдвиг и масштаб, запуск программы с ним, правка кадра, удаление", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/company");
  const head = page.getByRole("region", { name: "Логотип" });
  const file = head.locator('input[type="file"]');
  await file.setInputFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("текст") });
  await expect(head.getByRole("alert")).toContainText("Подходит картинка PNG, JPG или WebP");

  await file.setInputFiles(await picture(page));
  const dialog = page.getByRole("dialog", { name: "Логотип" });
  const zoom = dialog.getByRole("slider", { name: "Масштаб" });
  const frame = dialog.getByRole("group", { name: /Кадр логотипа/ });
  // Вытянутая картинка сначала видна целиком, вокруг — цвет её угла.
  await expect(dialog.getByRole("radio", { name: "Цвет картинки" })).toBeChecked();
  // Цвет точки кадра словом: сжатие картинки меняет оттенок на единицы.
  const pixel = (x: number, y: number) =>
    frame.locator("canvas").evaluate(
      (c: HTMLCanvasElement, [px, py]) => {
        const [r, , b] = c.getContext("2d")?.getImageData(c.width * px, c.height * py, 1, 1).data ?? [0, 0, 0];
        return r > 200 && b < 60 ? "red" : b > 200 && r < 60 ? "blue" : `${r},${b}`;
      },
      [x, y] as const,
    );
  expect(await pixel(0.25, 0.5)).toBe("red");
  expect(await pixel(0.75, 0.5)).toBe("blue");
  // Окно целиком помещается на ноутбуке 1366×768, а в узком окне прокручивается только вниз.
  for (const [width, height] of [[1366, 768], [640, 560]]) {
    await page.setViewportSize({ width, height });
    const fit = await dialog.evaluate((d) => ({ side: d.scrollWidth - d.clientWidth, down: d.scrollHeight - d.clientHeight, wide: document.documentElement.scrollWidth - innerWidth }));
    expect(fit.side).toBeLessThanOrEqual(0);
    expect(fit.wide).toBeLessThanOrEqual(0);
    if (width > 760) expect(fit.down).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const start = Number(await zoom.inputValue());
  await dialog.getByRole("button", { name: "Заполнить круг" }).click();
  await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(start);
  // Перетащили влево — середина круга стала синей.
  const box = await frame.boundingBox();
  if (!box) throw new Error("нет кадра");
  await page.mouse.move(box.x + 200, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 150, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => pixel(0.5, 0.5)).toBe("blue");
  const saved = page.waitForResponse((r) => r.url().endsWith(LOGO) && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "Сохранить" }).click();
  expect((await saved).ok()).toBe(true);
  await expect(dialog).toHaveCount(0);

  // Логотип — в профиле и в меню магазина, без повторного входа.
  await expect(head.locator(".uk-mark img")).toBeVisible();
  await expect(page.locator(".uk-store__mark img")).toBeVisible();

  // На листах A4, на табличке с QR-кодом и на странице покупателя логотип тоже стоит, без настройки.
  await go(page, "#/stock/receipts");
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  await expect(page.locator(".uk-a4__hd img").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".uk-a4__hd img")).toHaveCount(0);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Контрагенты" }).click();
  await page.getByRole("link", { name: "Покупатели", exact: true }).click();
  await page.getByRole("button", { name: "Пригласить покупателя" }).click();
  await page.getByRole("menuitem", { name: "Пригласить по QR-коду" }).click();
  const invite = page.getByRole("dialog", { name: "Пригласить покупателя" });
  await invite.getByRole("radio", { name: "По ссылке" }).click();
  const link = await invite.getByLabel("Ссылка на анкету").inputValue();
  await invite.getByRole("radio", { name: "По QR-коду" }).click();
  await invite.getByRole("button", { name: "Напечатать табличку" }).click();
  await expect(page.locator(".uk-poster__logo").first()).toBeVisible();
  await page.keyboard.press("Escape");
  const phone = await page.context().newPage();
  await phone.goto(link);
  await expect.poll(() => phone.locator("header img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await phone.close();

  // Программу открыли снова: логотип и название есть до загрузки интерфейса и ответа сервера.
  let release = () => {};
  const held = new Promise<void>((ok) => (release = ok));
  await page.route("**/assets/*.js", async (r) => {
    await held;
    await r.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const boot = page.getByRole("status", { name: "Загрузка программы" });
  await expect.poll(() => drawn(boot)).toBe(true);
  const store = await page.evaluate(() => localStorage.getItem("retail.store_name"));
  await expect(boot.locator(".boot__name")).toHaveText(store ?? "");
  await expect(page).toHaveTitle(store ?? "");
  release();
  await expect(page.locator("#boot")).toHaveCount(0);
  await expect(page.locator(".uk-brand-mark img")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: store ?? "", exact: true })).toBeVisible();
  await expect(page.getByText("Введите PIN-код или отсканируйте бейдж", { exact: true })).toBeVisible();
  await page.unroute("**/assets/*.js");

  // Кадр поправляется без повторной загрузки файла: он открывается таким, каким сохранён.
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await go(page, "#/settings/company");
  await head.getByRole("button", { name: "Изменить кадр" }).click();
  await expect.poll(() => pixel(0.5, 0.5)).toBe("blue");
  await dialog.getByRole("button", { name: "Отмена" }).click();
  await head.getByRole("button", { name: "Убрать" }).click();
  await expect(page.locator(".uk-store__mark img")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("retail.store_logo"))).toBeNull();
});

test("название магазина — в заголовке окна сразу после сохранения, вверху справа — имя вошедшего и роль", async ({ page }) => {
  await enter(page);
  const api = await apiAs(page, seed.users["Дарья"].badge);
  const before = await api<{ name: string; tax_id: string; address: string | null; timezone: string }>("GET", "/core/company");
  await go(page, "#/settings/company");
  try {
    await typeSetting(page, "Название магазина", "Магазин профиля");
    await expect(page).toHaveTitle("Магазин профиля");
    // Название уже есть в заголовке окна: в полосе и в меню под ней оно не повторяется.
    const top = page.getByRole("banner", { name: "Верхняя полоса" });
    await expect(top.locator(".uk-store__name")).toHaveText("Дарья С.");
    await top.getByRole("button", { name: "Дарья С." }).click();
    await expect(top.locator(".uk-store__line")).toHaveText("Владелец");
    await expect(top).not.toContainText("Магазин профиля");
  } finally {
    await api("POST", "/core/company", { name: before.name, tax_id: before.tax_id, address: before.address, timezone: before.timezone, new_product_gender: null });
  }
});

test("заставка запуска не мешает работать: нажатие проходит к программе и убирает её", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").click();
  await expect(page.getByLabel("E-mail владельца")).toBeFocused();
  await expect(page.locator("#boot")).toHaveCount(0);
});

test("анимация и шрифт запуска: образец меняется сразу, следующий запуск — уже с ними", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/look");
  const card = page.getByRole("region", { name: "Запуск программы" });
  // Списками, а не россыпью кнопок (замечание 1420).
  const animation = card.getByRole("button", { name: "Анимация" });
  const font = card.getByRole("button", { name: "Шрифт названия" });
  const options = card.getByRole("option");
  await font.click();
  await expect(options).toHaveCount(9);
  await page.keyboard.press("Escape");
  await animation.click();
  await expect(options).toHaveCount(11);
  await page.keyboard.press("Escape");
  const choose = async (list: typeof font, title: string) => {
    if ((await list.innerText()) === title) return;
    await list.click();
    await saving(page, () => card.getByRole("option", { name: title, exact: true }).click());
  };
  // У каждой анимации и каждого шрифта из списка есть свой вид: сервер, программа и заставка знают одни и те же коды.
  const sample = card.getByRole("img", { name: "Образец запуска" }).locator(".boot");
  for (const [title, code] of [["Росчерк", "stroke"], ["Фейерверк", "firework"], ["Кружево", "lace"], ["Шёлковая лента", "ribbon"], ["Полёт сквозь буквы", "flight"], ["Цветок", "flower"], ["Неоновая вывеска", "neon"], ["Цветные шторы", "curtain"], ["Коробка", "box"], ["Пульсация", "pulse"], ["Медаль", "medal"]]) {
    await choose(animation, title);
    await expect(sample).toHaveClass(new RegExp(`boot--${code}( |$)`));
    // Анимация доходит до конца, и на холсте остаются логотип и название: рисунок есть и по центру, и под ним.
    await expect(sample).toHaveAttribute("data-played", "true", { timeout: 15_000 });
    expect(await drawn(sample)).toBe(true);
  }
  for (const [title, code] of [["Montserrat", "montserrat"], ["Oswald", "oswald"], ["Comfortaa", "comfortaa"], ["Cormorant", "cormorant"], ["Yeseva One", "yeseva"], ["Caveat", "caveat"], ["Pacifico", "pacifico"], ["Lobster", "lobster"]]) {
    await choose(font, title);
    await expect(sample).toHaveClass(new RegExp(`boot--font-${code}( |$)`));
  }
  // Казахские буквы — тем же шрифтом: нужный файл есть в программе и загружается.
  const kazakh = await page.evaluate(async () => {
    const names = ["Montserrat", "Oswald", "Comfortaa", "Cormorant Garamond", "Yeseva One", "Lobster", "Caveat", "Pacifico"];
    const loaded = await Promise.all(names.map((n) => document.fonts.load(`${n === "Yeseva One" || n === "Lobster" || n === "Pacifico" ? 400 : 700} 20px "${n}"`, "Әғқңөұүһі")));
    return loaded.map((f) => f.length > 0 && f.every((x) => x.status === "loaded"));
  });
  expect(kazakh).toEqual(Array(8).fill(true));

  await card.getByRole("button", { name: "Показать во всё окно" }).click();
  const full = page.getByRole("dialog", { name: "Образец запуска" });
  await expect(full.locator(".boot--medal")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(full).toHaveCount(0);

  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator("#boot")).toHaveClass(/boot--medal boot--font-lobster/);
  const api = await apiAs(page, seed.users["Дарья"].badge);
  await api("POST", "/core/company/look", { animation: "stroke", font: "inter" });
});

test("значок программы — логотип магазина: ставится один раз, после «Убрать» возвращается общий (ADR-0089, п. 8)", async ({ page }) => {
  // Команды программы изображает подмена Tauri: записывает файл значка.
  await page.addInitScript(() => {
    const w = window as unknown as { __TAURI_INTERNALS__: unknown };
    const token = "e2e.device_token";
    const icons = () => JSON.parse(localStorage.getItem("e2e.icons") ?? "[]") as number[][];
    const commands: Record<string, (a: Record<string, string | null> & Uint8Array) => unknown> = {
      device_token_get: () => localStorage.getItem(token),
      device_token_set: (a) => (a.token ? localStorage.setItem(token, a.token) : localStorage.removeItem(token)),
      printers: () => [],
      log_read: () => "",
      app_icon: (file) => localStorage.setItem("e2e.icons", JSON.stringify([...icons(), [file.length, ...file.slice(0, 6)]])),
    };
    w.__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args = {}) => Promise.resolve().then(() => commands[cmd]?.(args as never) ?? null),
    };
  });
  const icons = () => page.evaluate(() => JSON.parse(localStorage.getItem("e2e.icons") ?? "[]") as number[][]);
  await enter(page);
  await go(page, "#/settings/company");
  const head = page.getByRole("region", { name: "Логотип" });
  await head.locator('input[type="file"]').setInputFiles(await picture(page));
  await page.getByRole("dialog", { name: "Логотип" }).getByRole("button", { name: "Сохранить" }).click();
  await expect.poll(async () => (await icons()).length).toBe(1);
  // Не Mac — файл ICO, в нём девять размеров.
  expect((await icons())[0].slice(1)).toEqual([0, 0, 1, 0, 9, 0]);

  // Вошли снова — значок уже стоит, программа его не трогает.
  await page.reload();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await go(page, "#/settings/company");
  await expect(head.locator(".uk-mark img")).toBeVisible();
  expect(await icons()).toHaveLength(1);

  await head.getByRole("button", { name: "Убрать" }).click();
  await expect.poll(async () => (await icons()).map((i) => i[0] > 0)).toEqual([true, false]);
});
