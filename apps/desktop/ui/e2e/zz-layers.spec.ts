import { expect, test, type Page } from "@playwright/test";
import { typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Слои и нажатия (замечания заказчика к сборке desktop-v0.1.0-b1.1), в Chromium (WebView2, Windows) и WebKit
 * (WKWebView, macOS): меню ⚙ поверх шапки таблицы — каждый пункт сверху; строка таблицы открывается щелчком по любой
 * ячейке, а не только по названию. Идёт после остальных сквозных тестов: в базе уже есть товары и документы.
 */
const seed = readSeed();

async function topAt(page: Page, sel: string): Promise<string[]> {
  return page.locator(sel).evaluateAll((els) =>
    els
      .map((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit && (hit === el || el.contains(hit) || hit.contains(el)) ? "" : `${(el as HTMLElement).innerText.trim()} ← ${hit?.tagName ?? "—"}.${hit?.className ?? ""}`;
      })
      .filter(Boolean),
  );
}

test.describe.serial("слои и нажатия", () => {
  let page: Page;
  const crumbs = () => page.getByRole("navigation", { name: "Где вы" });

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto("/");
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await page.getByLabel("Сотрудник").selectOption({ label: "Дарья С. — Владелец" });
    await typePin(page, "4821");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  });

  test("меню ⚙ поверх шапки таблицы: в списке, в документе и после прокрутки", async () => {
    for (const hash of ["#/stock/products", "#/stock/receipts"]) {
      await page.evaluate((h) => {
        window.location.hash = h;
      }, hash);
      await expect(page.locator("table.uk-table tbody tr").first()).toBeVisible();
      // Страница прокручена: шапка таблицы закреплена у верхнего края — меню всё равно сверху.
      await page.locator(".uk-frame__main").evaluate((m) => m.scrollTo(0, 200));
      await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).first().click();
      const menu = page.getByRole("dialog", { name: "Столбцы" });
      await expect(menu).toBeVisible();
      expect(await topAt(page, '[role="dialog"][aria-label="Столбцы"] .uk-cols__row')).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
    }
    // Документ: ⚙ раздела «Позиции» прямо над шапкой таблицы позиций.
    // Проведённый приход с позициями (черновик без позиций таблицы не имеет, у нового открыта панель шапки).
    await page.getByRole("table", { name: "Приходы" }).locator("tbody tr", { hasText: "Проведён" }).first().locator("a.uk-rowlink").click();
    await expect(crumbs()).toHaveText(/^Склад›Приход›Приход № \d+$/);
    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    expect(await topAt(page, '[role="dialog"][aria-label="Столбцы"] .uk-cols__row')).toEqual([]);
    await page.keyboard.press("Escape");
  });

  test("строка таблицы открывается щелчком по любой ячейке", async () => {
    await page.evaluate(() => {
      window.location.hash = "#/stock/receipts";
    });
    const row = page.getByRole("table", { name: "Приходы" }).locator("tbody tr.uk-row", { hasText: "Проведён" }).first();
    const cells = row.locator("td:not(.uk-table__sel):not(.uk-table__chev)");
    await cells.last().click();
    await expect(crumbs()).toHaveText(/^Склад›Приход›Приход № \d+$/);
    await page.goBack();
    await expect(crumbs()).toHaveText("Склад›Приход");
    // Флажок выбора строку не открывает.
    await row.getByRole("checkbox", { name: "Выбрать строку" }).click();
    await expect(crumbs()).toHaveText("Склад›Приход");
    await row.getByRole("checkbox", { name: "Выбрать строку" }).click();
    // Товары: щелчок по цене открывает карточку.
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    const prow = page.getByRole("table", { name: "Товары" }).locator("tbody tr.uk-row").first();
    await prow.locator("td").nth(-2).click();
    await expect(crumbs()).toHaveText(/^Склад›Товары›.+/);
  });
});
