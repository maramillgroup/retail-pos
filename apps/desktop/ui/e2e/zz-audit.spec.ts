import { expect, test, type Page } from "@playwright/test";
import { check, note, paging, popups, report, screen, shot, sidebar, watchErrors } from "./audit";
import { typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Аудит «как продавец» (перед приёмкой В1): каждый экран склада под тремя ролями — нажать каждое меню, ⚙, строку,
 * сортировку, Esc, назад/вперёд; на 1440 и в узком окне 640; на магазине с данными (после остальных сквозных
 * тестов) и на пустом магазине. Найденное — e2e/screenshots/audit/issues.jsonl. Только при AUDIT=1.
 */
test.skip(!process.env.AUDIT, "аудит — только в прогоне «Аудит»");
test.setTimeout(25 * 60_000);

const TABS: [string, string][] = [
  ["products", "Товары"],
  ["receipts", "Приход"],
  ["writeoffs", "Списание"],
  ["revaluations", "Переоценка"],
  ["places", "Места хранения"],
  ["suppliers", "Поставщики"],
  ["labels", "Печать этикеток"],
];
const PINS: Record<string, [string, string]> = {
  Дарья: ["Дарья С. — Владелец", "4821"],
  Марина: ["Марина — Управляющий", "7395"],
  Татьяна: ["Татьяна — Продавец", "5937"],
};

async function register(page: Page, email: string, password: string) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(email);
  await page.getByLabel("Пароль").fill(password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
}

async function signIn(page: Page, who: string, pin: string, temporary?: string) {
  if (await page.getByRole("navigation", { name: "Главное меню" }).isVisible().catch(() => false)) {
    // Кнопка магазина в полосе: в узком окне видна только буква — ищем по классу.
    await page.locator(".uk-store__btn").first().click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  }
  await page.getByLabel("Сотрудник").selectOption({ label: who });
  await typePin(page, temporary ?? pin);
  await page.getByRole("button", { name: "Войти" }).click();
  if (temporary) {
    await expect(page.getByRole("heading", { name: "Задайте свой PIN-код" })).toBeVisible();
    await page.getByLabel("Новый PIN-код", { exact: true }).fill(pin);
    await page.getByLabel("Новый PIN-код ещё раз").fill(pin);
    await page.getByRole("button", { name: /Сохранить|Готово|Продолжить/ }).first().click();
  }
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function go(page: Page, hash: string) {
  await page.evaluate((h) => {
    window.location.hash = h;
  }, hash);
  await page.waitForTimeout(700);
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
}

/** Все экраны склада и по одному документу каждого вида из списков. */
let current = "";
async function walk(page: Page, label: string) {
  current = label;
  await sidebar(page, `${label} · главное меню`).catch((e) => report(page, { where: `${label} · главное меню`, kind: "аудит прерван", what: String(e).slice(0, 200) }));
  // Узкое окно: кнопка меню слева в полосе.
  const toggle = page.getByRole("button", { name: "Меню: полное, иконки или скрытое" });
  // Три режима по кругу (полное → значки → скрытое → полное): снимок каждого, в конце — как было.
  if (await toggle.isVisible().catch(() => false)) {
    for (const mode of ["1", "2", "3"]) {
      await toggle.click();
      await page.mouse.move(700, 450);
      await check(page, `${label} · меню слева, режим ${mode}`);
    }
  }
  // Меню магазина в верхней полосе.
  const store = page.locator(".uk-store__btn").first();
  await store.click();
  await check(page, `${label} · меню магазина`);
  await page.keyboard.press("Escape");
  if (await page.getByRole("menu").count()) report(page, { where: `${label} · меню магазина`, kind: "Esc", what: "меню магазина не закрылось по Esc" });
  await page.keyboard.press("Escape");

  for (const [tab, title] of TABS) {
    const where = `${label} · ${title}`;
    try {
    await go(page, `#/stock/${tab}`);
    current = where;
    await screen(page, where);
    await paging(page, where);
    // Фильтры — панель над списком.
    const filters = page.getByRole("button", { name: "Фильтры" });
    if (await filters.isVisible().catch(() => false)) {
      await filters.click();
      await check(page, `${where} · фильтры открыты`);
      await filters.click();
    }
    // Документ из списка: первая ссылка строки.
    const link = page.locator("table.uk-table tbody a.uk-rowlink").first();
    if (await link.count()) {
      const href = await link.getAttribute("href");
      if (href) {
        await go(page, href.replace(/^.*#/, "#"));
        await screen(page, `${where} › документ`, { rows: true });
        // Строка документа — окно «Изменить товар» / позиция: Esc.
        const rowBtn = page.locator("table.uk-table tbody button.uk-rowlink").first();
        if (await rowBtn.count()) {
          await rowBtn.click();
          await page.waitForTimeout(400);
          await check(page, `${where} › документ › позиция`);
          await popups(page, `${where} › документ › позиция`);
          await page.keyboard.press("Escape");
          await page.waitForTimeout(300);
          if ((await page.locator('[role="dialog"]').count()) > 0)
            report(page, { where: `${where} › документ › позиция`, kind: "Esc", what: "панель позиции не закрылась по Esc", shot: await shot(page, `${where}-позиция-esc`) });
          await page.keyboard.press("Escape");
        }
      }
    }
    note(page, where, "экран пройден");
    } catch (e) {
      report(page, { where, kind: "аудит прерван", what: String(e).split("\n")[0].slice(0, 200), shot: await shot(page, `${where}-сбой`).catch(() => "") });
      await page.keyboard.press("Escape").catch(() => undefined);
      await page.keyboard.press("Escape").catch(() => undefined);
    }
  }
}

test.describe.serial("аудит экранов склада «как продавец»", () => {
  let page: Page;
  const seed = readSeed();

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    // Нажатие, которое не проходит за 6 с, — находка аудита, а не повод ждать до конца теста.
    page.setDefaultTimeout(6000);
    watchErrors(page, () => current);
    await register(page, seed.email, seed.password);
    await signIn(page, ...PINS["Дарья"]);
  });

  for (const who of ["Дарья", "Марина", "Татьяна"] as const) {
    test(`с данными, 1440: ${who}`, async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await signIn(page, ...PINS[who]);
      await walk(page, `${who} · 1440`);
    });
  }

  test("с данными, узкое окно 640: Дарья", async () => {
    await signIn(page, ...PINS["Дарья"]);
    await page.setViewportSize({ width: 640, height: 900 });
    await walk(page, "Дарья · 640");
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("приход из Excel, печать этикеток без документа, экран входа: владелец, 1440 и 640", async () => {
    for (const w of [1440, 640]) {
      await page.setViewportSize({ width: w, height: 900 });
      await signIn(page, ...PINS["Дарья"]);
      // «+» → «Из Excel»: шаги, вкладки, ⚙, «Сопоставление столбцов».
      await go(page, "#/stock/receipts");
      current = `Дарья · ${w} · Из Excel`;
      await page.getByRole("button", { name: "Новый приход", exact: true }).click();
      await page.getByRole("menuitem", { name: "Из Excel" }).click();
      await page.waitForTimeout(800);
      await screen(page, `Дарья · ${w} · Из Excel (пусто)`, { rows: false, sort: false });
      const csv = ["Артикул;Название;Категория;Размеры;Розница", "AU-1;Аудит туфли;Обувь;37, 38;20000", "AU-2;;Обувь;99;"].join("\n");
      await page.getByLabel("Файл прихода").setInputFiles({ name: "аудит.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
      await page.waitForTimeout(800);
      // Магазин помнит «Розница → Цена продажи» (ADR-0028 п. 11) — окно открывается кнопкой «Сопоставление столбцов».
      const map = page.getByRole("dialog", { name: "Сопоставьте столбцы" });
      if (!(await map.isVisible().catch(() => false))) await page.getByRole("button", { name: "Сопоставление столбцов" }).click();
      await check(page, `Дарья · ${w} · Из Excel · окно сопоставления`);
      await map.getByLabel("Поле для столбца «Розница»").selectOption({ label: "Цена продажи *" });
      await map.getByRole("button", { name: "Проверить строки" }).click();
      await page.waitForTimeout(800);
      await screen(page, `Дарья · ${w} · Из Excel (проверка)`, { rows: false });
      // Черновик удаляем, чтобы не копились.
      await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: /^(Новый приход|Приход № )/ }).click();
      // У нового прихода открыта панель шапки (ADR-0015) — Esc закрывает её.
      await page.waitForTimeout(600);
      if (await page.locator('[aria-modal="true"]').count()) await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Удалить черновик" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Удалить" }).click();
      // Печать этикеток без документа (LabelsFree).
      await go(page, "#/stock/labels");
      await screen(page, `Дарья · ${w} · Печать этикеток без документа`, { rows: false });
      // Экран входа: меню магазина → «Сменить пользователя».
      await page.locator(".uk-store__btn").first().click();
      await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
      await page.waitForTimeout(400);
      current = `экран входа · ${w}`;
      await check(page, `экран входа · ${w}`);
      await signIn(page, ...PINS["Дарья"]);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("пустой магазин, 1440 и 640: владелец", async ({ browser }) => {
    const file = process.env.SEED_FILE_EMPTY;
    test.skip(!file, "нет второго магазина");
    // Файл второго магазина читается напрямую: SEED_FILE не меняется (по нему входят следующие тесты).
    const empty = readSeed(file);
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    p.setDefaultTimeout(6000);
    watchErrors(p, () => current);
    await register(p, empty.email, empty.password);
    // Временный PIN меняется при первом входе (Chromium); в WebKit — уже свой.
    const first = p.context().browser()?.browserType().name() === "chromium";
    await signIn(p, "Дарья С. — Владелец", "4739", first ? empty.users["Дарья"].pin : undefined);
    await walk(p, "пустой · 1440");
    await p.setViewportSize({ width: 640, height: 900 });
    await walk(p, "пустой · 640");
    await p.close();
  });
});
