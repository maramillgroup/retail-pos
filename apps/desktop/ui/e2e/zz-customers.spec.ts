import { expect, test, type Page } from "@playwright/test";
import { apiAs, closeShift, docMenu, openSetting, pick, pickSetting, resetViews, saving, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Покупатели (ADR-0066): регистрация со своего телефона, список и карточка, плашка в кассе, новый текст правил, удаление. */
const seed = readSeed();
const badge = seed.users["Дарья"].badge;
// Номер, которого в базе ещё нет, — тест можно повторить на той же базе.
const tail = String(1000 + (Date.now() % 9000));
const last = `Проверкина${tail}`;

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, badge);
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const today = () => new Date().toISOString().slice(0, 10);

/** Свой товар, чтобы не менять остатки для других тестов: проведённая приёмка: 37 × 2, 38 × 3, закупка 10 000 ₸, продажа 24 000 ₸. */
async function goods(call: Awaited<ReturnType<typeof apiAs>>) {
  const article = `CUST-${tail}`;
  const name = `Туфли ${article}`;
  const refs = await call<{ categories: { id: string; name: string }[]; size_scales: ({ id: string; name: string } & { values: { id: string; label: string }[] })[] }>("GET", "/catalog/references");
  const values = refs.size_scales.find((s) => s.name === "Обувь RU")?.values ?? [];
  const size = (label: string) => values.find((v) => v.label === label)?.id;
  const doc = await call<{ id: string; version: number }>("POST", "/stock/receipts", { doc_date: today(), lines: [] });
  await call("POST", `/stock/receipts/${doc.id}/products`, {
    version: doc.version,
    name,
    article,
    category_id: refs.categories.find((c) => c.name === "Обувь")?.id,
    type_name: "Туфли",
    gender: "female",
    season: "demi",
    unit_cost: 1_000_000,
    sale_price: 2_400_000,
    sizes: [
      { size_value_id: size("37"), qty: 2 },
      { size_value_id: size("38"), qty: 3 },
    ],
  });
  await call("POST", `/stock/receipts/${doc.id}/post`, { confirmation: { by: "pin", pin: "4821", user_id: null } });
  return name;
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

/** Телефон покупателя: своё окно шириной 390, без сеанса программы. */
async function phonePage(page: Page, url: string) {
  const context = await page.context().browser()?.newContext({ viewport: { width: 390, height: 844 }, locale: "ru-RU" });
  if (!context) throw new Error("нет браузера");
  const phone = await context.newPage();
  await phone.goto(url);
  return phone;
}

test("«Настройки › Покупатели»: черновик правил открывает регистрацию; анкета, срок хранения и сообщение сохраняются, ссылка в сообщении обязательна", async ({ page }) => {
  await enter(page);
  await go(page, "#/settings/customers");
  // Пока правила не сохранены, регистрация закрыта (на повторном прогоне той же базы она уже открыта).
  const rules = await openSetting(page, "Правила программы");
  const publish = rules.getByRole("button", { name: "Сохранить и открыть регистрацию" });
  await expect(publish.or(rules.getByRole("button", { name: "Сохранить правила" }))).toBeVisible();
  if (await publish.isVisible()) {
    await expect(await openSetting(page, "Табличка с QR-кодом")).toContainText("Доступно после сохранения правил");
    await saving(page, () => publish.click());
  }
  await openSetting(page, "Табличка с QR-кодом");
  await expect(page.getByRole("button", { name: "Напечатать QR-код для кассы" })).toBeEnabled();
  await expect(rules.getByRole("button", { name: "Сохранить правила" })).toBeDisabled();
  await expect((await openSetting(page, "Телефон")).getByRole("radio")).toHaveCount(0);
  const version = await rules.locator("small").first().innerText();
  const wishes = await openSetting(page, "Пожелания");
  const before = !(await wishes.getByRole("radio", { name: "Не спрашивать" }).isChecked());
  await pickSetting(page, "Пожелания", before ? "Не спрашивать" : "Необязательно");
  // Город и e-mail — необязательные поля, магазин включает их сам.
  for (const name of ["Город", "E-mail"]) await pickSetting(page, name, "Необязательно");
  await pickSetting(page, "Хранить данные покупателя", "Удалять через 5 лет без покупок");
  const row = await openSetting(page, "Сообщение со ссылкой");
  const message = row.getByRole("textbox");
  await message.fill("Приходите к нам");
  await message.blur();
  await expect(row.getByRole("alert")).toContainText("[ссылка]");
  await message.press("Escape");
  await expect(message).toHaveValue(/\[ссылка\]/);
  // Анкета сохранилась, а правила остались той же версии.
  await expect(rules.locator("small").first()).toHaveText(version);
  // Сохранилось на сервере; вернуть, как было.
  const call = await apiAs(page, badge);
  const { settings } = await call<{ settings: { preferences: { ask: boolean; required: boolean }; retention_months: number | null } }>("GET", "/sales/customers/settings");
  expect(settings.retention_months).toBe(60);
  expect(settings.preferences.ask).toBe(!before);
  await call("POST", "/sales/customers/settings", { ...settings, preferences: { ask: before, required: false }, retention_months: null });
});

test("покупатель регистрируется по ссылке, находится в списке, на кассе и в чеке; данные удаляются по просьбе", async ({ page }) => {
  await enter(page);
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Продажи" }).click();
  await page.getByRole("link", { name: "Покупатели", exact: true }).click();
  const table = page.getByRole("table", { name: "Покупатели" });

  // Приглашение: QR-код и табличка, ссылка.
  await page.getByRole("button", { name: "Пригласить покупателя" }).click();
  await page.getByRole("menuitem", { name: "Пригласить по QR-коду" }).click();
  const invite = page.getByRole("dialog", { name: "Пригласить покупателя" });
  await expect(invite.getByRole("img", { name: "QR-код страницы регистрации" })).toBeVisible();
  await page.evaluate(() => {
    window.print = () => {
      (window as unknown as { __printed: string }).__printed = document.querySelector(".uk-print-area")?.textContent ?? "";
    };
  });
  await invite.getByRole("button", { name: "Напечатать табличку" }).click();
  await page.getByRole("dialog", { name: "Табличка с QR-кодом" }).getByRole("button", { name: "Печать", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed?: string }).__printed ?? "")).toMatch(/Зарегистрируйтесь и получайте персональные скидки.*\/reg\//);
  await invite.getByRole("radio", { name: "По ссылке" }).click();
  await invite.getByRole("button", { name: "Отправить ссылку в WhatsApp" }).click();
  await expect(invite.getByText("Введите номер телефона")).toBeVisible();
  const link = await invite.getByLabel("Ссылка на анкету").inputValue();
  expect(link).toMatch(/\/reg\/[^/?]+\?s=link$/);
  await invite.getByRole("button", { name: "Закрыть" }).click();

  // Анкета на телефоне: без согласия — надпись, чего не хватает (замечание 596).
  const phone = await phonePage(page, link);
  await phone.getByLabel(/^Номер телефона/).pressSequentially(`8700111${tail}`);
  await expect(phone.getByLabel(/^Номер телефона/)).toHaveValue(`+7 700 111 ${tail.slice(0, 2)} ${tail.slice(2)}`);
  await phone.getByLabel(/^Фамилия/).fill(last);
  await phone.getByLabel(/^Имя/).fill("Вера");
  // 507: на цифровой клавиатуре телефона точки может не быть — они ставятся сами; с точками и без нулей — тоже.
  const birth = phone.getByLabel(/^Дата рождения/);
  await birth.pressSequentially("4.5.1990");
  await expect(birth).toHaveValue("04.05.1990");
  await birth.clear();
  await birth.pressSequentially("14051990");
  await expect(birth).toHaveValue("14.05.1990");
  await phone.getByLabel(/^Город.*необязательно/).fill("Алматы");
  await phone.getByLabel(/^E-mail.*необязательно/).fill("vera@test.kz");
  const send = phone.getByRole("button", { name: "Зарегистрироваться" });
  await send.click();
  await expect(phone.getByText("Для регистрации отметьте согласие с правилами")).toBeVisible();
  await phone.getByLabel(/^С правилами программы/).check();
  await phone.getByLabel(/^Согласен/).check();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "страница шире телефона").toBe(true);
  await send.click();
  await expect(phone.getByRole("heading", { name: "Готово!" })).toBeVisible();

  // Список: поиск по концу номера, фильтр «Без покупок».
  const search = page.getByPlaceholder("Поиск: телефон, фамилия, имя");
  await search.fill(tail);
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: /^Фильтры/ }).click();
  await pick(page, "Покупки", "С покупками");
  await page.getByRole("button", { name: "Показать", exact: true }).click();
  await expect(table).toHaveCount(0);
  await page.getByRole("button", { name: /Покупки: с покупками/ }).click();
  await expect(table.locator("tbody tr")).toHaveCount(1);
  // «Срок без покупок»: только что зарегистрированного в отборе нет.
  await page.getByRole("button", { name: /^Фильтры/ }).click();
  await pick(page, "Срок без покупок", "1 год и дольше");
  await page.getByRole("button", { name: "Показать", exact: true }).click();
  await expect(table).toHaveCount(0);
  await page.getByRole("button", { name: /Срок без покупок: 1 год и дольше/ }).click();
  await table.getByRole("link", { name: `${last} Вера` }).click();
  await expect(page.getByRole("heading", { name: `${last} Вера` })).toBeVisible();
  await expect(page.getByText(/Регистрация по ссылке .*Согласие на сообщения об акциях и скидках: да\./)).toBeVisible();

  await expect(page.getByText("vera@test.kz")).toBeVisible();

  // Заметка — без PIN-кода, телефон — с PIN-кодом.
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const panel = page.getByRole("region", { name: "Изменить покупателя" });
  await panel.getByLabel("Заметка").fill("Любит лаковую обувь");
  await panel.getByRole("button", { name: "Сохранить" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText("Любит лаковую обувь")).toBeVisible();
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  await panel.getByLabel(/^Телефон/).fill(`+7 700 222 ${tail.slice(0, 2)} ${tail.slice(2)}`);
  await panel.getByRole("button", { name: "Сохранить" }).click();
  const confirm = page.getByRole("dialog", { name: "Изменить телефон или дату рождения?" });
  await confirm.getByLabel("PIN-код").fill("4821");
  await confirm.getByRole("button", { name: "Сохранить" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByText(`+7 700 222 ${tail.slice(0, 2)} ${tail.slice(2)}`).first()).toBeVisible();
  await expect(page.getByRole("table", { name: "История" }).getByRole("row", { name: /Изменены данные.*PIN-код.*Телефон/ })).toBeVisible();

  // Касса: не найден → QR; найден по последним цифрам; отложенный чек покупателя не теряет.
  await go(page, "#/pos");
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await page.getByLabel("Наличные в кассе на начало").fill("10000");
    await open.click();
  }
  await expect(sale).toBeVisible();
  const number = page.getByLabel("Телефон покупателя");
  await number.fill("+7 799 999 99 99");
  await number.press("Enter");
  await expect(page.getByText(/не найден\. Предложите покупателю/)).toBeVisible();
  await page.getByRole("button", { name: "Показать QR регистрации" }).click();
  const qr = page.getByRole("dialog", { name: "Регистрация покупателя" });
  await expect(qr.getByRole("img", { name: "QR-код страницы регистрации" })).toBeVisible();
  await qr.getByRole("button", { name: "Закрыть" }).click();
  await number.fill(tail);
  await page.getByRole("button", { name: "Найти", exact: true }).click();
  const plate = page.locator(".uk-rmk__cust");
  await expect(plate).toContainText(`${last} Вера`);
  await expect(plate).toContainText("день рождения 14 мая");

  // Новая версия правил ничего не останавливает: касса находит покупателя, и продажа идёт как обычно.
  const call = await apiAs(page, badge);
  const view = await call<{ settings: { rules_text: string }; invite: { path: string } }>("GET", "/sales/customers/settings");
  await call("POST", "/sales/customers/settings", { ...view.settings, rules_text: `${view.settings.rules_text}\nПроверка ${tail}.` });
  await plate.getByRole("button", { name: "Убрать" }).click();
  await number.fill(tail);
  await number.press("Enter");
  await expect(plate).toContainText(`${last} Вера`);
  const [found] = await call<{ id: string }[]>("GET", `/sales/customers/find?phone=${tail}`);
  await phone.context().close();

  const shoes = await goods(call);
  await page.getByLabel("Сканер или поиск товара").fill(shoes);
  await page.getByRole("button", { name: /, размер / }).first().click();
  await expect(page.getByRole("table", { name: "Чек" }).locator("tbody tr")).toHaveCount(1);
  await page.keyboard.press("F4");
  const held = page.getByRole("dialog", { name: "Отложенные чеки" });
  await held.getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(plate).toHaveCount(0);
  await expect(held).toHaveCount(0);
  await page.keyboard.press("F4");
  await held.getByRole("button", { name: "Продолжить" }).first().click();
  await expect(plate).toContainText(`${last} Вера`);
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата картой · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await noStock.getByLabel("PIN-код").fill("4821");
    await noStock.getByRole("button", { name: "Продать", exact: true }).click();
  }
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+ проведён$/ });
  await expect(done).toBeVisible();
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(plate).toHaveCount(0);

  // Возврат: чек находится по телефону покупателя.
  await page.keyboard.press("F3");
  const find = page.getByRole("dialog", { name: /найти чек/i });
  await find.getByLabel("Телефон покупателя").fill(tail);
  await expect(find.getByRole("listbox", { name: "Подходящие чеки" }).getByRole("option")).toHaveCount(1);
  await find.getByRole("button", { name: "Закрыть" }).click();
  await closeShift(page);

  // Карточка: покупка; чек ведёт обратно к покупателю.
  await go(page, `#/sales/customers/${found.id}`);
  const purchases = page.getByRole("table", { name: "Покупки" });
  await expect(purchases.locator("tbody tr")).toHaveCount(1);
  await purchases.getByRole("link").click();
  await page.getByRole("link", { name: `Вера П.` }).click();
  await expect(page.getByRole("heading", { name: `${last} Вера` })).toBeVisible();

  // Удаление по просьбе: карточки нет, чек остался без имени.
  await docMenu(page, "Удалить по просьбе покупателя");
  const erase = page.getByRole("dialog", { name: "Удалить данные покупателя?" });
  await erase.getByLabel("PIN-код").fill("4821");
  await erase.getByRole("button", { name: "Удалить данные" }).click();
  await expect(page).toHaveURL(/#\/sales\/customers$/);
  await search.fill(tail);
  await expect(page.getByRole("link", { name: `${last} Вера` })).toHaveCount(0);
});
