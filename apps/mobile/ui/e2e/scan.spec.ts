import { expect, test, type Page } from "@playwright/test";
import { closeShift, fakeCamera, fits, login, opener, readSeed, register, watch } from "./helpers";

/**
 * Коды во всех полях, где их сканируют и набирают: товар, артикул, метка и код места, чек, неизвестный. Артикул и место —
 * с маленькой и большой буквы, в русской и английской раскладке.
 */
test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;

const ARTICLE = ["D-101", "d-101", "В-101", "в-101", "d101"];
const GOODS = "Ботильоны замша";
/** Место зоны S: русская «с» — та же, что латинская, поэтому буква выбрана без двойника. */
const PLACE = ["S1", "s1", "Ы1", "ы1"];
const LABEL = ["LS1", "ls1", "ДЫ1", "ды1"];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Телефон для кодов");
  await login(page);
  // Место для товара «D-101»; второй браузер берёт то, что создал первый: база у них одна.
  await open("#/stock/places");
  await page.getByRole("button", { name: "Поиск" }).click();
  await page.getByRole("searchbox").fill("S1");
  await expect(page.locator(".m-loading")).toHaveCount(0);
  await page.waitForTimeout(800);
  const made = await page.locator(".m-rows .m-row", { hasText: "S1" }).count();
  await open("#/home");
  if (made) return;
  await open("#/stock/places?new=rack");
  await expect(page.getByRole("textbox", { name: "Стеллаж" })).toBeVisible();
  const zone = page.getByRole("button", { name: "Зона", exact: true });
  if (await zone.count()) {
    await zone.click();
    await page.getByRole("option", { name: /Новая зона/ }).click();
  }
  await page.getByRole("textbox", { name: "Буква зоны" }).fill("S");
  await page.getByRole("textbox", { name: "Название зоны" }).fill("Скан");
  await page.getByRole("textbox", { name: "Стеллаж" }).fill("1");
  await page.getByRole("textbox", { name: "Полок" }).fill("0");
  await page.getByRole("checkbox", { name: "Сразу напечатать метки" }).uncheck();
  await page.getByRole("button", { name: /^Создать места/ }).click();
  await expect(page.getByRole("button", { name: /^Создать места/ })).toHaveCount(0);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("места: код и метка в любой раскладке", async () => {
  await open("#/stock/places");
  await page.getByRole("button", { name: "Поиск" }).click();
  for (const code of [...PLACE, ...LABEL]) {
    await page.getByRole("searchbox").fill(code);
    await expect(page.locator(".m-rows .m-row"), code).toHaveCount(1);
    await expect(page.locator(".m-rows .m-row"), code).toContainText("S1");
  }
});

test("товары, поиск и касса: артикул в любой раскладке", async () => {
  await open("#/stock/products");
  await page.getByRole("button", { name: "Поиск" }).click();
  for (const code of ARTICLE) {
    await page.getByRole("searchbox").fill(code);
    await expect(page.locator(".m-rows .m-row"), code).toHaveCount(1);
    await expect(page.locator(".m-rows .m-row"), code).toContainText(GOODS);
  }
  await open("#/pos");
  const start = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(start.or(page.getByText(/^Смена № .+ · на связи$/)).first()).toBeVisible();
  if (await start.count()) {
    await start.getByLabel("Наличные в кассе на начало (размен)").fill("10000");
    await start.getByRole("button", { name: "Открыть смену" }).click();
    await expect(start).toHaveCount(0);
  }
  for (const code of ARTICLE) {
    await page.getByRole("searchbox").fill(code);
    await expect(page.getByRole("region", { name: new RegExp(GOODS) }), code).toHaveCount(1);
  }
});

test("касса: метка места — не товар, товары с места не показываются", async () => {
  const field = page.getByRole("searchbox");
  for (const code of LABEL) {
    await field.fill(code);
    await expect(page.getByText("LS1 — это метка места хранения, а не штрихкод товара"), code).toBeVisible();
    await field.press("Enter");
    await expect(page.getByRole("alert"), code).toHaveText("LS1 — это метка места хранения, а не штрихкод товара");
    await expect(page.locator(".m-sizes"), code).toHaveCount(0);
  }
  await field.fill("4870000000001");
  await field.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("Штрихкод 4870000000001 не найден");
  await field.fill("");
  await closeShift(page);
});

test("новый заказ: камера из шапки, название товара в строке не сжато", async () => {
  await open("#/sales/orders?new=1");
  await page.getByRole("button", { name: "Сканировать", exact: true }).click();
  const cam = page.locator(".m-cam");
  for (const [code, says] of [
    ["2000000000015", `${GOODS}, чёрные, 36 × 1`],
    ["дs1", "LS1 — это метка места хранения"],
    ["2000000000015", "36 × 2"],
  ] as const) {
    await cam.getByLabel("Штрихкод", { exact: true }).fill(code);
    await page.keyboard.press("Enter");
    await expect(cam, code).toContainText(says);
  }
  await cam.getByRole("button", { name: "Готово", exact: true }).click();
  const name = page.locator(".uk-ord-lines b");
  await expect(name).toHaveText(`${GOODS}, чёрные, 36`);
  expect((await name.boundingBox())?.height).toBeLessThan(30);
  await fits(page, "новый заказ");
});

test("вход: бейдж с маленькой буквы, как и с большой", async () => {
  await open("#/home");
  await page.reload();
  await expect(page.getByRole("group", { name: "Сотрудник" })).toBeVisible();
  const scan = page.getByRole("button", { name: "Отсканируйте свой бейдж" });
  test.skip(!(await scan.count()), "на этом телефоне вместо бейджа Face ID");
  await scan.click();
  await page.locator(".m-cam").getByLabel("Штрихкод", { exact: true }).fill(readSeed().badge.toLowerCase());
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();
});

test("крестик камеры: закрывает её везде, камера выключается (замечание 902)", async () => {
  await fakeCamera(page, "", true);
  await page.evaluate(() => {
    const w = window as unknown as { cameras: MediaStreamTrack[] };
    w.cameras = [];
    const open = MediaDevices.prototype.getUserMedia;
    MediaDevices.prototype.getUserMedia = async function (this: MediaDevices, ...a) {
      const canvas = document.createElement("canvas");
      canvas.getContext("2d");
      const s = await open.apply(this, a);
      for (const t of canvas.captureStream().getTracks()) s.addTrack(t);
      w.cameras.push(...s.getTracks());
      return s;
    };
  });
  const cam = page.locator(".m-cam");
  const off = () => page.evaluate(() => (window as unknown as { cameras: MediaStreamTrack[] }).cameras.map((t) => t.readyState).filter((s) => s !== "ended").length);
  const scan = page.getByRole("button", { name: "Сканировать", exact: true }).first();
  // Списки: крестиком и кнопкой «Назад» телефона.
  for (const hash of ["#/stock/products", "#/stock/receipts", "#/stock/places", "#/sales/checks", "#/sales/orders"]) {
    for (const how of ["крестик", "назад"]) {
      await open(hash);
      await scan.click();
      await expect(page.locator(".m-cam__frame"), hash).toBeVisible();
      if (how === "крестик") await cam.getByRole("button", { name: "Закрыть" }).click();
      else await page.goBack();
      await expect(cam, `${hash}, ${how}`).toHaveCount(0);
      expect(new URL(page.url()).hash, how).toBe(hash);
      expect(await off(), hash).toBe(0);
    }
  }
  // Карточка товара.
  await open("#/stock/products");
  await page.locator(".m-rows .m-row").first().click();
  await expect(page).toHaveURL(/products\/.+/);
  const at = page.url();
  await scan.click();
  await expect(page.locator(".m-cam__frame")).toBeVisible();
  await cam.getByRole("button", { name: "Закрыть" }).click();
  await expect(cam).toHaveCount(0);
  expect(page.url()).toBe(at);
  // Форма; крестик в кассе и в документе — в till.spec и docs.spec.
  for (const hash of ["#/sales/orders?new=1"]) {
    await open(hash);
    await scan.click();
    await expect(page.locator(".m-cam__frame"), hash).toBeVisible();
    await cam.getByRole("button", { name: "Закрыть" }).click();
    await expect(cam, hash).toHaveCount(0);
    expect(await off(), hash).toBe(0);
  }
});
