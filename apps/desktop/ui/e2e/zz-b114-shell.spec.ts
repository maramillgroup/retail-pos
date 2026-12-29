import { expect, test, type Locator, type Page } from "@playwright/test";
import { openSetting, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания к b1.13 (пакет b1.14): верхняя полоса, меню, уведомления и настройки. 377 и 419 — в zz-layers (и WebKit). */
const seed = readSeed();

async function signIn(page: Page) {
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeAttached();
}

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await signIn(page);
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("элемент не виден");
  return { ...b, right: b.x + b.width, bottom: b.y + b.height };
}

const crumbs = (page: Page) => page.getByRole("navigation", { name: "Где вы" });

interface Note {
  id: string;
  level: string;
  title: string;
  object_kind?: string;
  object_id?: string | null;
}

/**
 * Уведомления сервера заменены на заданные: «Прочитано» запоминается, `add` добавляет новое — плашка появится после
 * перехода на другой экран (счётчик обновляется сразу).
 */
async function notes(page: Page, start: Note[]) {
  const list = [...start];
  const read = new Set<string>();
  const at = new Date();
  at.setDate(at.getDate() - 3);
  at.setHours(16, 0, 0, 0);
  await page.route(/\/notify\/notifications\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    const response = await route.fetch();
    const items = list
      .map((n) => ({
        event: "demo", section: "stock", sub: "Пояснение к уведомлению, достаточно длинное, чтобы занять больше одной строки на узком окне", at: at.toISOString(),
        object_kind: "", object_id: null, desktop: false, in_app: true, till: false, store: "", ...n, read: read.has(n.id),
      }))
      .filter((n) => (q.get("unread") !== "true" && q.get("news") !== "true") || !n.read);
    await route.fulfill({ response, json: { items, unread: list.length - read.size, unread_till: 0, many_stores: false } });
  });
  await page.route(/\/notify\/notifications\/[^/]+\/read$/, async (route) => {
    read.add(/notifications\/([^/]+)\/read$/.exec(route.request().url())?.[1] ?? "");
    // Настоящего уведомления с таким номером на сервере нет — отвечаем за него сами.
    await route.fulfill({ response: await route.fetch(), status: 200, json: {} });
  });
  const two = (n: number) => String(n).padStart(2, "0");
  return { add: (n: Note) => list.unshift(n), time: `${two(at.getDate())}.${two(at.getMonth() + 1)}, 16:00` };
}

test("380, 400, 446: плашка ничего не сдвигает и не закрывает меню, меню сотрудника — поверх неё; время — самого события", async ({ page }) => {
  // Подмена — до входа, и дождаться счётчика: первая загрузка строки не показывает. Останься от входа настоящий полный
  // список, уведомление трёхдневной давности старше его последнего и новым не считается (замечание 560).
  const server = await notes(page, [{ id: "n0", level: "info", title: "Было до входа" }]);
  await enter(page);
  await expect(page.getByRole("button", { name: "Уведомления: непрочитанных 1", exact: true })).toBeVisible();
  await go(page, "#/stock");
  const pos = page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Касса", exact: true });
  const main = page.locator(".uk-frame__main");
  const was = await box(pos);
  const mainWas = await box(main);
  server.add({ id: "n1", level: "warning", title: "Возврат дороже порога" });
  await go(page, "#/sales");
  const banner = page.locator(".uk-nt-banner");
  await expect(banner).toBeVisible();
  await banner.hover();
  await expect(banner).toContainText(server.time);
  await expect(banner).not.toContainText("только что");
  const b = await box(banner);
  const now = await box(pos);
  expect(now.y).toBe(was.y);
  expect((await box(main)).y).toBe(mainWas.y);
  // Меню слева открыто целиком, верхняя полоса — тоже.
  const nav = await page.getByRole("navigation", { name: "Главное меню" }).boundingBox();
  const at = await banner.boundingBox();
  expect(at?.x ?? 0).toBeGreaterThanOrEqual((nav?.x ?? 0) + (nav?.width ?? 0));
  expect(b.y).toBeGreaterThanOrEqual((await box(page.locator(".uk-topbar"))).bottom);
  // 509: на экране ноутбука строка не лежит на вкладках и кнопках — ни на списке, ни в «Настройках» с «Сохранить» внизу.
  await page.setViewportSize({ width: 1366, height: 768 });
  for (const hash of ["#/settings/customers", "#/sales/orders"]) {
    await go(page, hash);
    await expect(page.locator(".uk-stabs a").first()).toBeVisible();
    await banner.hover();
    await expect
      .poll(() =>
        banner.evaluate((el) => {
          const b = el.getBoundingClientRect();
          return [...document.querySelectorAll(".uk-frame :is(button, a[href]):not(td *, li *)")].filter((x) => {
            const r = x.getBoundingClientRect();
            return !el.contains(x) && r.width > 0 && r.right > b.left && r.left < b.right && r.bottom > b.top && r.top < b.bottom;
          }).length;
        }),
      )
      .toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".uk-store__btn").click();
  const who = page.locator(".uk-store__user");
  expect(await who.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2));
  })).toBe(true);
});

test("398, 401: без объекта — без «›», после нажатия строка остаётся прочитанной; уровни — одной меткой", async ({ page }) => {
  await enter(page);
  const server = await notes(page, [
    { id: "n1", level: "error", title: "Демо: ошибка" },
    { id: "n2", level: "warning", title: "Смена с расхождением", object_kind: "shift", object_id: "01900000-0000-7000-8000-000000000000" },
  ]);
  await go(page, "#/stock");
  await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).click();
  const center = page.getByRole("dialog", { name: "Центр уведомлений" });
  const demo = center.getByRole("button", { name: /Демо: ошибка/ });
  await expect(demo).not.toContainText("›");
  await expect(center.getByRole("button", { name: /Смена с расхождением/ })).toContainText("›");
  const colors = async (scope: Locator) =>
    Promise.all(["Ошибка", "Предупреждение"].map((t) => scope.locator(".uk-pill", { hasText: t }).first().evaluate((el) => `${getComputedStyle(el).color} ${getComputedStyle(el).backgroundColor}`)));
  const inCenter = await colors(center);
  expect(inCenter[0]).not.toBe(inCenter[1]);
  await demo.click();
  await expect(demo).not.toHaveAttribute("data-unread", "true");
  await expect(center.getByRole("tab", { name: /^Непрочитанные/ })).toContainText("1");
  await expect(demo).toBeVisible();
  await page.keyboard.press("Escape");

  // Журнал: те же метки; строка без объекта — без «›».
  await go(page, "#/notifications");
  const table = page.getByRole("table", { name: "Все уведомления" });
  await expect(table.locator("tbody tr")).toHaveCount(2);
  expect(await colors(table)).toEqual(inCenter);
  await expect(table.locator("tbody tr", { hasText: "Демо: ошибка" }).locator(".uk-table__chev")).toHaveText("");
  await expect(table.locator("tbody tr", { hasText: "Смена с расхождением" }).locator(".uk-table__chev")).toHaveText("›");

  // Главная: строка тоже остаётся; плашка без объекта открывает центр уведомлений.
  server.add({ id: "n3", level: "info", title: "Демо: информация" });
  await go(page, "#/home");
  const banner = page.locator(".uk-nt-banner");
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: /Демо: информация/ }).click();
  await expect(center.getByRole("button", { name: /Демо: информация/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(center).toHaveCount(0);
  server.add({ id: "n4", level: "info", title: "Демо: ещё одно" });
  await go(page, "#/stock");
  await go(page, "#/home");
  const home = page.getByRole("region", { name: "Уведомления" }).getByRole("button", { name: /Демо: ещё одно/ });
  await home.click();
  await expect(home).not.toHaveAttribute("data-unread", "true");
  await expect(home).toBeVisible();
});

test("402: журнал на 640 px — заголовок не накладывается на описание, строки невысокие, «›» виден", async ({ page }) => {
  await enter(page);
  await notes(page, [
    { id: "n1", level: "warning", title: "Остаток в минусе: Ботильоны замша на устойчивом каблуке, чёрные, размер 38", object_kind: "product", object_id: "01900000-0000-7000-8000-000000000000" },
  ]);
  await page.setViewportSize({ width: 640, height: 800 });
  await go(page, "#/notifications");
  const row = page.getByRole("table", { name: "Все уведомления" }).locator("tbody tr").first();
  for (const scale of ["90", "100", "115"]) {
    await page.evaluate((s) => {
      document.documentElement.dataset.scale = s;
    }, scale);
    await expect(row).toBeVisible();
    const title = await box(row.locator(".uk-nt-text__title"));
    const sub = await box(row.locator(".uk-nt-text__sub"));
    expect(sub.y, scale).toBeGreaterThanOrEqual(title.bottom);
    const r = await box(row);
    expect(r.height, scale).toBeLessThanOrEqual(92);
    const chev = await box(row.locator(".uk-table__chev"));
    const wrap = await box(page.locator(".uk-table-wrap").first());
    expect(chev.right, scale).toBeLessThanOrEqual(wrap.right + 1);
  }
});

test("383: связь, сотрудник и колокольчик — рядом справа на 640–1440 px", async ({ page }) => {
  await enter(page);
  await go(page, "#/stock/receipts");
  for (const width of [640, 700, 760, 800, 960, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const link = await box(page.locator(".uk-link"));
    const store = await box(page.locator(".uk-store"));
    const bell = await box(page.locator(".uk-bell"));
    const duty = await box(page.locator(".uk-duty__ic"));
    expect(duty.x - link.right, `${width}: связь и «На смене»`).toBeLessThanOrEqual(16);
    expect(store.x - duty.right, `${width}: «На смене» и сотрудник`).toBeLessThanOrEqual(16);
    expect(bell.x - store.right, `${width}: сотрудник и колокольчик`).toBeLessThanOrEqual(16);
    expect(width - bell.right, `${width}: у правого края`).toBeLessThanOrEqual(16);
  }
});

test("384: 640 px — меню само не выезжает при сужении окна и после кассы, по движению мыши — выезжает", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 900, height: 800 });
  const menu = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  const nav = page.locator(".uk-sb__nav");
  // Самое правое положение меню за секунду: и промежуточные кадры — за краем окна.
  const watch = () =>
    nav.evaluate(
      (el) =>
        new Promise<number>((done) => {
          let max = -Infinity;
          const end = performance.now() + 1000;
          const tick = () => {
            max = Math.max(max, el.getBoundingClientRect().right);
            if (performance.now() < end) requestAnimationFrame(tick);
            else done(max);
          };
          tick();
        }),
    );
  // Мышь на пункте меню, затем на значке меню.
  await nav.getByRole("link", { name: "Склад" }).hover();
  await page.setViewportSize({ width: 640, height: 800 });
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "hidden");
  expect(await watch()).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 900, height: 800 });
  await menu.hover();
  await page.setViewportSize({ width: 640, height: 800 });
  await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "hidden");
  expect(await watch()).toBeLessThanOrEqual(1);
  // Из кассы: «←» стоит над значком меню, мышь на месте.
  await go(page, "#/pos");
  await expect(page.getByRole("dialog", { name: "Открытие смены" }).or(page.getByRole("heading", { name: "Касса", exact: true })).first()).toBeVisible();
  await go(page, "#/home");
  await expect(crumbs(page)).toHaveText("Главная");
  expect(await watch()).toBeLessThanOrEqual(1);
  await page.mouse.move(400, 500, { steps: 5 });
  await menu.hover();
  await expect.poll(async () => (await nav.boundingBox())?.x ?? -1).toBe(0);
});

test("385: 640 и 760 px — без пустой полосы между итогами и таблицей", async ({ page }) => {
  await enter(page);
  await go(page, "#/stock/receipts");
  for (const width of [640, 760]) {
    await page.setViewportSize({ width, height: 800 });
    const text = await box(page.locator(".uk-found [role=status]"));
    const table = await box(page.locator(".uk-table-wrap").first());
    expect(table.y - text.bottom, String(width)).toBeLessThanOrEqual(36);
  }
});

test("413, 414, 415: путь «Настройки › вкладка»; текст внизу чека и плитки тем — на всю ширину", async ({ page }) => {
  await enter(page);
  for (const [hash, tab] of [["company", "Профиль компании"], ["general", "Общие"], ["customers", "Продажи и покупатели"], ["roles", "Роли и права"], ["security", "Конфиденциальность и безопасность"], ["notify", "Уведомления"], ["print", "Печать"], ["sync", "Связь и копии"], ["look", "Внешний вид"]]) {
    await go(page, `#/settings/${hash}`);
    await expect(crumbs(page)).toHaveText(`Настройки›${tab}`);
  }
  const tiles = page.getByRole("radiogroup", { name: "Тема" });
  const card = page.locator(".uk-set-card", { has: tiles });
  expect((await box(tiles)).width).toBeGreaterThan((await box(card)).width - 60);
  await crumbs(page).getByRole("link", { name: "Настройки" }).click();
  await expect(crumbs(page)).toHaveText("Настройки›Профиль компании");
  await go(page, "#/settings/print");
  expect((await box((await openSetting(page, "Текст внизу чека")).getByRole("textbox"))).width).toBeGreaterThan(400);
});

test("416, ADR-0084: «Настройки › Уведомления» от 640 px — всё на экране, названия не в столбик", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/notify");
  const event = page.getByRole("button", { name: /^Крупный возврат/ });
  await event.click();
  const places = page.getByRole("group", { name: "Когда" });
  await expect(places).toBeVisible();
  for (const width of [640, 760, 960, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const scale of ["90", "100", "115"]) {
      await page.evaluate((s) => {
        document.documentElement.dataset.scale = s;
      }, scale);
      const at = `${width} px, ${scale} %`;
      expect((await box(event)).width, at).toBeGreaterThan(200);
      for (const c of await page.locator(".uk-nset-cols").getByRole("checkbox").all()) expect((await box(c)).right, at).toBeLessThanOrEqual(width);
      for (const b of await places.getByRole("radio").all()) expect((await box(b)).right, at).toBeLessThanOrEqual(width);
    }
  }
});

test("440: после смены пользователя «Назад» активна и ведёт на прежний экран", async ({ page }) => {
  await enter(page);
  const back = page.getByRole("button", { name: "Назад", exact: true });
  await go(page, "#/stock/receipts");
  await expect(crumbs(page)).toHaveText("Склад›Приёмка");
  await go(page, "#/sales");
  await expect(crumbs(page)).toHaveText(/^Продажи/);
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить сотрудника" }).click();
  await expect(page.getByRole("region", { name: "Вход", exact: true })).toBeVisible();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await signIn(page);
  await expect(crumbs(page)).toHaveText("Главная");
  await expect(back).toBeEnabled();
  await back.click();
  await expect(crumbs(page)).toHaveText(/^Продажи/);
  await back.click();
  await expect(crumbs(page)).toHaveText("Склад›Приёмка");
});
