import { expect, test, type Page } from "@playwright/test";
import { actions, closeShift, confirmPin, docStep, login, opener, pickPerson, readSeed, register, tile, watch } from "./helpers";

// Замечания проверки b1.21 на телефонах (1102–1136).
test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;
const last = () => page.getByRole("dialog").last();

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Замечания b1.21");
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

/** Поля и кнопки внутри — в ширине экрана. */
async function inside(sel: string) {
  const far = await page.locator(sel).first().evaluate((box) => Math.max(...[...box.querySelectorAll("input, button")].map((e) => e.getBoundingClientRect().right)) - window.innerWidth);
  expect(far).toBeLessThanOrEqual(0);
}

test("1103: свой PIN-код — четвёртая цифра ведёт в следующее поле, «Сохранить» на экране", async () => {
  await page.route("**/api/v1/auth/me", async (route) => route.fulfill({ json: { ...((await (await route.fetch()).json()) as object), must_change_pin: true } }));
  await pickPerson(page, /^.*Дарья/);
  for (const d of readSeed().pin) await page.getByRole("button", { name: `Цифра ${d}`, exact: true }).click();
  await expect(page.getByRole("heading", { name: /^Задайте свой PIN.код$/ })).toBeVisible();
  const fields = page.locator(".uk-pin-input button");
  await fields.first().click();
  const pad = page.locator(".uk-pinpad");
  await expect(pad).toHaveCount(1);
  for (const d of "7391") await pad.getByRole("button", { name: d, exact: true }).click();
  await expect(fields.first()).toHaveAttribute("data-entered", "4");
  await expect(fields.nth(1)).toBeFocused();
  await inside(".uk-form-card");
  await page.unroute("**/api/v1/auth/me");
  await page.getByRole("button", { name: "Сменить сотрудника" }).click();
  await login(page);
});

test("1102, 1106: «Добавить товар» — количество и новая цена на экране", async () => {
  for (const [list, name, box] of [
    ["writeoffs", "Новое списание", ".uk-szt"],
    ["revaluations", "Новая переоценка", ".uk-rv-price"],
  ] as const) {
    await open(`#/stock/${list}`);
    await page.getByRole("button", { name, exact: true }).click();
    await docStep(page, "Товары").click();
    await actions(page).getByRole("button", { name: "Добавить товар" }).click();
    await page.getByRole("combobox").first().fill("туфли");
    await page.getByRole("option").first().click();
    await expect(page.locator(box)).toBeVisible();
    await inside(box);
    if (list === "writeoffs") {
      // Вся таблица — в ширине экрана, сдвигать нечего.
      expect(await page.locator(".uk-szt-wrap").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    }
    await page.goBack();
  }
});

test("1105, 1125: сообщение называет то, что добавили; телефон поставщика виден целиком", async () => {
  await open("#/partners/suppliers?new=1");
  // Android и iPhone проверяются на одной базе, а второй поставщик с тем же названием не добавится.
  const name = `Пробный поставщик ${Date.now() % 100000}`;
  await page.getByLabel("Название").first().fill(`ТОО «${name} с длинным названием»`);
  await page.getByLabel("Телефон").first().fill("7011234567");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Поставщик добавлен")).toBeVisible();
  await open("#/partners/suppliers");
  const sub = page.locator(".m-row", { hasText: name }).locator(".m-row__b > span").first();
  await expect(sub).toContainText("+7 701 123 45 67");
  expect(await sub.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
});

test("1107: неверный PIN-код — цифры набираются снова без касания", async () => {
  await open("#/stock/writeoffs");
  await page.locator(".m-row", { hasText: /Проведен[ао]/ }).last().click();
  await actions(page).getByRole("button", { name: /Отменить проведение/ }).click();
  const why = last().getByLabel(/^Причина/);
  await why.first().click();
  await page.getByRole("listbox").last().getByRole("option").nth(1).click();
  const pin = last().getByRole("button", { name: /^PIN.код$/ });
  await confirmPin(page, "9999");
  await last().locator("button[type=submit]").click();
  await expect(last().getByRole("alert")).not.toBeEmpty();
  await expect(pin).toBeFocused();
  await expect(pin).toHaveAttribute("data-entered", "0");
  errors.splice(0); // Отказ сервера (неверный PIN-код) — ожидаемый.
  await page.keyboard.press("Escape");
});

test("1113: бейдж для подтверждения считывает камера телефона", async () => {
  await open("#/settings/phone");
  await page.getByRole("button", { name: "Отключить телефон от магазина" }).click();
  let sent: { by?: string; code?: string } = {};
  await page.route("**/api/v1/auth/**unlink**", (route) => {
    sent = (route.request().postDataJSON() as { confirmation?: typeof sent }).confirmation ?? (route.request().postDataJSON() as typeof sent);
    return route.fulfill({ status: 403, json: { code: "forbidden", message: "Отказ для проверки" } });
  });
  await last().getByRole("button", { name: "Сканировать бейдж" }).click();
  const camera = page.getByRole("dialog", { name: /бейдж/ });
  await camera.getByLabel("Штрихкод").fill("B-ПРОБА");
  await camera.getByRole("button", { name: "Найти" }).click();
  await expect(camera).toHaveCount(0);
  await expect(page.getByText("Отказ для проверки")).toBeVisible();
  expect(sent.by).toBe("badge");
  errors.splice(0);
  await page.goBack();
});

test("1104, 1109: отложенный чек и история смены — без сдвига вбок", async () => {
  await open("#/pos");
  const shift = page.getByRole("dialog", { name: "Открытие смены" });
  if (await shift.waitFor({ timeout: 5000 }).then(() => true, () => false)) {
    await shift.getByRole("button", { name: "Открыть смену" }).click();
  }
  await expect(page.locator(".m-till").getByText(/^Смена № [^·]+$/)).toBeVisible();
  await page.getByRole("searchbox").fill("кож");
  await page.locator(".m-sizes button", { has: page.locator("small", { hasText: /^[1-9]/ }) }).first().click();
  await page.getByRole("button", { name: /^Отложенные/ }).click();
  await last().getByRole("button", { name: /Отложить/ }).click();
  await expect(page.locator(".m-item")).toHaveCount(0);
  await page.getByRole("button", { name: /^Отложенные/ }).click();
  await expect(page.locator(".uk-rmk__item-box")).toBeVisible();
  await inside(".uk-rmk__item-box");
  await last().getByRole("button", { name: "Продолжить" }).click();
  await expect(page.locator(".m-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Оплатить" }).click();
  await last().getByRole("radio", { name: "Карта" }).click();
  await last().getByRole("button", { name: "Провести оплату" }).click();
  await last().getByRole("button", { name: "Готово" }).click();
  await page.locator(".m-pos .m-chips").getByRole("button", { name: "История" }).click();
  const row = last().locator(".uk-prow").first();
  await expect(row.locator(".uk-prow__value")).toContainText("₸");
  await expect(last().locator("table")).toHaveCount(0);
  // Открытая смена держала бы сотрудника на этом устройстве, и другие проверки не смогли бы продавать.
  await last().getByRole("button", { name: "Закрыть" }).click();
  await closeShift(page);
});

test("1110, 1421: у роли без «Настроек» «Уведомления» и «Этот телефон» есть в «Моём профиле»", async () => {
  await page.route("**/api/v1/auth/me", async (route) => {
    const me = (await (await route.fetch()).json()) as { menu: { section: string }[] };
    await route.fulfill({ json: { ...me, menu: me.menu.filter((m) => m.section !== "settings") } });
  });
  await open("#/home");
  await page.reload();
  await login(page);
  await tile(page, "Персонал");
  await page.getByRole("navigation", { name: "Персонал" }).getByRole("button", { name: "Мой профиль" }).click();
  const scroll = page.locator(".m-scroll");
  await scroll.getByRole("button", { name: "Уведомления", exact: true }).click();
  await expect(page).toHaveURL(/#\/settings\/notify$/);
  await expect(page.getByText("Мои уведомления", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Назад" }).first().click();
  await scroll.getByRole("button", { name: "Этот телефон" }).click();
  await expect(page.getByText("Версия")).toBeVisible();
  await page.unroute("**/api/v1/auth/me");
});

test("1118: казахские буквы бывают жирными, как остальные", async () => {
  const w = await page.evaluate(async () => {
    const wide = async (weight: number, t: string) => {
      await document.fonts.load(`${weight} 40px Inter`, t);
      const c = document.createElement("canvas").getContext("2d");
      if (!c) return 0;
      c.font = `${weight} 40px Inter`;
      return c.measureText(t).width;
    };
    return [await wide(400, "ҚқҒғ₸"), await wide(700, "ҚқҒғ₸")];
  });
  expect(w[1]).toBeGreaterThan((w[0] ?? 0) + 2);
});

test("1119: «Новая инвентаризация» — лист снизу, как остальные окна", async () => {
  await page.reload();
  await login(page);
  await open("#/stock/inventory?new=1");
  const size = page.viewportSize();
  // Лист выезжает снизу — ждём, пока встанет.
  await expect
    .poll(async () => {
      const box = await last().boundingBox();
      return Math.abs((box?.y ?? 0) + (box?.height ?? 0) - (size?.height ?? 0)) <= 1 && box?.width === size?.width;
    })
    .toBe(true);
});

test("1139: связь прервалась и вернулась — документ остаётся на своём шаге", async () => {
  await open("#/stock/writeoffs");
  await page.getByRole("button", { name: "Новое списание" }).click();
  await docStep(page, "Товары").click();
  await page.evaluate(() => {
    const w = window as unknown as { back: number };
    w.back = 0;
    window.addEventListener("retail:online", () => (w.back += 1));
  });
  const ask = () => page.evaluate(() => window.dispatchEvent(new Event("retail:changed")));
  await page.route("**/api/v1/**", (r) => r.abort());
  const lost = page.waitForEvent("requestfailed");
  await ask();
  await lost;
  await page.unroute("**/api/v1/**");
  await ask();
  await expect.poll(() => page.evaluate(() => (window as unknown as { back: number }).back)).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  await expect(docStep(page, "Товары")).toHaveAttribute("aria-current", "step");
  // Пустой черновик удаляется, когда с него уходят: иначе «+» на другом телефоне открыл бы его только для просмотра.
  const dropped = page.waitForResponse((r) => r.url().includes("/delete"));
  await open("#/stock/writeoffs");
  await dropped;
  errors.splice(0);
});

test("1140: набирали в поле и сразу нажали кнопку — пришедшее уведомление не перехватывает нажатие", async () => {
  await page.reload();
  await login(page);
  await open("#/stock/writeoffs");
  const news = page.waitForRequest((r) => /notifications\?.*news=true/.test(r.url()));
  await page.getByRole("button", { name: "Новое списание" }).click();
  const { authorization } = await (await news).allHeaders();
  const comment = page.getByRole("textbox", { name: "Комментарий" });
  await comment.fill("с телефона");
  const title = `Принтер кассы ${Date.now()}`;
  const events = (await news).url().replace(/notifications\?.*/, "client-events");
  expect((await page.request.post(events, { headers: { authorization }, data: { event: "system.printer", title, sub: "" } })).status()).toBe(204);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const toast = page.locator(".m-toast[data-news]");
  await expect(toast).toHaveText(title);
  await expect(toast).toBeHidden();
  // Кнопка — там, где уведомление появилось бы без поиска места: 136 px от низа экрана.
  const next = docStep(page, "Товары");
  const size = page.viewportSize();
  const at = await next.boundingBox();
  if (!size || !at) throw new Error("кнопки нет на экране");
  await page.setViewportSize({ width: size.width, height: Math.round(at.y + at.height / 2 + 160) });
  await next.click();
  await expect(page.getByText("Товаров пока нет")).toBeVisible();
  await expect(toast).toBeVisible();
  await page.setViewportSize(size);
  const dropped = page.waitForResponse((r) => r.url().includes("/delete"));
  await open("#/stock/writeoffs");
  await dropped;
});

test("1150: причина своими словами, потом круглые цифры — клавиатура телефона закрывается", async () => {
  await open("#/stock/writeoffs");
  await page.locator(".m-row", { hasText: /Проведен[ао]/ }).last().click();
  await actions(page).getByRole("button", { name: /Отменить проведение/ }).click();
  await last().getByLabel(/^Причина/).first().click();
  await page.getByRole("option", { name: "Другое" }).click();
  const own = last().getByRole("textbox");
  await own.click();
  await page.keyboard.type("Проба");
  const pad = last().locator(".uk-pinpad");
  const size = page.viewportSize() ?? { width: 390, height: 700 };
  // Клавиатура телефона: видимая часть экрана ниже — цифр над ней нет, поле на месте.
  await page.setViewportSize({ width: size.width, height: size.height - 260 });
  await expect(pad).toBeHidden();
  await expect(own).toBeInViewport();
  // «Далее» на клавиатуре — к PIN-коду: клавиатура закрывается, цифры возвращаются.
  await page.keyboard.press("Enter");
  await expect(last().getByRole("button", { name: /^PIN.код$/ })).toBeFocused();
  await page.setViewportSize(size);
  await expect(pad).toBeVisible();
  await own.click();
  await pad.getByRole("button", { name: "9", exact: true }).click();
  await expect(own).not.toBeFocused();
  await expect(last().getByRole("button", { name: /^PIN.код$/ })).toHaveAttribute("data-entered", "1");
  await page.keyboard.press("Escape");
});

test("1357, 1401: сообщение светлое; открытое после него окно его убирает, фон страницы — в цвет темы", async () => {
  await open("#/stock/receipts");
  await page.evaluate(() => {
    const line = document.createElement("div");
    line.className = "m-toast";
    line.setAttribute("role", "status");
    line.textContent = "Смена № 4-1 закрыта";
    document.querySelector(".m-app")?.after(line);
  });
  const line = page.locator(".m-toast", { hasText: "Смена № 4-1 закрыта" });
  await expect(line).toBeVisible();
  // Светлее кнопок, надпись читается; полоса с часами берёт цвет из фона страницы.
  const colors = await line.evaluate((el) => {
    const root = document.documentElement;
    const of = (name: string) => {
      const i = document.createElement("i");
      i.style.color = `var(${name})`;
      document.body.append(i);
      const c = getComputedStyle(i).color;
      i.remove();
      return c;
    };
    return [getComputedStyle(el).backgroundColor === of("--accent-soft"), getComputedStyle(root).backgroundColor === of("--ground")];
  });
  expect(colors).toEqual([true, true]);
  await page.getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Добавить" })).toBeVisible();
  await expect(line).toBeHidden();
  await page.getByRole("dialog", { name: "Добавить" }).getByRole("button", { name: "Закрыть" }).click();
  await expect(line).toBeVisible();
  await line.evaluate((el) => el.remove());
});
