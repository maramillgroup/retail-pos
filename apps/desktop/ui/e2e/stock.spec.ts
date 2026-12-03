import { expect, test, type Page } from "@playwright/test";
import { appShot, shots, typePin } from "./helpers";
import { readSeed } from "./seed";

const seed = readSeed();

/**
 * Склад (веха В1): приход с новым товаром → проведение с PIN → этикетки → списание по FIFO.
 * Запускается после login.spec: у Дарьи уже свой PIN 4821.
 */
test.describe.serial("склад: приход, этикетки, списание", () => {
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto("/");
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await page.getByLabel("Сотрудник").selectOption({ label: "Дарья С. — Владелец" });
    await typePin(page, "4821");
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  });

  test("приход: новый товар из формы, размеры диапазоном, итоги от сервера", async () => {
    await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
    await expect(page.getByRole("navigation", { name: "Склад" }).getByRole("link")).toHaveText(["Приход", "Списание", "Переоценка", "Этикетки"]);
    await expect(page.getByText("Документов пока нет")).toBeVisible();
    await page.getByRole("button", { name: "+ Новый приход" }).click();
    await expect(page.getByRole("heading", { name: "Приход № 1" })).toBeVisible();

    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog");
    await panel.getByRole("button", { name: "Новый товар — заполнить форму" }).click();
    await panel.getByLabel("Название *").fill("Ботильоны замша");
    await panel.getByLabel("Артикул *").fill("BT-001");
    await panel.getByLabel("Тип *").fill("Ботильоны");
    await panel.getByLabel("Размеры от").selectOption({ label: "37" });
    await panel.getByLabel("до", { exact: true }).selectOption({ label: "38" });
    const more = (size: string) => panel.getByRole("group", { name: `Количество, размер ${size}`, exact: true }).getByRole("button", { name: "Больше" });
    await more("37").click();
    await more("37").click();
    for (let i = 0; i < 3; i++) await more("38").click();
    await panel.getByRole("button", { name: "Добавить в приход" }).click();
    await expect(panel.getByRole("alert")).toContainText("Введите закупочную цену");
    await panel.getByLabel("Закупочная цена, за ед., ₸ *").fill("12000");
    await panel.getByLabel("Цена продажи, ₸ *").fill("24000");
    await panel.getByRole("button", { name: "Добавить в приход" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    const lines = page.getByRole("table", { name: "Позиции документа" });
    await expect(lines.getByRole("row")).toHaveCount(3);
    const totals = page.getByRole("region", { name: "Итоги" });
    await expect(totals).toContainText("Количество: 5");
    await expect(totals).toContainText("Сумма закупа: 60 000 ₸");
    await expect(totals).toContainText("В ценах продажи: 120 000 ₸");
    await expect(totals).toContainText("Наценка: 100 %");
    await shots(page, "07-receipt-draft");
    await appShot(page, "Receipt");
  });

  test("проведение с PIN: неверный PIN, затем проведён; история", async () => {
    await page.getByRole("button", { name: "Провести" }).click();
    const dialog = page.getByRole("dialog", { name: "Провести приход № 1?" });
    await dialog.getByLabel("PIN-код").fill("1357");
    await dialog.getByRole("button", { name: "Провести" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Неверный PIN-код");
    await dialog.getByLabel("PIN-код").fill("4821");
    await dialog.getByRole("button", { name: "Провести" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".doc__title .pill")).toHaveText("Проведён");
    await expect(page.getByText("Остатки увеличены, товары в продаже.")).toBeVisible();
    const history = page.getByRole("table", { name: "История документа" });
    await expect(history).toContainText("Проведён");
    await expect(history).toContainText("PIN-код");
    await shots(page, "08-receipt-posted");
    await appShot(page, "ReceiptDone");
  });

  test("этикетки по приходу: 5 штук, печать отмечается в документе", async () => {
    await page.getByRole("link", { name: "Печать этикеток" }).click();
    await expect(page.getByRole("heading", { name: "Печать этикеток" })).toBeVisible();
    await expect(page.getByRole("table", { name: "Этикетки к печати" }).getByRole("row")).toHaveCount(3);
    await expect(page.getByText("К печати: 5")).toBeVisible();
    await expect(page.getByRole("img", { name: /Штрихкод 2\d{12}/ }).first()).toBeVisible();
    await shots(page, "09-labels");
    await appShot(page, "Labels");
    await page.evaluate(() => {
      window.print = () => undefined;
    });
    await page.getByRole("button", { name: "Печать · 5" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Отправлено на печать: 5" })).toBeVisible();

    await page.getByRole("navigation", { name: "Склад" }).getByRole("link", { name: "Приход" }).click();
    const list = page.getByRole("table", { name: "Приход: документы" });
    await expect(list).toContainText("Ботильоны");
    await expect(list).toContainText("Напечатаны");
    await shots(page, "10-receipts");
    await appShot(page, "ReceiptList");
  });

  test("списание: поиск товара, размер, причина; себестоимость по партии", async () => {
    await page.getByRole("navigation", { name: "Склад" }).getByRole("link", { name: "Списание" }).click();
    await page.getByRole("button", { name: "+ Новое списание" }).click();
    await expect(page.getByRole("heading", { name: "Списание № 1" })).toBeVisible();
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog");
    await panel.getByLabel("Уже есть в базе?").fill("Ботил");
    await panel.getByRole("button", { name: /Ботильоны замша/ }).click();
    await panel.getByRole("group", { name: "Количество, размер 37", exact: true }).getByRole("button", { name: "Больше" }).click();
    await panel.getByRole("button", { name: "Добавить в документ" }).click();
    await expect(panel.getByRole("alert")).toContainText("Выберите причину списания");
    await panel.getByLabel("Причина").selectOption({ label: "брак" });
    await panel.getByRole("button", { name: "Добавить в документ" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await appShot(page, "WriteoffDoc");
    await page.getByRole("button", { name: "Провести" }).click();
    const dialog = page.getByRole("dialog", { name: "Провести списание № 1?" });
    await dialog.getByLabel("PIN-код").fill("4821");
    await dialog.getByRole("button", { name: "Провести" }).click();
    await expect(page.locator(".doc__title .pill")).toHaveText("Проведён");
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Себестоимость: 12 000 ₸");
    await shots(page, "11-writeoff-posted");
    await appShot(page, "WriteoffDone");
    await page.getByRole("navigation", { name: "Склад" }).getByRole("link", { name: "Списание" }).click();
    await expect(page.getByRole("table", { name: "Списание: документы" })).toContainText("брак");
    await appShot(page, "Writeoff");
  });

  test("переоценка: новая цена товара, причина, проведение", async () => {
    await page.getByRole("navigation", { name: "Склад" }).getByRole("link", { name: "Переоценка" }).click();
    await page.getByRole("button", { name: "+ Новая переоценка" }).click();
    await expect(page.getByRole("heading", { name: "Переоценка № 1" })).toBeVisible();
    await page.getByLabel("Причина переоценки").selectOption({ index: 1 });
    await page.getByRole("button", { name: "Добавить товар" }).click();
    const panel = page.getByRole("dialog");
    await panel.getByLabel("Уже есть в базе?").fill("Ботил");
    await panel.getByRole("button", { name: /Ботильоны замша/ }).click();
    await panel.getByLabel("Новая цена, ₸").fill("19000");
    await panel.getByRole("button", { name: "Добавить в документ" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Итоги" })).toContainText("Изменение в ценах продажи: −20 000 ₸");
    await appShot(page, "RevalueDoc");
    await page.getByRole("button", { name: "Провести" }).click();
    const dialog = page.getByRole("dialog", { name: "Провести переоценку № 1?" });
    await dialog.getByLabel("PIN-код").fill("4821");
    await dialog.getByRole("button", { name: "Провести" }).click();
    await expect(page.locator(".doc__title .pill")).toHaveText("Проведён");
    await appShot(page, "RevalueDone");
    await page.getByRole("navigation", { name: "Склад" }).getByRole("link", { name: "Переоценка" }).click();
    await expect(page.getByRole("table", { name: "Переоценка: документы" })).toContainText("Ботильоны");
    await appShot(page, "RevalueList");
  });
});
