import { expect, test, type Page } from "@playwright/test";
import { apiAs, pick, resetViews, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Общий поиск в верхней полосе (ТЗ §9.10, замечание 423; ADR-0056): товар, штрихкод, документ, поставщик, место,
 * сотрудник, разделы и настройки; «Показать все», последние запросы, быстрые действия; лупа на узком окне; в кассе нет.
 */
const seed = readSeed();
type Ref = { id: string; name: string };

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
}

const field = (page: Page) => page.getByRole("combobox", { name: "Поиск по всему приложению" });
const results = (page: Page) => page.getByRole("listbox", { name: "Результаты поиска" });
const group = (page: Page, name: string) => results(page).getByRole("group", { name, exact: true });
const crumbs = (page: Page) => page.getByRole("navigation", { name: "Где вы" });

/** Свои данные: 6 похожих товаров в прошлогодней приёмке, поставщик и место. */
async function data(page: Page) {
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const mark = String(Date.now() % 1_000_000).padStart(6, "0");
  const supplier = await call<Ref>("POST", "/catalog/suppliers", { name: `Искомый Опт ${mark}`, contact_name: "Ержан" });
  const zones = await call<{ id: string; locations: { rack: number }[] }[]>("GET", "/catalog/locations");
  const rack = Math.max(0, ...zones[0].locations.map((l) => l.rack)) + 1;
  const place = await call<{ id: string; code: string }>("POST", "/catalog/locations", { zone_id: zones[0].id, rack, shelf: null, description: `ниша ${mark}` });
  const refs = await call<{ categories: Ref[]; size_scales: (Ref & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const size = refs.size_scales.find((s) => s.name === "Обувь RU")?.values.find((v) => v.label === "38")?.id;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: "2025-03-04", supplier_id: supplier.id, lines: [] });
  let version = doc.version;
  for (let n = 1; n <= 6; n++) {
    const d = await call<{ version: number }>("POST", `/stock/receipts/${doc.id}/products`, {
      version,
      name: `Мокасины ${mark} вид ${n}`,
      article: `MK${mark}-${n}`,
      category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
      type_name: "Мокасины",
      gender: "female",
      season: "summer",
      unit_cost: 1_000_000,
      sale_price: 2_400_000,
      location_id: place.id,
      sizes: [{ size_value_id: size, qty: 2 }],
    });
    version = d.version;
  }
  const posted = await call<{ number: number }>("POST", `/stock/receipts/${doc.id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
  const goods = await call<{ product_id: string; name: string; skus: { barcode: string }[] }[]>("GET", `/stock/products?q=MK${mark}-1`);
  return { mark, supplier, place, doc: doc.id, number: posted.number, first: goods[0] };
}

test("423: товары, документ, поставщик, место и «Показать все»", async ({ page }) => {
  await enter(page);
  const d = await data(page);

  // Ctrl K — курсор в поле; пустое поле — быстрые действия.
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await expect(group(page, "Быстрые действия").getByRole("option")).toHaveText([/Продажа/, /Новая приёмка/, /Новое списание/]);

  // Товар: размеры в наличии, место, цена; первый выбран — Enter открывает карточку.
  await field(page).fill(`мокасины ${d.mark}`);
  const goods = group(page, "Товары");
  await expect(goods.getByRole("option")).toHaveCount(6);
  await expect(goods.getByRole("option").first()).toContainText(`в наличии 38 · место ${d.place.code}`);
  await expect(goods.getByRole("option").first()).toContainText("24 000 ₸");
  await expect(goods.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await field(page).press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/stock/products/${d.first.product_id}$`));
  await expect(results(page)).toHaveCount(0);
  await expect(field(page)).toHaveValue("");

  // «Показать все» — список с тем же запросом, без запомненных фильтров.
  await field(page).fill(`мокасины ${d.mark}`);
  await goods.getByRole("option", { name: "Показать все ›" }).click();
  await expect(page.getByPlaceholder("Поиск: название, артикул или скан штрихкода")).toHaveValue(`мокасины ${d.mark}`);
  await expect(page.getByRole("table", { name: "Товары" }).locator("tbody tr")).toHaveCount(6);

  // Приёмка прошлого года — по номеру с видом и по поставщику.
  await field(page).fill(`приёмка ${d.number}`);
  await group(page, "Документы").getByRole("option", { name: new RegExp(`^Приёмка № ${d.number}\\b`) }).click();
  await expect(crumbs(page).getByText(`Приёмка № ${d.number}`)).toBeVisible();

  // Поставщик и место открываются страницей; закрыли — «Назад» её не открывает снова.
  await field(page).fill(d.supplier.name);
  await group(page, "Поставщики").getByRole("option").first().click();
  const supplier = page.getByRole("region", { name: d.supplier.name });
  await expect(supplier).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(supplier).toHaveCount(0);
  await field(page).fill(`ниша ${d.mark}`);
  await group(page, "Места хранения").getByRole("option").first().click();
  const place = page.getByRole("region", { name: new RegExp(d.place.code) });
  await expect(place).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(place).toHaveCount(0);

  // 473: метка места с приставкой L, и при русской раскладке, — в общем поиске, в поиске «Мест хранения» и сканом вне поля.
  const label = `L${d.place.code}`;
  const ru = label.replace(/[A-Z]/g, (c) => "ФИСВУАПРШОЛДЬТЩЗЙКЫЕГМЦЧНЯ"[c.charCodeAt(0) - 65]);
  const places = page.getByRole("table", { name: "Места хранения" });
  await field(page).fill(ru);
  await expect(group(page, "Места хранения").getByRole("option").first()).toContainText(d.place.code);
  await page.keyboard.press("Escape");
  await page.evaluate(() => (window.location.hash = "#/stock/places"));
  for (const q of [label, ru]) {
    await page.getByRole("main").getByPlaceholder(/^Поиск/).fill(q);
    await expect(places.getByRole("row").nth(1)).toContainText(d.place.code);
    await expect(places.getByRole("row").nth(1)).toContainText(`ниша ${d.mark}`);
  }
  // 515: скан в поле поиска при русской раскладке — в поле код места, а не «ДФ1-1»; второй скан заменяет первый.
  const find = page.getByRole("main").getByPlaceholder(/^Поиск/);
  for (let i = 0; i < 2; i++) {
    await find.evaluate((el, code) => {
      const input = el as HTMLInputElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      for (const key of [...code, "Enter"]) {
        input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        if (key === "Enter") continue;
        set?.call(input, input.value + key);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }, ru);
    await expect(find).toHaveValue(d.place.code);
    await expect(places.getByRole("row").nth(1)).toContainText(d.place.code);
  }
  await page.evaluate(() => (window.location.hash = "#/home"));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await scanCode(page, label);
  await expect(page).toHaveURL(/#\/stock\/places/);
  await expect(places.getByRole("row").nth(1)).toContainText(d.place.code);
  // 474: на списке инвентаризаций — тоже место, а не «Создать товар с этим кодом»; в документе — «это метка места».
  await page.evaluate(() => (window.location.hash = "#/stock/inventory"));
  await expect(page.getByRole("button", { name: "Новая инвентаризация" }).first()).toBeVisible();
  await scanCode(page, ru);
  await expect(page).toHaveURL(/#\/stock\/places/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const draft = await call<{ id: string }>("POST", "/stock/writeoffs", { doc_date: new Date().toISOString().slice(0, 10), lines: [] });
  await page.evaluate((id) => (window.location.hash = `#/stock/writeoffs/${id}`), draft.id);
  await expect(page.getByRole("button", { name: "Провести" }).first()).toBeVisible();
  await scanCode(page, label);
  await expect(page.getByText(`${label} — это метка места хранения, а не штрихкод товара`)).toBeVisible();
});

test("423: штрихкод открывает карточку, сотрудник, настройки, «ничего не найдено», последние запросы", async ({ page }) => {
  await enter(page);
  const d = await data(page);

  // Сканер в поле: код и сразу Enter.
  await field(page).click();
  await page.keyboard.type(d.first.skus[0].barcode);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`#/stock/products/${d.first.product_id}\\?sku=`));
  await expect(field(page)).not.toBeFocused();
  // После поиска сканер снова работает по всему экрану.
  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  await scanCode(page, d.first.skus[0].barcode);
  await expect(page).toHaveURL(new RegExp(`#/stock/products/${d.first.product_id}\\?sku=`));

  await field(page).fill("Марина");
  await group(page, "Сотрудники").getByRole("option", { name: /Марина/ }).first().click();
  await expect(page).toHaveURL(/#\/staff\/employees\/[0-9a-f-]{36}$/);

  await field(page).fill("числа и округление");
  await group(page, "Разделы и настройки").getByRole("option", { name: /Числа и округление/ }).click();
  await expect(page).toHaveURL(/#\/settings\/company$/);

  await field(page).fill("ъъъ нет такого");
  await expect(page.getByRole("status").filter({ hasText: "По запросу «ъъъ нет такого» ничего не найдено" })).toBeVisible();
  await field(page).fill("");
  // Штрихкода в последних запросах нет; выбранный запрос ищется снова.
  const recent = group(page, "Последние запросы");
  await expect(recent.getByRole("option").first()).toContainText("числа и округление");
  await expect(recent.getByText(d.first.skus[0].barcode)).toHaveCount(0);
  await recent.getByRole("option", { name: "Марина" }).click();
  await expect(group(page, "Сотрудники").getByRole("option", { name: /Марина/ }).first()).toBeVisible();
  await field(page).press("Escape");
  await expect(results(page)).toHaveCount(0);
});

test("423: узкое окно — лупа, поле во всю полосу; в кассе поиска нет", async ({ page }) => {
  await enter(page);
  for (const width of [960, 760, 640]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(field(page)).toBeHidden();
    await page.getByRole("button", { name: "Открыть поиск" }).click();
    await expect(field(page)).toBeFocused();
    await field(page).fill("склад");
    await expect(group(page, "Разделы и настройки").getByRole("option").first()).toBeVisible();
    const box = await results(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= width, `${width}: результаты за краем окна`).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width}: переполнение`).toBe(true);
    await field(page).press("Escape");
    await expect(field(page)).toBeHidden();
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("link", { name: "Касса", exact: true }).click();
  await expect(page).toHaveURL(/#\/pos/);
  await expect(field(page)).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(results(page)).toHaveCount(0);
});
