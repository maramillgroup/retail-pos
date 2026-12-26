import { expect, test, type Page } from "@playwright/test";
import { apiAs, pick, receiveShoe, resetViews, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Карточку товара исправляют в его приёмке, в «Товарах» — только просмотр (ADR-0093). Товар — свой. */
const seed = readSeed();
const RECEIPT = "Товар в приёмке";

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  return apiAs(page, seed.users["Дарья"].badge);
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

interface Doc {
  id: string;
  version: number;
  status: string;
  total_qty: number;
  total_cost: number;
  lines: { product_id: string; sku_id: string; name: string; qty: number; unit_cost: number; sale_price: number }[];
}
interface Screen {
  card: { name: string; color: string | null; sale_price: number };
  qty: number;
  sizes: { label: string; location_id: string | null }[];
}

test("товар из двух приёмок: исправлен в проведённой — новое название везде, количество и закупка прежние", async ({ page }) => {
  const call = await enter(page);
  const tag = `ПР-${Date.now().toString().slice(-7)}`;
  await receiveShoe(call, `Лоферы ${tag}`, "37", tag);
  const [p] = await call<{ product_id: string; skus: { sku_id: string }[] }[]>("GET", `/stock/products?q=${encodeURIComponent(tag)}`);
  // Вторая приёмка того же товара — черновик, 4 пары.
  const draft = await call<Doc>("POST", "/stock/receipts", {
    doc_date: new Date().toLocaleDateString("sv-SE"),
    supplier_id: null,
    lines: [{ sku_id: p.skus[0].sku_id, qty: 4, unit_cost: 1_100_000, sale_price: 2_000_000 }],
  });
  const place = (await call<{ locations: { id: string; code: string; disabled: boolean }[] }[]>("GET", "/catalog/locations")).flatMap((z) => z.locations).filter((l) => !l.disabled)[0];

  // Список: выбранному товару место не назначить (ADR-0093 п. 7).
  await go(page, `#/stock/products`);
  await page.getByPlaceholder("Поиск: название, артикул или скан штрихкода").fill(tag);
  const row = page.getByRole("table", { name: "Товары", exact: true }).locator("tbody tr");
  await expect(row).toHaveCount(1);
  await row.getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Снять выбор" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Указать место" })).toHaveCount(0);

  // «Товары»: править нечем; из истории — в приёмку.
  await go(page, `#/stock/products/${p.product_id}`);
  await expect(page.getByRole("button", { name: "Переоценить", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Изменить", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Место, размер / })).toHaveCount(0);
  await page.getByRole("table", { name: "История товара" }).getByRole("link", { name: /^Приёмка № / }).first().click();
  const lines = page.getByRole("table", { name: "Позиции документа" });
  await lines.locator("tbody tr").first().click();
  const view = page.getByRole("dialog", { name: RECEIPT });
  const posted = new URL(page.url()).hash.split("/").pop() ?? "";
  const before = await call<Doc>("GET", `/stock/documents/${posted}`);

  await view.getByRole("button", { name: "Изменить", exact: true }).click();
  const form = page.getByRole("dialog", { name: "Изменить товар" });
  await form.getByRole("textbox", { name: /^Название/ }).fill("");
  await form.getByRole("button", { name: "Сохранить" }).click();
  await expect(form.getByRole("alert").filter({ hasText: "название" })).toBeVisible();
  await form.getByRole("textbox", { name: /^Название/ }).fill(`Туфли ${tag}`);
  await form.getByLabel("Цвет").fill("бордовый");
  await pick(form, "Место, размер 37", place.code);
  await form.getByRole("button", { name: "Сохранить" }).click();
  await expect(form).toHaveCount(0);
  // Карточка в приёмке и строка — уже с новым названием.
  await expect(view).toContainText(`Туфли ${tag}`);
  await view.getByRole("button", { name: "Закрыть" }).last().click();
  await expect(lines).toContainText(`Туфли ${tag}`);

  const after = await call<Doc>("GET", `/stock/documents/${posted}`);
  expect(after.status).toBe("posted");
  expect([after.version, after.total_qty, after.total_cost]).toEqual([before.version, before.total_qty, before.total_cost]);
  expect(after.lines.map((l) => [l.qty, l.unit_cost, l.sale_price])).toEqual([[3, 1_000_000, 2_000_000]]);
  const card = await call<Screen>("GET", `/stock/products/${p.product_id}/card`);
  expect([card.card.name, card.card.color, card.card.sale_price, card.qty]).toEqual([`Туфли ${tag}`, "бордовый", 2_000_000, 3]);
  expect(card.sizes.find((z) => z.label === "37")?.location_id).toBe(place.id);

  // Черновик второй приёмки: набранное количество не теряется, пока исправляют карточку.
  await go(page, `#/stock/receipts/${draft.id}`);
  await expect(lines).toContainText(`Туфли ${tag}`);
  await lines.locator("tbody tr").first().click();
  const qty = view.getByRole("textbox", { name: /^Количество/ }).first();
  await qty.fill("6");
  await view.getByRole("button", { name: "Изменить", exact: true }).click();
  await pick(form, "Размеры до", "38");
  await form.getByRole("button", { name: "Сохранить" }).click();
  await expect(form).toHaveCount(0);
  await expect(qty).toHaveValue("6");
  await expect(view.getByRole("textbox", { name: /^Количество/ })).toHaveCount(2);
  await view.getByRole("button", { name: /^Сохранить/ }).click();
  await expect.poll(async () => (await call<Doc>("GET", `/stock/documents/${draft.id}`)).total_qty).toBe(6);
  await call("POST", `/stock/receipts/${draft.id}/delete`, {}).catch(() => undefined);
});

test("товар в приёмке: продавцу «Изменить» не показана", async ({ page }) => {
  const call = await enter(page);
  const tag = `ПС-${Date.now().toString().slice(-7)}`;
  await receiveShoe(call, `Лоферы ${tag}`, "37", tag);
  const { rows } = await call<{ rows: { id: string }[] }>("GET", `/stock/receipts?q=${encodeURIComponent(tag)}`);
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await scanCode(page, seed.users["Татьяна"].badge);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await go(page, `#/stock/receipts/${rows[0].id}`);
  await page.getByRole("table", { name: "Позиции документа" }).locator("tbody tr").first().click();
  const view = page.getByRole("dialog", { name: RECEIPT });
  await expect(view).toContainText(tag);
  await expect(view.getByRole("button", { name: "Изменить", exact: true })).toHaveCount(0);
});
