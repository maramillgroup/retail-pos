import { expect, test, type Page } from "@playwright/test";
import { apiAs, finishShift, menuCloseShift, openSetting, pick, receiveShoe, saving, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * Уведомления, задача 1 (ADR-0046): смена закрыта с расхождением → счётчик на колокольчике → центр уведомлений →
 * нажатие открывает смену и отмечает прочитанным; строка нового уведомления (задача 2). В кассе — свой
 * колокольчик и строка в верхней полосе (ADR-0084).
 */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

test("уведомление «Смена закрыта с расхождением»: счётчик, центр уведомлений, переход к смене", async ({ page }) => {
  await enter(page);
  // Строка нового уведомления — у того, кто в программе: блокировку после закрытия смены на время теста выключаем.
  const api = await apiAs(page, seed.users["Дарья"].badge);
  const security = await api<Record<string, unknown>>("GET", "/auth/security");
  await api("POST", "/auth/security", { ...security, lock_after_shift: false });
  await page.reload();
  await pick(page, "Сотрудник", "Дарья С. — Владелец");
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  const bell = page.getByRole("button", { name: /^Уведомления: непрочитанных \d+$/ });
  await expect(bell).toBeVisible();
  const before = Number(((await bell.getAttribute("aria-label")) ?? "").replace(/\D/g, ""));

  // Касса: открыть смену (если закрыта), закрыть с излишком 1 ₸.
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  const openDlg = page.getByRole("dialog", { name: "Открытие смены" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(openDlg.or(sale)).toBeVisible();
  if (await openDlg.isVisible()) {
    await openDlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
    await openDlg.getByRole("button", { name: "Открыть смену" }).click();
  }
  await expect(sale).toBeVisible();
  // Новый заказ записал другой сотрудник: уведомление в полосе кассы ничего не сдвигает и само не гаснет, счётчик растёт.
  const bar = page.locator(".uk-rmk__bar");
  const tillBell = bar.getByRole("button", { name: /^Уведомления: непрочитанных/ });
  await expect(tillBell).toBeVisible();
  const height = (await bar.boundingBox())?.height;
  const seller = await apiAs(page, seed.users["Татьяна"].badge);
  await receiveShoe(api, "Туфли для уведомления", "38", "UV-84");
  const goods = await api<{ skus: { sku_id: string; qty: number; reserved: number }[] }[]>("GET", "/stock/products?q=UV-84");
  const sku = goods.flatMap((p) => p.skus).find((x) => x.qty - x.reserved > 0);
  const orderId = crypto.randomUUID();
  await seller("POST", "/sales/orders", {
    id: orderId, channel: "phone", contact_name: "Тест", contact_phone: "+77010000000", delivery: "pickup", address: null, comment: null, paid: false,
    lines: [{ sku_id: sku?.sku_id, qty: 1 }], version: null,
  });
  const alert = bar.getByRole("status").filter({ hasText: /^Новый заказ №/ });
  await expect(alert).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(8000);
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("button", { name: "Открыть" })).toBeVisible();
  expect((await bar.boundingBox())?.height).toBe(height);
  await alert.getByRole("button", { name: "Закрыть уведомление" }).click();
  await expect(alert).toHaveCount(0);
  await tillBell.click();
  const notes = page.getByRole("dialog", { name: "Уведомления кассы" });
  await expect(notes.getByText(/^Новый заказ №/).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(notes).toHaveCount(0);
  const refs = await api<{ reasons: { id: string; operation: string; name: string }[] }>("GET", "/catalog/references");
  await api("POST", `/sales/orders/${orderId}/cancel`, { reason_id: refs.reasons.find((r) => r.operation === "order_cancel")?.id, text: "Проверка" });
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  const expected = close.locator(".uk-rmk__row", { hasText: "Должно быть в кассе" }).locator("span").nth(1);
  await expect(expected).toBeVisible();
  const tenge = Number((await expected.innerText()).replace(/[^\d,]/g, "").replace(",", ".")) + 1;
  await close.getByLabel("Посчитайте наличные в кассе").fill(String(tenge));
  await expect(close.getByText(/излишек/)).toBeVisible();
  await pick(close, "Причина расхождения", "Ошибка сдачи");
  const done = await finishShift(page);
  const no = ((await done.getByRole("heading").innerText()).match(/№ (\d+)/) ?? [])[1];
  await done.getByRole("button", { name: "Готово" }).click();
  await api("POST", "/auth/security", security);

  // Главная: счётчик вырос (уведомление создаёт сервер по событию закрытия смены).
  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  // Задача 2: строка нового уведомления под верхней полосой; при наведении не гаснет; × закрывает.
  const banner = page.getByRole("status").filter({ hasText: new RegExp(`Смена № ${no} закрыта с излишком`) });
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await banner.hover();
  await page.waitForTimeout(8000);
  await expect(banner).toBeVisible();
  await banner.getByRole("button", { name: "Закрыть уведомление" }).click();
  await expect(banner).toHaveCount(0);
  // Счётчик обновляется при переходе и раз в 20 с.
  // Счётчик вырос (могут прийти и другие уведомления — например, «Смена не закрыта к 21:30» вечером).
  const unread = async () => Number(((await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).getAttribute("aria-label")) ?? "").replace(/\D/g, ""));
  await expect.poll(unread, { timeout: 30_000 }).toBeGreaterThan(before);
  const grown = await unread();

  // Центр уведомлений: строка нажимается целиком, справа «›»; Esc закрывает.
  const counter = page.getByRole("button", { name: /^Уведомления: непрочитанных/ });
  await counter.click();
  const center = page.getByRole("dialog", { name: "Центр уведомлений" });
  await expect(center.getByRole("tab", { name: /^Непрочитанные · \d+$/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(center).toHaveCount(0);
  await counter.click();
  const row = center.getByRole("button", { name: new RegExp(`Смена № ${no} закрыта с излишком 1\\s₸`) });
  await expect(row).toBeVisible();
  await expect(row).toContainText("Ошибка");
  await expect(row).toContainText("›");
  await row.click();
  await expect(center).toHaveCount(0);
  await expect(page).toHaveURL(/#\/money\/shifts\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { name: new RegExp(`^Смена № ${no} · `) })).toBeVisible();
  // Прочитано: счётчик уменьшился.
  await expect.poll(unread, { timeout: 30_000 }).toBeLessThan(grown);

  // Задача 4: журнал «Все уведомления» — из подвала центра; в боковом меню его нет; поиск, фильтры и таблетки.
  await expect(page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: /Уведомления/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).click();
  await page.getByRole("dialog", { name: "Центр уведомлений" }).getByRole("link", { name: "Все уведомления ›" }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  const table = page.getByRole("table", { name: "Все уведомления" });
  await expect(table.getByRole("row", { name: new RegExp(`Смена № ${no} закрыта с излишком`) })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Убрать фильтр/ })).toHaveCount(0);
  await page.getByPlaceholder("Поиск по тексту уведомления").fill("нет такого уведомления");
  await expect(page.getByText("Ничего не найдено. Измените поиск или фильтры")).toBeVisible();
  await page.getByPlaceholder("Поиск по тексту уведомления").fill(`Смена № ${no}`);
  // Вечером о той же смене есть и «не закрыта к 21:30».
  const closed = table.getByRole("row", { name: new RegExp(`Смена № ${no} закрыта с излишком`) });
  await expect(closed).toBeVisible();
  await closed.click();
  await expect(page).toHaveURL(/#\/money\/shifts\/[0-9a-f-]{36}$/);

  // Задача 5: Главная — блок «Уведомления» вместо «Требует внимания»; «Все уведомления ›» открывает журнал.
  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  const block = page.getByRole("region", { name: "Уведомления" });
  await expect(block.getByRole("heading", { name: "Уведомления" })).toBeVisible();
  await expect(page.getByText(/требу(ет|ют) внимания/i)).toHaveCount(0);
  await block.getByRole("link", { name: "Все уведомления ›" }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
});

test("1203: журнал и центр уведомлений открыты — новое появляется в них само, без строки поверх", async ({ page }) => {
  await enter(page);
  const api = await apiAs(page, seed.users["Дарья"].badge);
  const say = async (title: string) => void (await api("POST", "/notify/client-events", { event: "system.printer", title }));
  // Первая проверка новых уведомлений после входа прошла: до неё пришедшее новым не считается.
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    window.location.hash = "#/notifications";
  });
  const row = (title: string) => page.getByRole("row").filter({ hasText: title });
  // Поиск прошлого сценария запомнен за сотрудником.
  await page.getByPlaceholder("Поиск по тексту уведомления").fill("");
  await expect(page.getByRole("row").nth(1)).toBeVisible();
  const first = `Принтер журнала ${Date.now()}`;
  await say(first);
  await expect(row(first)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(first)).toHaveCount(1);

  // Строка появилась на другом экране, потом открыли журнал — поверх журнала её нет.
  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  const between = `Принтер зала ${Date.now()}`;
  await say(between);
  const line = page.locator(".uk-nt-banner", { hasText: between });
  await expect(line).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    window.location.hash = "#/notifications";
  });
  await expect(line).toHaveCount(0, { timeout: 2000 });
  await expect(row(between)).toBeVisible();

  await page.evaluate(() => {
    window.location.hash = "#/home";
  });
  await page.getByRole("button", { name: /^Уведомления: непрочитанных \d+$/ }).click();
  const center = page.getByRole("dialog", { name: "Центр уведомлений" });
  await expect(center).toBeVisible();
  const second = `Принтер центра ${Date.now()}`;
  await say(second);
  await expect(center.getByText(second)).toBeVisible({ timeout: 30_000 });
});

test("«Настройки › Уведомления»: «Кому», порог, когда, «Сводки», «Мои устройства» (ADR-0103)", async ({ page }) => {
  await enter(page);
  // ⚙ в центре уведомлений → «Настройки › Уведомления».
  await page.getByRole("button", { name: /^Уведомления: непрочитанных/ }).click();
  await page.getByRole("dialog", { name: "Центр уведомлений" }).getByRole("link", { name: /Настройки уведомлений/ }).click();
  await expect(page).toHaveURL(/#\/settings\/notify$/);
  const tab = (name: string) => page.getByRole("navigation", { name: "Разделы", exact: true }).getByRole("button", { name, exact: true }).click();

  // Типы — карточками; ошибку выключить нельзя.
  const errors = page.getByRole("region", { name: "Ошибки" });
  await expect(errors).toContainText("Расхождение при закрытии смены");
  await expect(errors.getByRole("checkbox").first()).toBeDisabled();
  const control = page.getByRole("region", { name: "Операции" });
  const event = control.getByRole("button", { name: /^Крупный возврат/ });
  await expect(event).toContainText("от 20 000 ₸ · сразу");
  await event.click();
  const limit = control.getByRole("textbox", { name: "Крупный возврат: сумма" });
  await limit.fill("тридцать");
  await limit.press("Enter");
  await expect(control.getByText("Введите целое число")).toBeVisible();
  await limit.fill("30 000");
  await saving(page, () => limit.press("Enter"));

  // «Кому»: список остаётся открытым; сотрудник роли отмечен вместе с ней; последнего получателя не снять.
  const whom = control.getByRole("button", { name: /^Кому:/ });
  await whom.click();
  const list = control.getByRole("listbox", { name: "Кому" });
  const option = (name: string | RegExp) => list.getByRole("option", { name });
  if ((await option(/^Все/).getAttribute("aria-selected")) === "true") await saving(page, () => option(/^Все/).click());
  await saving(page, () => option(/^Все/).click());
  await expect(whom).toHaveText("Все");
  await saving(page, () => option(/^Все/).click());
  await expect(whom).toHaveText("Владелец");
  await expect(option(/^Дарья/)).toContainText("по роли");
  await option("Владелец").click();
  await expect(page.getByText(/Нужен хотя бы один получатель/)).toBeVisible();
  await saving(page, () => option("Управляющий").click());
  await expect(whom).toHaveText("Владелец, Управляющий");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  const reopen = async () => {
    await page.evaluate(() => {
      window.location.hash = "#/home";
    });
    await expect(page.getByRole("region", { name: "Уведомления" })).toBeVisible();
    await page.evaluate(() => {
      window.location.hash = "#/settings/notify";
    });
  };
  await reopen();
  await expect(event).toContainText("Владелец, Управляющий · от 30 000 ₸ · сразу");

  // Выключено — серым и закрыто; включили снова — настройка прежняя (замечание 583).
  const total = page.getByRole("checkbox", { name: "Крупный возврат" });
  await saving(page, () => total.click());
  await expect(event).toContainText("Выключено");
  await expect(event).toHaveAttribute("aria-expanded", "false");
  await saving(page, () => total.click());
  await expect(event).toContainText("Владелец, Управляющий");

  // «Сводки»: событие добавляется в «Раз в день» — и у самого события «Когда» то же.
  await tab("Сводки");
  await expect(event).toHaveCount(0);
  const day = await openSetting(page, "Раз в день");
  await day.getByRole("button", { name: /^Что входит:/ }).click();
  const refund = day.getByRole("option", { name: "Крупный возврат" });
  await saving(page, () => refund.click());
  await expect(refund).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  const time = day.getByRole("textbox");
  await expect(time).toHaveValue("09:00");
  await time.fill("25:00");
  await expect(page.getByText("Время — от 00:00 до 23:59")).toBeVisible();
  await time.press("Escape");
  await tab("Касса и продажи");
  await expect(event).toContainText("раз в день");
  await event.click();
  await saving(page, () => control.getByRole("radio", { name: "Сразу" }).click());

  // «Мои устройства»: категории — любые, кроме ошибок; своё — у каждого устройства.
  await tab("Мои устройства");
  const what = await openSetting(page, "Что приходит");
  await expect(what).toContainText("Всё");
  await expect(what.getByRole("button", { name: "Ошибки", exact: true })).toBeDisabled();
  await saving(page, () => what.getByRole("button", { name: "Информация", exact: true }).click());
  await expect(what).toContainText("Ошибки, Предупреждения, Операции, Подтверждения, Сводки");
  await saving(page, () => page.getByRole("checkbox", { name: "Различные для моих устройств" }).click());
  await reopen();
  await tab("Мои устройства");
  await expect(page.getByRole("checkbox", { name: "Различные для моих устройств" })).toBeChecked();
  await expect(page.getByText("Ошибки, Предупреждения, Операции, Подтверждения, Сводки")).toBeVisible();
  const again = await openSetting(page, "Что приходит");
  await saving(page, () => again.getByRole("button", { name: "Информация", exact: true }).click());
  await saving(page, () => page.getByRole("checkbox", { name: "Различные для моих устройств" }).click());

  // Вернуть порог — другие сценарии рассчитывают на значение по умолчанию.
  await tab("Касса и продажи");
  await event.click();
  await limit.fill("20 000");
  await saving(page, () => limit.press("Enter"));
});
