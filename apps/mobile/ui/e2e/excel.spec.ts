import { expect, test, type Page } from "@playwright/test";
import { buildXlsxBook } from "../../../../ui-kit/src/xlsx";
import { fits, login, opener, readSeed, register, watch } from "./helpers";

// 1149: приёмка из Excel с телефона — весь путь от пустой приёмки до проведения, файл на 442 строки (данные вымышленные).
const ROWS = 442;
const COLORS = ["чёрный", "белый", "бежевый", "красный"];
/** «Группа товара» программа не знает: появляется окно сопоставления столбцов, как с файлом магазина. */
const book = (tag: string) =>
  Buffer.from(
    buildXlsxBook([
      {
        name: "Остатки",
        header: ["Заводской артикул", "Название", "Категория", "Цвет", "Группа товара", "Размеры", "Закупочная цена", "Цена продажи"],
        rows: Array.from({ length: ROWS }, (_, i) => [`${tag}-${i + 1}`, `Туфли ${tag} ${i + 1}`, "Обувь", COLORS[i % COLORS.length] ?? "", "Проверка", "36, 37×2, 38", 9000 + i, 20000 + i * 10]),
      },
    ]),
  );

let page: Page;
let errors: string[];
let open: (hash: string) => Promise<void>;

/** Удалить открытый черновик: «+» открывает начатую приёмку, а нужна пустая. Начатую на другом телефоне сначала забирают. */
async function drop() {
  const take = page.getByRole("button", { name: "Продолжить здесь" });
  if (await take.count()) {
    await take.click();
    await page.getByRole("dialog").getByRole("button", { name: "Продолжить здесь" }).click();
    await expect(take).toHaveCount(0);
  }
  await page.locator(".m-head").getByRole("button", { name: "Действия" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Удалить/ }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: /Удалить/ }).click();
  await expect(page.locator(".m-steps")).toHaveCount(0);
}

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Телефон для Excel");
  await login(page);
  await open("#/stock/receipts");
  await page.getByRole("button", { name: "Новая приёмка" }).click();
  // Новая пустая открывается на «Накладной», начатая — на «Товарах».
  const step = page.locator('.m-steps [aria-current="page"]');
  await expect(step).toHaveText(/Накладная|Товары/);
  if ((await step.innerText()) === "Товары") await drop();
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

/** Пустая приёмка → «⋯» → «Загрузить из Excel». */
async function toExcel() {
  await open("#/stock/receipts");
  await page.getByRole("button", { name: "Новая приёмка" }).click();
  await expect(page.locator(".m-steps")).toBeVisible();
  await page.locator(".m-head").getByRole("button", { name: "Действия" }).click();
  await page.getByRole("dialog").getByText("Загрузить из Excel").click();
  await expect(page.getByText("Скачайте шаблон")).toBeVisible();
}
/** Файл выбран, столбцы сопоставлены, строки проверены. */
async function choose(tag: string) {
  await page.getByLabel("Файл приёмки").setInputFiles({ name: "остатки.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: book(tag) });
  const map = page.getByRole("dialog");
  await expect(map).toContainText("Группа товара");
  await map.getByRole("button", { name: "Проверить строки" }).click();
  await expect(add()).toBeEnabled({ timeout: 30_000 });
}
const add = () => page.getByRole("button", { name: new RegExp(`^Добавить ${ROWS} `) });

const goods = () => page.locator(".m-steps").getByRole("button", { name: "Товары", exact: true });
/** Приёмка открыта, в ней все строки файла по одному разу. */
async function loaded(tag: string) {
  await expect(goods()).toBeVisible({ timeout: 60_000 });
  await goods().click();
  await expect(page.locator(".m-steps .m-row")).toHaveCount(ROWS);
  await expect(page.locator(".m-steps .m-row").first()).toContainText(`Туфли ${tag} 1`);
}

test("пустая приёмка → «Загрузить из Excel» → 442 строки → проведение", async () => {
  await toExcel();
  await choose("XL");
  await fits(page, "строки файла");
  // Нажали — кнопка не нажимается второй раз и говорит, что идёт загрузка.
  let sent = 0;
  await page.route("**/import", async (route) => {
    sent++;
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await add().dblclick();
  await expect(page.getByRole("button", { name: "Идёт загрузка. Подождите" })).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: `Добавляем ${ROWS} ` })).toBeInViewport();
  await fits(page, "идёт загрузка");
  await loaded("XL");
  expect(sent).toBe(1);
  await page.unroute("**/import");

  await page.locator(".m-steps").getByRole("button", { name: "Проверка", exact: true }).click();
  await page.getByRole("button", { name: "Провести", exact: true }).click();
  const anyway = page.getByRole("button", { name: "Провести всё равно" });
  if (await anyway.count()) await anyway.click();
  const ask = page.getByRole("dialog").last();
  await ask.locator("input").last().fill(readSeed().pin);
  await ask.getByRole("button", { name: "Подтвердить", exact: true }).click();
  await expect(page.locator(".m-price")).toContainText("Проведён", { timeout: 60_000 });
});

test("строки не добавились — ошибка рядом с кнопкой, ответ потерялся — второй раз те же строки не добавляются", async () => {
  await toExcel();
  await choose("XR");
  // Запрос не дошёл до сервера.
  await page.route("**/import", (route) => route.abort());
  await add().click();
  const error = page.getByRole("alert").filter({ hasText: "ничего не добавлено" });
  await expect(error).toBeInViewport();
  await expect(add()).toBeInViewport();
  await expect(add()).toBeEnabled();
  await page.unroute("**/import");
  // Сервер добавил, а ответ до телефона не дошёл.
  await page.route("**/import", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await add().click();
  await loaded("XR");
  await page.unroute("**/import");
  await drop();
});

test("связь пропала и вернулась — выбранный файл и строки остаются на экране", async () => {
  await toExcel();
  await choose("XC");
  await page.route("**/api/v1/**", (route) => route.abort());
  await add().click();
  await expect(page.getByRole("alert").filter({ hasText: "Когда связь вернётся" })).toBeInViewport();
  await page.unroute("**/api/v1/**");
  await add().click();
  await loaded("XC");
  await drop();
});
