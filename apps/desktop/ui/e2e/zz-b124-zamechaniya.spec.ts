import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, dutyIcon, dutyList, menuCloseShift, openTill, pick, receiveShoe, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания проверки b1.23 на Mac и Windows: 1312–1315, 1351–1357, 1363. */
const seed = readSeed();
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

test("1355: Esc закрывает «На смене», а полный экран Mac остаётся", async ({ page }) => {
  await enter(page);
  await page.evaluate(() => {
    // После всех обработчиков программы: так нажатие видит система.
    window.addEventListener("keydown", (e) => window.setTimeout(() => (document.body.dataset.esc = String(e.defaultPrevented))));
  });
  await dutyIcon(page).click();
  await expect(dutyList(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dutyList(page)).toHaveCount(0);
  await expect(page.locator("body")).toHaveAttribute("data-esc", "true");
});

test("1314, 1356: комментарий приёмки — «Сохранено» и без товаров, виден в проведённой", async ({ page }) => {
  await enter(page);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const day = new Date().toLocaleDateString("sv-SE");
  const { id } = await call<{ id: string }>("POST", "/stock/receipts", { doc_date: day, supplier_id: null, lines: [] });
  await go(page, `#/stock/receipts/${id}`);
  await expect(page.locator(".uk-dh__saved")).toHaveCount(0);
  await page.getByLabel("Комментарий").fill("Вторая коробка — в среду");
  await page.getByLabel("Комментарий").blur();
  await expect(page.locator(".uk-dh__saved")).toHaveText(/^Сохранено/);
  // Проведённая: комментарий — под названием документа.
  const done = await receiveShoe(call, "Лоферы с комментарием", "37", `NOTE-${Date.now() % 100000}`, null, "Вторая коробка — в среду");
  await go(page, `#/stock/receipts/${done}`);
  await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Проведена");
  await expect(page.locator(".uk-dh__note")).toContainText("Вторая коробка — в среду");
});

test("1351: «Действия в кассе» — с полями раздела, название над значением", async ({ page }) => {
  await enter(page);
  await go(page, "#/staff");
  await page.getByRole("table").getByRole("link", { name: /Татьяна/ }).first().click();
  const entry = page.locator(".uk-ds__rows .uk-set-entry").first();
  await expect(entry).toBeVisible();
  const at = await entry.evaluate((el) => {
    const box = (e: Element) => e.getBoundingClientRect();
    const name = el.querySelector("b") as Element;
    const value = el.querySelector("small") as Element;
    return { pad: box(name).left - box(el.closest(".uk-ds") as Element).left, below: box(value).top - box(name).bottom, h: box(el).height };
  });
  expect(at.pad).toBeGreaterThanOrEqual(16);
  expect(at.below).toBeGreaterThanOrEqual(0);
  expect(at.h).toBeGreaterThanOrEqual(44);
});

test("1312, 1313, 1357: «Сохранено» светлое, вверху и не закрывает строки; последняя строка — выше уведомления", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/company");
  const main = page.locator(".uk-frame__main");
  await expect(main.locator(".uk-set-group").first()).toBeVisible();
  // Прокручено до конца: под последней карточкой остаётся место для уведомления.
  const free = await main.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    const last = Math.max(...[...el.querySelectorAll(".uk-set-group")].map((c) => c.getBoundingClientRect().bottom));
    return el.getBoundingClientRect().bottom - last;
  });
  expect(free).toBeGreaterThanOrEqual(72);

  await go(page, "#/settings/print");
  const sw = main.getByRole("checkbox", { name: "Копия чека для магазина при возврате" });
  await expect(sw).toBeVisible();
  await sw.click();
  // Другое сообщение (связь пропала и вернулась) встаёт внизу и сюда не относится.
  const toast = page.locator(".uk-toast", { hasText: "Сохранено" });
  await expect(toast).toBeVisible();
  const over = await toast.evaluate((el) => el.getBoundingClientRect().bottom - (document.querySelector(".uk-frame__main .uk-set-group") as Element).getBoundingClientRect().top);
  expect(over).toBeLessThanOrEqual(0);
  const [bg, soft] = await toast.evaluate((el) => {
    const probe = document.createElement("i");
    probe.style.background = "var(--accent-soft)";
    document.body.append(probe);
    const out = [getComputedStyle(el).backgroundColor, getComputedStyle(probe).backgroundColor];
    probe.remove();
    return out;
  });
  expect(bg).toBe(soft);
  await sw.click();
});

test("1315, 1353, 1354: окна кассы — курсор в сумме, поля Z-отчёта вровень с верхними, подпись не касается поля", async ({ page }) => {
  await enter(page);
  await go(page, "#/pos");
  await openTill(page);
  try {
    await page.keyboard.press("F8");
    const dlg = page.getByRole("dialog", { name: "Внесение / изъятие" });
    await dlg.getByRole("radio", { name: "Исправить остаток" }).click();
    await page.keyboard.type("5");
    const sum = dlg.locator("input:focus");
    await expect(sum).toHaveValue("5");
    const gap = await sum.evaluate((el) => {
      const label = document.querySelector(`label[for="${el.id}"]`) as Element;
      return el.getBoundingClientRect().top - label.getBoundingClientRect().bottom;
    });
    expect(gap).toBeGreaterThanOrEqual(6);
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);

    // 1363: чеков больше, чем помещается, — прокручиваются они, а не окно.
    await page.setViewportSize({ width: 1366, height: 640 });
    await page.route("**/api/v1/pos/checks/search*", (route) =>
      route.fulfill({
        json: Array.from({ length: 12 }, (_, i) => ({ id: `00000000-0000-7000-8000-0000000000${10 + i}`, kind: "sale", number: i + 1, at: "2026-12-29T09:00:00Z", total: 2_100_000, items: 1, cashier: "Дарья С.", seller: null, pay: "cash" })),
      }),
    );
    await page.keyboard.press("F3");
    const find = page.getByRole("dialog", { name: /^Возврат/ });
    const checks = find.getByRole("listbox");
    await expect(checks).toBeVisible();
    await checks.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    expect(await checks.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(find.getByRole("button", { name: "Закрыть" })).toBeInViewport({ ratio: 1 });
    expect(await find.evaluate((el) => (el.parentElement as Element).scrollHeight - (el.parentElement as Element).clientHeight)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await page.unroute("**/api/v1/pos/checks/search*");
    await page.setViewportSize({ width: 1440, height: 900 });

    await menuCloseShift(page);
    const close = page.getByRole("dialog", { name: "Закрытие смены" });
    await close.getByRole("button", { name: /Z-отчёт/ }).click();
    const box = async (name: string) => (await close.getByLabel(name, { exact: true }).boundingBox()) as { x: number; width: number };
    const [counted, next, z, no] = [await box("Посчитано в кассе"), await box("Оставить на завтра"), await box("Сумма"), await box("Номер")];
    for (const [a, b] of [[counted, z], [next, no]]) {
      expect(Math.abs(a.x - b.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(a.width - b.width)).toBeLessThanOrEqual(1);
    }
    await page.keyboard.press("Escape");
    await expect(close).toHaveCount(0);
  } finally {
    await closeShift(page);
  }
});
