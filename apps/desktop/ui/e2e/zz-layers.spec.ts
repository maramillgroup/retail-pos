import { expect, test, type Page } from "@playwright/test";
import { closePanel, pick, resetViews, typePin } from "./helpers";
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
        // Перечень столбцов прокручивается: каждый пункт проверяется, когда он виден.
        el.scrollIntoView({ block: "nearest" });
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return hit && (hit === el || el.contains(hit) || hit.contains(el)) ? "" : `${(el as HTMLElement).innerText.trim()} ← ${hit?.tagName ?? "—"}.${hit?.className ?? ""}`;
      })
      .filter(Boolean),
  );
}

/** Настоящее перетаскивание мышью: нажать, вести с шагами, отпустить (не события HTML5 и не dispatchEvent). */
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 6, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 15 });
  await page.waitForTimeout(150);
  await page.mouse.up();
}

const center = async (l: import("@playwright/test").Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error("элемент не виден");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test.describe.serial("слои и нажатия", () => {
  let page: Page;
  const crumbs = () => page.getByRole("navigation", { name: "Где вы" });

  test.beforeAll(async ({ browser }) => {
    // Видеозапись: нажатия и перетаскивания доказываются записью, а не снимком.
    page = await browser.newPage({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: "e2e/screenshots/videos/tmp", size: { width: 1440, height: 900 } } });
    await page.goto("/");
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    // Поиск и фильтры прошлых тестов хранятся на сервере (замечание 73 к b1.2) — сбросить до входа.
    await expect(page.getByLabel("Сотрудник")).toBeVisible();
    await resetViews(page, seed.users["Дарья"].badge);
    await pick(page, "Сотрудник", "Дарья С. — Владелец");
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
    // Проведённая приёмка с позициями (черновик без позиций таблицы не имеет, у нового открыта панель шапки).
    await page.getByRole("table", { name: "Приёмки" }).locator("tbody tr", { hasText: "Проведён" }).first().locator("a.uk-rowlink").click();
    await expect(crumbs()).toHaveText(/^Склад›Приёмка›Приёмка № \d+$/);
    await page.getByRole("region", { name: "Позиции" }).getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
    expect(await topAt(page, '[role="dialog"][aria-label="Столбцы"] .uk-cols__row')).toEqual([]);
    await page.keyboard.press("Escape");
  });

  test("столбцы в ⚙ перетаскиваются мышью — таблица меняет порядок колонок", async () => {
    await page.evaluate(() => {
      window.location.hash = "#/stock/receipts";
    });
    const table = page.getByRole("table", { name: "Приёмки" });
    await expect(table.locator("tbody tr").first()).toBeVisible();
    const heads = () => table.locator("thead th").allInnerTexts().then((t) => t.map((x) => x.trim()).filter(Boolean));
    const before = await heads();
    expect(before.indexOf("Сумма закупа")).toBeGreaterThan(before.indexOf("Дата"));
    await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).first().click();
    const menu = page.getByRole("dialog", { name: "Столбцы" });
    const row = (t: string) => menu.locator(".uk-cols__row", { hasText: t });
    await drag(page, await center(row("Сумма закупа").locator(".uk-cols__grip")), await center(row("Дата")));
    await expect.poll(heads).toEqual(expect.arrayContaining(["Сумма закупа", "Дата"]));
    const after = await heads();
    expect(after.indexOf("Сумма закупа"), `порядок после перетаскивания: ${after.join(" | ")}`).toBeLessThan(after.indexOf("Дата"));
    // Закреплённый «№» не двигается.
    await drag(page, await center(row("Дата")), await center(row("🔒")));
    expect((await heads())[0]).toBe("№");
    await menu.getByRole("button", { name: "Вернуть исходный вид" }).click();
    await expect.poll(heads).toEqual(before);
    await page.keyboard.press("Escape");
  });

  test("фото в «Изменить товар» перетаскиваются мышью — главным становится перетащенное", async () => {
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    // Одного «3713» мало: те же цифры бывают в метках времени товаров из других тестов (zz-search).
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill("3713 замша");
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText(/^(Найдено|Всего): 1 товар/);
    await page.getByRole("table", { name: "Товары" }).locator("tbody a.uk-rowlink").first().click();
    // Правка — из приёмки товара (ADR-0093).
    await page.getByRole("table", { name: "История товара" }).getByRole("link", { name: /^Приёмка № / }).first().click();
    await page.getByRole("table", { name: "Позиции документа" }).getByRole("row").filter({ hasText: "замша" }).first().click();
    await page.getByRole("dialog", { name: "Товар в приёмке" }).getByRole("button", { name: "Изменить", exact: true }).click();
    const panel = page.getByRole("dialog", { name: "Изменить товар" });
    const photos = panel.locator(".uk-photos [data-photo] img");
    await expect(photos).toHaveCount(3);
    const srcs = await photos.evaluateAll((is) => is.map((i) => (i as HTMLImageElement).src));
    await drag(page, await center(panel.locator('[data-photo="3"]')), await center(panel.locator('[data-photo="1"]')));
    await expect.poll(() => photos.first().evaluate((i) => (i as HTMLImageElement).src)).toBe(srcs[2]);
    await closePanel(panel);
    await page.getByRole("dialog", { name: "Товар в приёмке" }).getByRole("button", { name: "Закрыть" }).last().click();
  });

  test("строка таблицы открывается щелчком по любой ячейке", async () => {
    await page.evaluate(() => {
      window.location.hash = "#/stock/receipts";
    });
    const row = page.getByRole("table", { name: "Приёмки" }).locator("tbody tr.uk-row", { hasText: "Проведён" }).first();
    const cells = row.locator("td:not(.uk-table__sel):not(.uk-table__chev)");
    await cells.last().click();
    await expect(crumbs()).toHaveText(/^Склад›Приёмка›Приёмка № \d+$/);
    await page.goBack();
    await expect(crumbs()).toHaveText("Склад›Приёмка");
    // Флажок выбора строку не открывает.
    await row.getByRole("checkbox", { name: "Выбрать строку" }).click();
    await expect(crumbs()).toHaveText("Склад›Приёмка");
    await row.getByRole("checkbox", { name: "Выбрать строку" }).click();
    // Товары: щелчок по цене открывает карточку.
    await page.evaluate(() => {
      window.location.hash = "#/stock/products";
    });
    const prow = page.getByRole("table", { name: "Товары" }).locator("tbody tr.uk-row").first();
    await prow.locator("td").nth(-2).click();
    await expect(crumbs()).toHaveText(/^Склад›Товары›.+/);
  });

  test("20: после Esc и закрытия меню первый щелчок срабатывает (Chromium и WebKit)", async () => {
    await page.evaluate(() => {
      window.location.hash = "#/stock/suppliers";
    });
    await expect(page.getByRole("table", { name: "Поставщики" })).toBeVisible();
    // Страницу поставщика закрыли Esc — первый же щелчок по «Фильтры» открывает фильтры.
    await page.getByRole("table", { name: "Поставщики" }).locator("tbody tr.uk-row").first().click();
    const supplier = page.getByRole("button", { name: "Изменить", exact: true });
    await expect(supplier).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(supplier).toHaveCount(0);
    await page.getByRole("button", { name: "Фильтры" }).click();
    await expect(page.getByRole("button", { name: /^Показать/ })).toBeVisible();
    await page.keyboard.press("Escape");
    // Меню магазина закрыли щелчком мимо — следующий щелчок по ссылке меню работает с первого раза.
    await page.locator(".uk-store__btn").click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.locator(".uk-frame__main").click({ position: { x: 5, y: 5 } });
    await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
    await expect(crumbs()).toHaveText(/^Склад/);
  });

  test("377: «›» листает вкладки до конца и не возвращается к открытой вкладке (Chromium и WebKit)", async () => {
    await page.evaluate(() => {
      window.location.hash = "#/settings/company";
    });
    await page.setViewportSize({ width: 640, height: 800 });
    const tabs = page.getByRole("navigation", { name: "Разделы настроек" });
    const strip = tabs.locator(".uk-stabs__strip");
    const left = () => strip.evaluate((el) => el.scrollLeft);
    const more = tabs.getByRole("button", { name: "Вкладки правее" });
    await expect(more).toBeVisible();
    for (let i = 0; i < 8 && (await more.count()) > 0; i++) {
      const before = await left();
      await more.click();
      await expect.poll(left).toBeGreaterThan(before);
      // Прокрутка плавная: дождаться конца — лента осталась там, куда пролистали.
      await page.waitForTimeout(700);
      expect(await left()).toBeGreaterThan(before);
    }
    await expect(more).toHaveCount(0);
    await expect(tabs.getByRole("link", { name: "Внешний вид" })).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("419: меню «Значки» — подсказка раздела видна целиком справа от меню (Chromium и WebKit)", async () => {
    // На 900 px меню — «Значки». Подсказка мышь не ловит — для проверки слоя включаем.
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(page.locator(".uk-shell")).toHaveAttribute("data-menu", "icons");
    const css = await page.addStyleTag({ content: "[data-tip]:hover::after { pointer-events: auto !important; }" });
    const link = page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Продажи" });
    await link.hover();
    const box = await link.boundingBox();
    if (!box) throw new Error("нет пункта меню");
    const hit = (dx: number) =>
      page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("a")?.getAttribute("aria-label") ?? null, [box.x + box.width + dx, box.y + box.height / 2]);
    // От края кнопки 8 px, меню кончается через 12: точки — уже поверх страницы.
    await expect.poll(() => hit(20)).toBe("Продажи");
    expect(await hit(45)).toBe("Продажи");
    await css.evaluate((el) => (el as Element).remove());
    await page.mouse.move(600, 600);
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  test("549: уведомление в полосе кассы — текст целиком, пока хватает места (Chromium и WebKit)", async () => {
    const cut = (width: number) =>
      page.evaluate((w) => {
        const bar = document.createElement("div");
        bar.style.cssText = `position:fixed;top:0;left:0;z-index:9999;display:flex;align-items:center;width:${w}px`;
        bar.innerHTML =
          '<span class="uk-rmk__alert"><span class="uk-rmk__alert-text"><b>Возврат</b> · Чек № 2-10 · 24 990 ₸</span><button class="uk-rmk__alert-open">Открыть</button><button class="uk-rmk__alert-x">×</button></span>';
        document.body.append(bar);
        const text = bar.querySelector(".uk-rmk__alert-text") as HTMLElement;
        const res = text.scrollWidth > text.clientWidth;
        bar.remove();
        return res;
      }, width);
    expect(await cut(900)).toBe(false);
    expect(await cut(260)).toBe(true);
  });

  test.afterAll(async ({ browserName }) => {
    const video = page.video();
    await page.close();
    const { mkdirSync } = await import("node:fs");
    mkdirSync("e2e/screenshots/videos", { recursive: true });
    await video?.saveAs(`e2e/screenshots/videos/${browserName}-нажатия-и-перетаскивания.webm`);
  });
});
