import { expect, test, type Page } from "@playwright/test";
import { clickPost, openLabels, pick, printHtml, resetViews, scanCode, shots, skipLabels, typePin, docMenu } from "./helpers";
import { readSeed } from "./seed";

const seed = readSeed();

/**
 * Приёмка вехи В1 (ТЗ §12.1, §12.4, §12.6 шаги 4–5): сквозной сценарий под тремя ролями на одном товаре
 * эталонного набора — «Ботильоны эталон», арт. A-124.
 * Владелец: приёмка вручную 37 × 2, 38 × 2 по 12 000 ₸ → этикетки. Управляющий: приёмка из Excel (A-124 37 × 1 по
 * 14 000 ₸ и новый товар) → скан → списание 38 × 1 (брак) → уценка до 22 000 ₸. Продавец: видит товар без закупочной,
 * правки и уценки нет. Владелец: отмена приёмки № 1 запрещена (партия расходовалась), отмена приёмки из Excel → остаток
 * 37 × 2, 38 × 1 на 36 000 ₸. Сверка в базе — docs/acceptance/b1-reconcile.sql (CI «Приёмка В1»).
 * Файл идёт последним (zz-): нумерация документов в stock.spec считается с чистой базы.
 */
test.describe.serial("приёмка В1: приёмка → этикетки → скан → списание → переоценка → отмена, три роли", () => {
  let page: Page;
  let manualNo = 0;
  let excelNo = 0;
  const article = "A-124";
  const name = "Ботильоны эталон";
  const crumbs = () => page.getByRole("navigation", { name: "Где вы" });
  const stock = async (tab: string) => {
    await page.evaluate((t) => {
      window.location.hash = `#/stock/${t}`;
    }, tab);
  };
  const switchTo = async (who: "Дарья" | "Марина") => {
    await page.locator(".uk-store__btn").click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
    await pick(page, "Сотрудник", who === "Дарья" ? "Дарья С. — Владелец" : "Марина — Управляющий");
    await typePin(page, who === "Дарья" ? "4821" : "7395");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  };
  const openProduct = async () => {
    await stock("products");
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill(article);
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toContainText(/^(Найдено|Всего): 1 товар/);
    // У продавца список открывается с прошлым поиском, где тоже один товар: ждём ответ на новый, а не жмём старую строку.
    const row = page.getByRole("table", { name: "Товары" }).locator("tbody tr");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(name);
    await row.getByRole("link").first().click();
    await expect(crumbs()).toHaveText(`Склад›Товары›${name}`);
  };
  const post = async (title: string, pin: string, done: string) => {
    await clickPost(page);
    const dialog = page.getByRole("dialog", { name: title });
    await dialog.getByLabel("PIN-код").fill(pin);
    await dialog.getByRole("button", { name: "Подтвердить" }).click();
    // После приёмки окно печати открывается само на этикетках (ADR-0049).
    if (title === "Провести приёмку") await skipLabels(page);
    else await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText(done);
  };

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto("/");
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    // Виды списков — на сервере (замечание 73 к b1.2): фильтры прошлых тестов сбрасываются до входа.
    await expect(page.getByLabel("Сотрудник")).toBeVisible();
    for (const who of ["Дарья", "Марина"]) await resetViews(page, seed.users[who].badge);
    await pick(page, "Сотрудник", "Дарья С. — Владелец");
    await typePin(page, "4821");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  });

  test("владелец: приёмка вручную 37 × 2, 38 × 2 по 12 000 ₸ — проведён, 4 пары на 48 000 ₸; этикетки", async () => {
    await stock("receipts");
    await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
    await page.getByRole("menuitem", { name: "Новая приёмка", exact: true }).click();
    // Номер — при первом сохранении с товаром (замечание 34 к b1.2).
    await expect(page.getByRole("heading", { level: 1, name: "Новая приёмка", exact: true })).toBeVisible();
    const head = page.getByRole("region", { name: "Поставщик, накладная и дата приёмки" });
    await pick(head, "Поставщик", "Обувь Опт");
    await head.getByLabel("№ накладной").fill("ЭТ-124");

    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog", { name: "Добавить товар" });
    await panel.getByLabel(/^Название\*?$/).fill(name);
    await panel.getByLabel(/^Артикул\*?$/).fill(article);
    await panel.getByLabel(/^Тип\*?$/).fill("Ботильоны");
    await pick(panel, "Размеры от", "37");
    await pick(panel, "Размеры до", "38");
    const more = (size: string) => panel.getByRole("group", { name: `Количество, размер ${size}`, exact: true }).getByRole("button", { name: "Больше" });
    for (const size of ["37", "37", "38", "38"]) await more(size).click();
    await panel.getByLabel("Закупочная цена, за ед.").fill("12000");
    await panel.getByLabel("Цена продажи").fill("24000");
    await panel.getByRole("button", { name: "Добавить в приёмку · 4" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const totals = page.getByRole("region", { name: "Итоги" });
    await expect(totals).toContainText("Количество: 4");
    await expect(totals).toContainText("Сумма закупа: 48 000 ₸");
    const heading = page.getByRole("heading", { level: 1, name: /^Приёмка № \d+$/ });
    await expect(heading).toBeVisible();
    manualNo = Number((await heading.innerText()).replace(/\D/g, ""));
    await post("Провести приёмку", "4821", "Проведён");
    await shots(page, "b1-01-receipt-manual-posted");

    // Этикетки по приёмке: 4 штуки (по одной на пару), печать отмечается в документе.
    // Термопринтер (Xprinter через драйвер системы): страница = этикетка, поля 0. Для 58×40 и 40×30 — PDF печати:
    // размер каждой страницы в мм, страниц столько, сколько этикеток, содержимое не выходит за край.
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync("e2e/screenshots/acceptance", { recursive: true });
    const report: Record<string, unknown> = {};
    for (const [title, w, h] of [["Классика", 58, 40], ["Компактная", 40, 30]] as const) {
      await page.evaluate((p) => window.localStorage.setItem("retail.label_paper", p), `${w}x${h}`);
      const dialog = await openLabels(page);
      await dialog.getByRole("radio", { name: new RegExp(`^${title}`) }).click();
      await expect(dialog).toContainText("К печати: 4 этикетки");
      await shots(page, `b1-02-labels-${w}x${h}`);
      // То, что ушло на принтер, — снова на страницу, чтобы измерить и сохранить в PDF.
      await page.evaluate((x) => document.body.insertAdjacentHTML("beforeend", x), await printHtml(page));
      await page.emulateMedia({ media: "print" });
      const boxes = await page.locator(".uk-print-area .uk-lbl").evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          const over = [...el.querySelectorAll("*")].some((c) => {
            const b = c.getBoundingClientRect();
            return b.width > 0 && (b.left < r.left - 0.5 || b.top < r.top - 0.5 || b.right > r.right + 0.5 || b.bottom > r.bottom + 0.5);
          });
          return { w: (r.width * 25.4) / 96, h: (r.height * 25.4) / 96, over };
        }),
      );
      const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
      await page.emulateMedia({ media: "screen" });
      await page.evaluate(() => document.querySelector(".uk-print-area")?.remove());
      writeFileSync(`e2e/screenshots/acceptance/labels-${w}x${h}.pdf`, pdf);
      const text = pdf.toString("latin1");
      const pages = [...text.matchAll(/\/Type\s*\/Page[^s]/g)].length;
      const media = [...text.matchAll(/\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)\s*\]/g)].map((m) => [(Number(m[1]) * 25.4) / 72, (Number(m[2]) * 25.4) / 72]);
      report[`${w}x${h}`] = { labels: boxes.length, pages, media_mm: media[0], boxes_mm: boxes[0], overflow: boxes.some((b) => b.over) };
      expect(boxes).toHaveLength(4);
      for (const b of boxes) {
        expect(Math.abs(b.w - w), `${title}: ширина этикетки`).toBeLessThan(0.3);
        expect(Math.abs(b.h - h), `${title}: высота этикетки`).toBeLessThan(0.3);
        expect(b.over, `${title}: содержимое за краем этикетки`).toBe(false);
      }
      expect(pages, `${title}: страниц в PDF`).toBe(4);
      for (const [mw, mh] of media) {
        expect(Math.abs(mw - w), `${title}: ширина страницы PDF`).toBeLessThan(0.3);
        expect(Math.abs(mh - h), `${title}: высота страницы PDF`).toBeLessThan(0.3);
      }
    }
    writeFileSync("e2e/screenshots/acceptance/labels-print.json", JSON.stringify(report, null, 1));
    await page.evaluate(() => window.localStorage.setItem("retail.label_paper", "58x40"));
    await expect(page.getByRole("table", { name: "История документа" })).toContainText("4 этикетки");
  });

  test("старший продавец: приёмка из Excel — A-124 37 × 1 по 14 000 ₸ и новый товар; скан размера открывает карточку", async () => {
    await switchTo("Марина");
    await stock("receipts");
    await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
    await page.getByRole("menuitem", { name: "Новая приёмка из Excel" }).click();
    await expect(crumbs()).toHaveText("Склад›Приёмка›Новая приёмка›Из Excel");
    const csv = ["Артикул;Название;Категория;Размеры;Закупочная цена;Цена продажи", `${article};${name};Обувь;37;14000;24000`, "A-125;Туфли эталон;Обувь;36, 36,5;10000;20000"].join("\n");
    await page.getByLabel("Файл приёмки").setInputFiles({ name: "приёмка_эталон.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    // Столбец «Артикул» один — это заводской (ADR-0083): такой товар уже есть, но характеристики в файле не все.
    await page.getByRole("button", { name: "Добавить к этой" }).click();
    await expect(page.getByText(/^\d+ готов/)).toHaveText(/^2 готовы.* · 0 с ошибками$/);
    await shots(page, "b1-03-excel-check");
    await page.getByRole("button", { name: "Добавить 2 строки в приёмку" }).click();
    await expect(crumbs()).toHaveText(/^Склад›Приёмка›Приёмка № \d+$/);
    excelNo = Number((await page.getByRole("heading", { level: 1 }).innerText()).replace(/\D/g, ""));
    await post("Провести приёмку", "7395", "Проведён");
    await shots(page, "b1-04-receipt-excel-posted");

    // Скан штрихкода размера 37 на любом экране открывает карточку товара (ADR-0027 п. 6).
    await openProduct();
    const sizes = page.getByRole("table", { name: "Размеры" });
    await expect(sizes.getByRole("row").filter({ hasText: /^37/ })).toContainText("3");
    const code = (await sizes.getByRole("row").filter({ hasText: /^37/ }).locator(".uk-prod-code").innerText()).trim();
    await stock("receipts");
    await expect(crumbs()).toHaveText("Склад›Приёмка");
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await scanCode(page, code);
    await expect(crumbs()).toHaveText(`Склад›Товары›${name}`);
    await shots(page, "b1-05-scan-card");
  });

  test("старший продавец: списание 38 × 1 (брак) — себестоимость 12 000 ₸; уценка до 22 000 ₸", async () => {
    await stock("writeoffs");
    await page.getByRole("button", { name: "Новое списание", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Новое списание" })).toBeVisible();
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog", { name: "Добавить товар" });
    await panel.getByLabel("Найдите товар").fill(article);
    await panel.getByRole("button", { name: `${name}, размер 38`, exact: true }).click();
    await panel.getByRole("radio", { name: "Брак" }).click();
    await panel.getByRole("button", { name: "Добавить в списание · 1" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("По себестоимости: −12 000 ₸");
    await post("Провести списание", "7395", "Проведён");
    await shots(page, "b1-06-writeoff-posted");

    // Уценка из карточки: новая цена на весь товар, количество — остаток.
    await openProduct();
    await page.getByRole("button", { name: "Переоценить", exact: true }).click();
    await expect(crumbs()).toHaveText(/^Склад›Переоценка›(Новая переоценка|Переоценка № \d+)$/);
    const add = page.getByRole("dialog", { name: "Добавить товар" });
    await add.getByLabel("Новая цена").fill("22000");
    await add.getByRole("radio", { name: "Конец сезона" }).click();
    await add.getByRole("button", { name: /^Добавить в переоценку · \d+$/ }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Количество: 4");
    await post("Провести переоценку", "7395", "Проведён");
    await shots(page, "b1-07-revalue-posted");
  });

  test("продавец: товар без закупочной и наценки, правки и уценки нет; проводить не может", async () => {
    await page.locator(".uk-store__btn").click();
    await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
    await scanCode(page, seed.users["Татьяна"].badge);
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
    await openProduct();
    const data = page.getByRole("region", { name: "Фото и данные" });
    await expect(data).toContainText("Цена продажи22 000 ₸");
    await expect(data).not.toContainText("Закупочная");
    await expect(data).not.toContainText("Наценка");
    for (const b of ["Изменить", "Переоценить"]) await expect(page.getByRole("button", { name: b, exact: true })).toHaveCount(0);
    await shots(page, "b1-08-seller-card");
    await stock("receipts");
    await page.getByRole("table", { name: "Приёмки" }).getByRole("link", { name: `Приёмка № ${excelNo}`, exact: true }).click();
    await expect(page.getByRole("button", { name: "Отменить проведение" })).toHaveCount(0);
  });

  test("владелец: отмена приёмки № 1 запрещена, отмена приёмки из Excel — остаток 37 × 2, 38 × 1 на 36 000 ₸", async () => {
    await switchTo("Дарья");
    const open = async (no: number) => {
      await stock("receipts");
      await page.getByRole("table", { name: "Приёмки" }).getByRole("link", { name: `Приёмка № ${no}`, exact: true }).click();
      await expect(crumbs()).toHaveText(`Склад›Приёмка›Приёмка № ${no}`);
    };
    // §12.4 шаг 8: партия приёмки расходовалась (списание 38) — отменить нельзя, окно говорит сразу.
    await open(manualNo);
    await docMenu(page, "Отменить проведение");
    const blocked = page.getByRole("dialog", { name: "Отменить проведение приёмки?" });
    await expect(blocked.getByRole("alert")).toHaveText("Товар из этой приёмки уже продан или списан — отменить проведение нельзя");
    await shots(page, "b1-09-unpost-blocked");
    await blocked.getByRole("button", { name: "Закрыть" }).click();

    await open(excelNo);
    await docMenu(page, "Отменить проведение");
    const cancel = page.getByRole("dialog", { name: "Отменить проведение приёмки?" });
    await pick(cancel, /^Причина отмены/, "Ошибка в количестве");
    await cancel.getByLabel("PIN-код").fill("4821");
    await cancel.getByRole("button", { name: "Отменить проведение" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".uk-dh .uk-pill")).toHaveText("Черновик");

    // Остатки сходятся: 37 × 2 и 38 × 1 по 12 000 ₸ — 3 пары, в ценах продажи 66 000 ₸.
    await stock("products");
    await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill(article);
    await expect(page.getByRole("status").filter({ hasText: /^(Найдено|Всего):/ })).toHaveText(/^(Найдено|Всего): 1 товар · 3 пары · на 66\s000\s₸$/);
    const row = page.getByRole("table", { name: "Товары" }).locator("tbody tr").first();
    await expect(row).toContainText("37 ×2");
    await expect(row).toContainText("38");
    await shots(page, "b1-10-stock-final");
    await openProduct();
    await expect(page.getByRole("region", { name: "Фото и данные" })).toContainText("Остаток3 пары на 66 000 ₸");
    const { writeFileSync, mkdirSync } = await import("node:fs");
    mkdirSync("e2e/screenshots/acceptance", { recursive: true });
    writeFileSync("e2e/screenshots/acceptance/b1-scenario.json", JSON.stringify({ article, manualNo, excelNo, final: { "37": 2, "38": 1, pairs: 3, sale: 66000 } }));
  });
});
