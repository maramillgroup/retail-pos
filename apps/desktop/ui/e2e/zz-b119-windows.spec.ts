import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, closeShift, pick, receiveShoe, resetViews, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания к b1.18 (проверка на Windows 26.12.2026): 801–812. Проверки действиями (ADR-0030); товар — свой. */
const seed = readSeed();
const NAME = "Монки проверочные";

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

/** Масштаб 115 % — как «Мой профиль › Внешний вид» (только на это окно, без сохранения). */
const scale = (page: Page, on: boolean) =>
  page.evaluate((x) => {
    if (x) document.documentElement.dataset.scale = "115";
    else delete document.documentElement.dataset.scale;
    window.dispatchEvent(new Event("resize"));
  }, on);

/** Элемент виден целиком: в каждом углу и посередине — он сам, а не то, что поверх него. */
async function wholly(l: Locator) {
  await expect
    .poll(() =>
      l.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const at: [number, number][] = [
          [r.left + 3, r.top + 3],
          [r.right - 3, r.top + 3],
          [r.left + r.width / 2, r.top + r.height / 2],
          [r.left + 3, r.bottom - 3],
          [r.right - 3, r.bottom - 3],
        ];
        return at.every(([x, y]) => {
          const top = document.elementFromPoint(x, y);
          return top !== null && (el.contains(top) || top.contains(el));
        });
      }),
    )
    .toBe(true);
}

/** Принять три пары товара; размер — его код в учёте. */
async function skuOf(call: Awaited<ReturnType<typeof apiAs>>, name: string, size: string, article: string) {
  await receiveShoe(call, name, size, article);
  const found = await call<{ name: string; skus: { sku_id: string }[] }[]>("GET", `/stock/products?q=${encodeURIComponent(article)}`);
  const sku = found.find((p) => p.name === name)?.skus[0]?.sku_id;
  if (!sku) throw new Error(`нет товара ${name}`);
  return sku;
}

const LISTS: [string, string][] = [
  ["#/stock/receipts", "Приёмки"],
  ["#/stock/writeoffs", "Списания"],
  ["#/stock/revaluations", "Переоценки"],
  ["#/stock/products", "Товары"],
  ["#/stock/suppliers", "Поставщики"],
  ["#/sales/checks", "Чеки"],
  ["#/money/shifts", "Смены"],
  ["#/staff", "Сотрудники"],
];

test("805: при тексте 115 % в списках те же столбцы, что и при 100 % в окне той же вместимости", async ({ page }) => {
  await enter(page);
  const heads = async (hash: string, name: string) => {
    await go(page, "#/home");
    await go(page, hash);
    const table = page.getByRole("table", { name, exact: true });
    // Список без строк — «Пока пусто» вместо таблицы.
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(400);
    return (await table.locator("thead th").allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  };
  const got: Record<string, string[]> = {};
  const want: Record<string, string[]> = {};
  await page.setViewportSize({ width: 1366, height: 768 });
  await scale(page, true);
  for (const [hash, name] of LISTS) got[name] = await heads(hash, name);
  await scale(page, false);
  await page.setViewportSize({ width: 1188, height: 668 });
  for (const [hash, name] of LISTS) want[name] = await heads(hash, name);
  expect(got).toEqual(want);
  for (const h of ["Дата", "Поставщик", "Сумма закупа"]) expect(got["Приёмки"]).toContain(h);
});

test("801: «Изменения не сохранены» — «Продолжить правку» и «Не сохранять»", async ({ page }) => {
  await enter(page);
  await go(page, "#/stock/suppliers");
  await page.getByRole("table", { name: "Поставщики" }).getByRole("row").nth(1).click();
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const field = page.getByLabel("Контактное лицо");
  await field.fill("Проверка правки");
  await page.getByRole("button", { name: "Отмена", exact: true }).click();
  const ask = page.getByRole("alertdialog").or(page.getByRole("dialog", { name: "Изменения не сохранены" }));
  await expect(ask.getByRole("button", { name: "Отмена", exact: true })).toHaveCount(0);
  await ask.getByRole("button", { name: "Продолжить правку" }).click();
  await expect(field).toHaveValue("Проверка правки");
  await page.getByRole("button", { name: "Отмена", exact: true }).click();
  await ask.getByRole("button", { name: "Не сохранять" }).click();
  await expect(page.getByRole("button", { name: "Изменить", exact: true })).toBeVisible();
});

test("809: «Главная» — ссылка «Все уведомления» видна при любой ширине", async ({ page }) => {
  await enter(page);
  const block = page.locator(".uk-nt-home");
  for (const width of [1000, 1060, 1120, 1180, 1240, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const cut = await block.evaluate((card) => (card.querySelector(".uk-nt-home__all")?.getBoundingClientRect().right ?? Infinity) - card.getBoundingClientRect().right);
    expect(cut, `ширина ${width}`).toBeLessThanOrEqual(0);
  }
});

test("810: переоценка — значок изменения цены помещается в столбец", async ({ page }) => {
  const call = await enter(page);
  const article = `ZR-${Date.now() % 1_000_000}`;
  const sku = await skuOf(call, `${NAME} ${article}`, "38", article);
  const doc = await call<{ id: string }>("POST", "/stock/revaluations", { doc_date: new Date().toLocaleDateString("sv-SE"), lines: [{ sku_id: sku, qty: 3, new_price: 666_700 }] });
  await page.setViewportSize({ width: 1366, height: 768 });
  await go(page, `#/stock/revaluations/${doc.id}`);
  const pill = page.locator(".uk-table .uk-pill", { hasText: "%" }).first();
  await expect(pill).toContainText("66,67");
  expect(await pill.evaluate((el) => (el.parentElement ? el.parentElement.scrollWidth - el.parentElement.clientWidth : Infinity))).toBeLessThanOrEqual(0);
  await call("POST", `/stock/revaluations/${doc.id}/delete`);
});

test("811: сборка заказа — скан отмечает коробку, чужая — ошибка, заказ остаётся на экране", async ({ page }) => {
  const call = await enter(page);
  const article = `ZO-${Date.now() % 1_000_000}`;
  const mine = await skuOf(call, `${NAME} ${article}`, "38", article);
  const other = await skuOf(call, `${NAME} ${article} другие`, "38", `${article}-2`);
  const { order } = await call<{ order: { id: string } }>("POST", "/sales/orders", {
    id: crypto.randomUUID(),
    channel: "phone",
    contact_name: "Айжан",
    contact_phone: "+77015551811",
    delivery: "pickup",
    address: null,
    comment: null,
    paid: false,
    lines: [{ sku_id: mine, qty: 1 }],
    version: null,
  });
  const code = async (sku: string) => (await call<{ barcode: string }[]>("GET", `/stock/labels?skus=${sku}`))[0].barcode;
  await go(page, `#/sales/orders/${order.id}`);
  await page.getByRole("button", { name: "Начать сборку" }).click();
  await expect(page.getByText("0 из 1").first()).toBeVisible();
  await scanCode(page, await code(other));
  await expect(page.locator(".uk-banner--error")).toBeVisible();
  await expect(page.getByText("0 из 1").first()).toBeVisible();
  await scanCode(page, await code(mine));
  await expect(page.getByText("1 из 1").first()).toBeVisible();
  expect(await page.evaluate(() => window.location.hash)).toBe(`#/sales/orders/${order.id}`);
  // Следующим проверкам нужен список без заказов в работе.
  const { reasons } = await call<{ reasons: { id: string; name: string; operation: string }[] }>("GET", "/catalog/references");
  await call("POST", `/sales/orders/${order.id}/cancel`, { reason_id: reasons.find((r) => r.operation === "order_cancel" && r.name.toLowerCase() !== "другое")?.id, text: null });
});

test("804: путь вверху — слова не накладываются, стрелки видны", async ({ page }) => {
  await enter(page);
  await go(page, "#/stock/products");
  await page.getByRole("table", { name: "Товары", exact: true }).getByRole("row").nth(1).click();
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const parts = page.getByRole("navigation", { name: "Где вы" }).locator(".uk-crumbs__part");
  await expect(parts).toHaveCount(4);
  const bad = () =>
    parts.evaluateAll((els) => {
      const out: string[] = [];
      let end = -Infinity;
      for (const el of els) {
        if (getComputedStyle(el).display === "none") continue;
        const sep = el.querySelector(".uk-crumbs__sep");
        const word = el.lastElementChild as HTMLElement;
        const [s, w] = [sep?.getBoundingClientRect(), word.getBoundingClientRect()];
        const nav = (el.parentElement as HTMLElement).getBoundingClientRect();
        if (s && s.width > 0 && (s.left < end - 1 || s.right > nav.right + 1)) out.push(`стрелка перед «${word.textContent}»`);
        if (w.left < end - 1 || w.right > nav.right + 1 || w.width < 20) out.push(`«${word.textContent}»`);
        // Длинное слово сокращается «…», а не выходит за своё место.
        if (word.scrollWidth > word.clientWidth + 1 && getComputedStyle(word).textOverflow !== "ellipsis") out.push(`«${word.textContent}» без «…»`);
        end = w.right;
      }
      return out;
    });
  for (const width of [1366, 1188, 1107, 960, 820]) {
    await page.setViewportSize({ width, height: 700 });
    await expect.poll(bad, `${width} px`).toEqual([]);
  }
});

test("803: открытие смены в невысоком окне — сумма размена видна вместе с кнопкой", async ({ page }) => {
  await enter(page);
  await page.setViewportSize({ width: 1093, height: 582 });
  await go(page, "#/pos");
  const open = page.getByRole("dialog", { name: "Открытие смены" });
  await wholly(open.getByLabel("Наличные в кассе на начало"));
  await wholly(open.getByRole("button", { name: "Открыть смену" }));
});

test("802, 806, 807: продавец в маленьком окне, ошибка уходит с чеком, второй на смене — выбрать заново", async ({ page }) => {
  const call = await enter(page);
  await receiveShoe(call, NAME, "37", `ZW-${Date.now() % 1_000_000}`);
  await call("POST", "/pos/shifts/open", { cash_start: 0 });
  await go(page, "#/pos");
  const seller = page.getByRole("button", { name: "Продавец", exact: true });
  const error = page.getByText("Выберите продавца");
  const add = async () => {
    await page.getByLabel("Сканер или поиск товара").fill(NAME);
    await page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: new RegExp(`^${NAME}`) }).first().click();
    await expect(page.locator(".uk-rmk__pay")).toBeEnabled();
  };
  const crew = page.getByRole("dialog", { name: "Состав смены" });
  const joins = async (who: string) => {
    await page.locator(".uk-rmk__bar").getByRole("button", { name: "Состав смены" }).click();
    await expect(crew).toBeVisible();
    await scanCode(page, seed.users[who].badge);
    await expect(crew.locator(".uk-rmk__staff", { hasText: who })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(crew).toHaveCount(0);
  };
  await add();
  // 807: одна на смене — продавец выбран программой; вышла вторая — выбор снят.
  await expect(seller).toContainText("Дарья");
  await joins("Татьяна");
  await expect(seller).toContainText("не выбран");

  // 802: ошибка и поле видны целиком и там, где места мало.
  for (const [width, height, big] of [[1107, 618, false], [1093, 582, false], [1107, 618, true], [656, 700, false]] as const) {
    await page.setViewportSize({ width, height });
    await scale(page, big);
    await page.locator(".uk-rmk__pay").click();
    await wholly(seller);
    await wholly(error);
  }
  await scale(page, false);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 806: товар убрали — ошибка ушла вместе с чеком.
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Убрать/ }).click();
  await expect(error).toHaveCount(0);

  // 807: выбранного человеком программа не снимает.
  await add();
  await pick(page, "Продавец", /^Дарья/);
  await joins("Марина");
  await expect(seller).toContainText("Дарья");
  await page.getByRole("table", { name: "Чек" }).getByRole("button", { name: /^Убрать/ }).click();
  await closeShift(page);
});
