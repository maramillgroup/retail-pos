import { expect, test, type Page, type Route } from "@playwright/test";
import { addGoods, catchShare, closeShift, confirmPin, fakeCamera, fits, login, opener, part, register, swipe, watch, readable, sharedFile } from "./helpers";

test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;
const win = (name: string | RegExp) => page.getByRole("dialog", { name });
const money = (t: string) => Number(t.replace(/[^\d]/g, ""));
const due = async () => money(await page.locator(".m-pay b").innerText());

/** PIN-код в окне кассы — круглыми цифрами программы (ADR-0120). */
async function sign() {
  await confirmPin(page);
}

const add = (what?: string) => addGoods(page, what);
/** Раскрытое на месте: скидка, внесение, «На смене». */
const inline = (name: string) => page.getByRole("region", { name, exact: true });
const pulled = (side: "left" | "right") => page.locator(`.m-swipe__side[data-at=${side}]:not([hidden])`).getByRole("button");
const goods = () => page.locator(".m-pos > .m-scroll .m-item");

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Касса на телефоне");
  await login(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("1144: своя смена на телефоне открывается одной кнопкой, без суммы и PIN-кода", async () => {
  await open("#/pos");
  await expect(win("Открытие смены")).toBeVisible();
  await expect(win("Открытие смены").getByRole("textbox")).toHaveCount(0);
  await expect(win("Открытие смены").getByRole("button", { name: "Сменить сотрудника" })).toBeVisible();
  await win("Открытие смены").getByRole("button", { name: "Открыть смену" }).click();
  await expect(page.locator(".m-till").getByText(/^Смена № [^·]+$/)).toBeVisible();
  await fits(page, "пустой чек");
  // Пять разделов внизу, поиск и штрихкод рядом в шапке (ADR-0145); поле поиска не сжимается (замечание 829).
  await expect(page.getByRole("navigation", { name: "Разделы кассы" }).getByRole("button")).toHaveText(["Продажа", "Возврат", "Отложенные", "Чеки", "Смена"]);
  await page.getByRole("button", { name: "Поиск", exact: true }).click();
  await expect(page.getByRole("button", { name: "Сканировать", exact: true })).toBeInViewport({ ratio: 1 });
  expect((await page.locator(".m-search--till").boundingBox())?.height).toBe(44);
  await fits(page, "поиск в кассе");
  await page.goBack();
  await expect(page.getByRole("searchbox")).toHaveCount(0);
});

test("продажа наличными: поиск, количество, сдача", async () => {
  await add();
  await expect(page.locator(".m-item")).toHaveCount(1);
  await expect.poll(due).toBeGreaterThan(0);
  const one = await due();
  // В строке — размер и артикул, а не только название.
  await expect(goods()).toContainText(/Размер \d+/);
  await expect(goods()).toContainText(/арт\. D-\d+/);
  await page.getByRole("button", { name: "Больше" }).click();
  await expect.poll(due).toBe(one * 2);
  await fits(page, "чек с товаром");
  await page.getByRole("button", { name: "Оплатить" }).click();
  const pay = win(/^Оплата наличными/);
  await pay.getByRole("button", { name: "Провести оплату" }).waitFor();
  await pay.getByLabel("Получено от покупателя").fill(String((one * 2) + 5000));
  await expect(pay.locator(".uk-rmk__total, [class*=total]").last()).toContainText("5 000");
  await readable(page, "оплата");
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await expect(win(/^Чек № .+ проведён$/)).toBeVisible();
  await win(/^Чек № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
  await expect(page.locator(".m-item")).toHaveCount(0);
});

/** Ответ на оплату не дошёл: сервер чек принял, телефон об этом не узнал и остаётся без связи. */
async function loseAnswer() {
  let lost = false;
  await page.route("**/api/v1/pos/**", async (r) => {
    if (lost) return r.abort();
    if (!r.request().url().endsWith("/pos/checks") || r.request().method() !== "POST") return r.continue();
    lost = true;
    await r.fetch();
    return r.abort();
  });
}

test("1101: ответ на оплату потерялся, чек изменили — второй раз за то же не платят, добавленное остаётся в новом чеке", async () => {
  await add("дутики");
  await expect.poll(due).toBeGreaterThan(0);
  const one = await due();
  await page.getByRole("button", { name: "Оплатить" }).click();
  await win(/^Оплата наличными/).getByLabel("Получено от покупателя").fill(String(one));
  await loseAnswer();
  await win(/^Оплата наличными/).getByRole("button", { name: "Провести оплату" }).click();
  await expect(win(/^Оплата наличными/).getByRole("alert")).toContainText("Неизвестно, прошла ли оплата");
  await win(/^Оплата наличными/).getByRole("button", { name: "Назад" }).click();
  await page.getByRole("button", { name: "Больше" }).click();
  // Связь вернулась — касса сама узнаёт, что чек проведён.
  await page.unroute("**/api/v1/pos/**");
  const done = win(/^Чек № .+ проведён$/);
  await expect(done).toContainText("остались в новом чеке");
  await expect.poll(async () => money(await done.innerText().then((t) => /Итого\s+([\d\s]+)/.exec(t)?.[1] ?? "0"))).toBe(one);
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(page.locator(".m-item")).toHaveCount(1);
  await expect.poll(due).toBe(one);
  await page.getByRole("button", { name: "Оплатить" }).click();
  await win(/^Оплата наличными/).getByRole("button", { name: "Провести оплату" }).click();
  // Второй чек — с одной парой и без слов о связи.
  await expect(done).toBeVisible();
  await expect(done).not.toContainText("Связь прерывалась");
  await done.getByRole("button", { name: "Готово" }).click();
  await expect(page.locator(".m-item")).toHaveCount(0);
  errors.splice(0);
});

test("1115, 1130: связь вернулась — сдача и без новой цифры; отказ в оплате запоздавший расчёт не стирает", async () => {
  await add("кроссовки");
  await expect.poll(due).toBeGreaterThan(0);
  const one = await due();
  await page.getByRole("button", { name: "Оплатить" }).click();
  const pay = win(/^Оплата наличными/);
  await pay.getByRole("button", { name: "Провести оплату" }).waitFor();
  await page.route("**/api/v1/pos/quote", (r) => r.abort());
  await pay.getByLabel("Получено от покупателя").fill(String(one + 5000));
  await expect(pay.getByRole("alert")).toContainText("Нет связи");
  await page.unroute("**/api/v1/pos/quote");
  await expect(pay.getByRole("alert")).toHaveCount(0);
  await expect(pay.locator(".uk-rmk__total, [class*=total]").last()).toContainText("5 000");
  // Расчёт идёт 1,5 с, отказ приходит раньше.
  const slow = async (r: Route) => {
    await new Promise((ok) => setTimeout(ok, 1500));
    await r.continue();
  };
  await page.route("**/api/v1/pos/quote", slow);
  await page.route("**/api/v1/pos/checks", (r) => r.fulfill({ status: 422, json: { code: "validation", message: "Остаток изменился" } }));
  const counted = page.waitForResponse("**/api/v1/pos/quote");
  await pay.getByLabel("Получено от покупателя").fill(String(one));
  await page.waitForRequest("**/api/v1/pos/quote");
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await expect(pay.getByRole("alert")).toContainText("Остаток изменился");
  await counted;
  await page.waitForTimeout(500);
  await expect(pay.getByRole("alert")).toContainText("Остаток изменился");
  await page.unroute("**/api/v1/pos/quote");
  await page.unroute("**/api/v1/pos/checks");
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  await win(/^Чек № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
  errors.splice(0);
});

test("смешанная оплата: способ и наличная часть выбираются в окне оплаты", async () => {
  await add();
  await expect.poll(due).toBeGreaterThan(0);
  const sum = await due();
  await page.getByRole("button", { name: "Оплатить" }).click();
  await win(/^Оплата/).getByRole("radio", { name: "Смешанная" }).click();
  const w = page.getByRole("dialog").last();
  await expect(w.getByRole("button", { name: "Провести оплату" })).toBeDisabled();
  await w.getByLabel("Наличными", { exact: true }).fill("1000");
  await expect(w.getByText(new RegExp(String(sum / 1 - 1000).replace(/\B(?=(\d{3})+$)/g, "\\s")))).toBeVisible();
  await w.getByRole("button", { name: "Провести оплату" }).click();
  await win(/^Чек № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
});

test("скидка: сдвиг вправо раскрывает её под товаром, готовый процент применяется сразу, PIN-код — перед оплатой; набранная и не применённая не теряется", async () => {
  await add();
  await expect.poll(due).toBeGreaterThan(0);
  const full = await due();
  await swipe(page, goods().first(), 90);
  await expect(pulled("left")).toHaveText(["Скидка"]);
  await pulled("left").click();
  await expect(inline("Скидка")).toBeVisible();
  // Окна нет: чек виден, оплата на месте.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await fits(page, "скидка под строкой");
  await inline("Скидка").getByRole("textbox").fill("7");
  await page.getByRole("button", { name: /^Оплатить/ }).click();
  await expect(page.getByRole("alert").first()).toBeVisible();
  await expect(win(/^Оплата/)).toHaveCount(0);
  await inline("Скидка").getByRole("button", { name: "10 %" }).click();
  await expect(inline("Скидка")).toHaveCount(0);
  await expect.poll(due).toBe(full * 0.9);
  await expect(goods().first()).toContainText("Скидка ждёт подтверждения");
  await fits(page, "скидка ждёт подтверждения");
  await page.getByRole("button", { name: /^Оплатить/ }).click();
  await expect(win("Ручная скидка")).toBeVisible();
  await fits(page, "подтверждение скидок");
  await sign();
  await expect(win(/^Оплата/)).toBeVisible();
  await page.goBack();
  await expect(win(/^Оплата/)).toHaveCount(0);
  await expect(goods().first()).not.toContainText("ждёт подтверждения");
  // «Назад» телефона сворачивает раскрытое, а не уходит из кассы.
  await page.getByRole("button", { name: /^Акция или скидка/ }).click();
  await expect(page.getByRole("button", { name: /^Акция или скидка/ })).toHaveAttribute("aria-expanded", "true");
  await fits(page, "акция раскрыта");
  await page.goBack();
  await expect(page.getByRole("button", { name: /^Акция или скидка/ })).toHaveAttribute("aria-expanded", "false");
  await expect(goods()).toHaveCount(1);
});

test("«Отложенные»: отложить, посмотреть, продолжить и удалить — сдвигом и кнопками", async () => {
  const sum = await due();
  await part(page, "Отложенные").click();
  await page.getByRole("button", { name: /^Отложить/ }).click();
  const rows = page.locator(".m-chk");
  await expect(rows).toHaveCount(1);
  await fits(page, "отложенные");
  // Нажатие открывает чек: товары, скидка и те же действия кнопками.
  await rows.first().click();
  const held = win("Отложенный чек");
  await expect(held).toContainText(/арт\. D-\d+/);
  await held.getByRole("button", { name: "Удалить", exact: true }).click();
  await expect(held).toContainText("Удалить отложенный чек");
  await held.getByRole("button", { name: "Отмена" }).click();
  await page.goBack();
  await expect(held).toHaveCount(0);
  await swipe(page, rows.first(), 90);
  await expect(pulled("left")).toHaveText(["Продолжить"]);
  await pulled("left").click();
  // Чек снова в «Продаже», скидка на месте.
  await expect(goods()).toHaveCount(1);
  await expect.poll(due).toBe(sum);
  await page.getByRole("button", { name: "Отложить", exact: true }).click();
  await expect(goods()).toHaveCount(0);
  await part(page, "Отложенные").click();
  await swipe(page, rows.first(), -90);
  await expect(pulled("right")).toHaveText(["Удалить"]);
  await pulled("right").click();
  await expect(page.getByText(/^Удалить отложенный чек/)).toBeVisible();
  await page.locator(".m-inplace").getByRole("button", { name: "Удалить" }).click();
  if (await page.getByRole("dialog").count()) await sign();
  await expect(page.getByText("Отложенных чеков нет")).toBeVisible();
  await part(page, "Продажа").click();
});

test("сдвиг строки влево убирает товар, количество — кнопками в строке", async () => {
  await add();
  await page.getByRole("button", { name: "Больше" }).click();
  await expect(page.locator(".m-qty output")).toHaveText("2");
  await page.getByRole("button", { name: "Меньше" }).click();
  if (await page.getByRole("dialog").count()) await sign();
  await expect(page.locator(".m-qty output")).toHaveText("1");
  await swipe(page, goods().first(), -90);
  await expect(pulled("right")).toHaveText(["Удалить"]);
  await pulled("right").click();
  if (await page.getByRole("dialog").count()) await sign();
  await expect(goods()).toHaveCount(0);
});

test("сканер: камера браузера читает штрихкод, та же коробка в кадре второй раз не считается", async () => {
  await fakeCamera(page, "");
  await page.getByRole("button", { name: "Сканировать", exact: true }).click();
  const live = page.locator(".m-cam__video[data-live]");
  await expect(live).toBeVisible();
  await expect(page.locator(".m-item")).toHaveCount(0);
  await fakeCamera(page, "2000000000015");
  await expect(page.locator(".m-item")).toHaveCount(1);
  await page.waitForTimeout(1500);
  await fakeCamera(page, "2000000000022");
  await expect(page.locator(".m-item")).toHaveCount(2);
  await page.getByRole("button", { name: /^Готово/ }).click();
  await expect(page.locator(".m-cam__video")).toHaveCount(0);
  await expect(page.locator(".m-item")).toHaveCount(2);
  // Коробку убрали: оставшаяся в кадре при новом открытии камеры считалась бы ещё раз.
  await fakeCamera(page, "");
  // Крестик закрывает камеру так же, как «Готово» (замечание 902).
  await page.getByRole("button", { name: "Сканировать", exact: true }).click();
  await page.locator(".m-cam").getByRole("button", { name: "Закрыть" }).click();
  await expect(page.locator(".m-cam")).toHaveCount(0);
  // Коробка пролежала в кадре полторы секунды, а пара в чеке одна.
  await expect(page.locator(".m-qty output")).toHaveText(["1", "1"]);
  for (const left of [1, 0]) {
    await page.locator(".m-qty").first().getByRole("button").first().click();
    if (await page.getByRole("dialog").count()) await sign();
    await expect(page.locator(".m-item")).toHaveCount(left);
  }
});

test("«На смене»: у круглых цифр значок бейджа, лишней просьбы нет (замечания 963, 1150)", async () => {
  await part(page, "Смена").click();
  await page.getByRole("button", { name: "На смене: 1" }).click();
  await expect(inline("На смене").getByRole("button", { name: /^Закончить: / })).toBeVisible();
  await inline("На смене").getByRole("button", { name: "Добавить" }).click();
  const w = win("Добавить на смену");
  await expect(w.locator(".uk-pinpad").getByRole("button", { name: "Сканировать бейдж" })).toBeVisible();
  expect(await w.innerText()).not.toMatch(/бейдж|PIN/);
  await w.getByRole("button", { name: "Отмена" }).click();
  await inline("На смене").getByRole("button", { name: "Закрыть" }).click();
  await expect(inline("На смене")).toHaveCount(0);
  // Тот же значок — на «Главной»; последний в кассе «Закончить» попадает на её закрытие (ADR-0128).
  await open("#/home");
  await page.getByRole("button", { name: "На смене: 1" }).click();
  await win("На смене").getByRole("button", { name: /^Закончить: / }).click();
  await expect(win("Закрытие смены")).toContainText("последний сотрудник в кассе");
  await win("Закрытие смены").getByRole("button", { name: "Закрыть", exact: true }).click();
  await expect(win("Закрытие смены")).toHaveCount(0);
});

test("возврат из карточки чека", async () => {
  await open("#/sales/checks");
  await page.locator(".m-rows .m-row").first().click();
  await page.getByRole("button", { name: "Оформить возврат" }).click();
  const w = win(/^Возврат по чеку/);
  await expect(w).toBeVisible();
  await w.getByRole("button", { name: "Причина возврата" }).click();
  await page.getByRole("option").nth(0).click();
  await w.getByRole("button", { name: /^Вернуть/ }).click();
  await sign();
  await win(/^Возврат № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
});

test("1418: чек возврата из списка — «Поделиться» отдаёт телефону PDF, такой же, как в просмотре", async () => {
  const shareFirst = async () => {
    await open("#/sales/checks");
    await swipe(page, page.locator(".m-rows .m-row").first(), 90);
    await page.locator(".m-swipe__side[data-at=left]:not([hidden])").getByRole("button", { name: "Поделиться" }).click();
    const w = win("Поделиться");
    await expect(w).toContainText(/Возврат № /);
    await w.getByRole("radio", { name: "Копия чека" }).check();
    return w;
  };
  await catchShare(page);
  let w = await shareFirst();
  const tape = w.locator(".uk-rcpt");
  await expect(tape).toContainText("копия");
  await tape.scrollIntoViewIfNeeded();
  const seen = await tape.screenshot();
  await w.getByRole("button", { name: "Продолжить" }).click();
  // Лента 80 мм, чек на ней — 72 мм: по 4 мм с краёв.
  const file = await sharedFile(page, seen, 0.05);
  expect(file).toMatchObject({ head: "%PDF", pages: 1 });
  expect(file.name).toMatch(/^Возврат_.*копия\.pdf$/);
  expect(file.size[0]).toBeCloseTo(226.77, 1);
  expect(file.ink).toBeGreaterThan(0.01);
  expect(file.differs).toBeLessThan(0.35);
  await expect(w).toHaveCount(0);

  // Телефон не открыл меню: нажатие уже не действует — «Файл готов» и второе нажатие.
  await catchShare(page, true);
  w = await shareFirst();
  await w.getByRole("button", { name: "Продолжить" }).click();
  const ready = win(/^Файл готов/);
  await expect(ready).toBeVisible();
  await fits(page, "файл готов");
  await ready.getByRole("button", { name: "Поделиться" }).click();
  expect((await sharedFile(page)).head).toBe("%PDF");
  await expect(ready).toHaveCount(0);
  await open("#/pos");
});

test("«Смена»: цифры отчёта на странице, внесение и изъятие раскрываются; исправить остаток и отправить отчёт с телефона нельзя", async () => {
  await part(page, "Смена").click();
  await expect(page.getByText("В кассе по программе", { exact: true })).toBeVisible();
  const line = (name: string) => page.locator(".m-facts > div", { has: page.locator("dt", { hasText: new RegExp(`^${name}$`) }) }).locator("dd");
  const was = money(await line("В кассе по программе").innerText());
  await fits(page, "смена");
  await expect(page.getByText(/Исправить остаток|Отчёт о смене/)).toHaveCount(0);
  for (const [name, sum, left] of [["Внесение", "3000", was + 3000], ["Изъятие", "1000", was + 2000]] as const) {
    await page.getByRole("button", { name, exact: true }).click();
    const w = inline(name);
    await expect(w).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await fits(page, name);
    await w.getByLabel(/^Сумма/).fill(sum);
    await w.getByLabel(/^Причина/).click();
    // Инкассация — без сотрудника и не расход: другие причины изъятия добавили бы строку в «Расходы» и помешали проверке списков.
    await (name === "Изъятие" ? page.getByRole("option", { name: /инкассация/i }) : page.getByRole("option").first()).click();
    await w.getByRole("button", { name: "Провести" }).click();
    if (await page.getByRole("dialog").count()) await sign();
    await expect(w).toHaveCount(0);
    await expect.poll(async () => money(await line("В кассе по программе").innerText())).toBe(left);
  }
});

test("«Чеки»: сдвиги «Поделиться» и «Возврат», нажатие открывает чек с теми же кнопками", async () => {
  await part(page, "Чеки").click();
  const sale = page.locator(".m-row", { hasText: /Чек № / }).nth(1); // Первый уже возвращён целиком: возврата у него нет.
  await sale.waitFor();
  await fits(page, "чеки смены");
  await swipe(page, sale, 90);
  await expect(pulled("left")).toHaveText(["Поделиться"]);
  // Первый сдвиг обратно закрывает строку.
  await swipe(page, sale, -90);
  await swipe(page, sale, -90);
  await expect(pulled("right")).toHaveText(["Возврат"]);
  await part(page, "Продажа").click();
  await part(page, "Чеки").click();
  await sale.click();
  const w = win(/^Чек № /);
  await expect(w).toContainText(/арт\. D-\d+/);
  await expect(w.getByRole("button", { name: "Поделиться" })).toBeVisible();
  await w.getByRole("button", { name: "Возврат", exact: true }).click();
  await expect(win(/^Возврат по чеку/)).toBeVisible();
  await page.goBack();
  await expect(win(/^Возврат по чеку/)).toHaveCount(0);
});

test("«Возврат»: последние чеки сразу, поиск по номеру; нажатие — возврат, сдвиг — вернуть или нет, «Другое» — своими словами", async () => {
  await part(page, "Возврат").click();
  const rows = page.locator(".m-chk");
  await expect(rows.first()).toBeVisible();
  // Даты покупки больше нет, возвращать можно сразу.
  await expect(page.getByText("Дата покупки")).toHaveCount(0);
  const no = /№ (\d+)\u2011(\d+)/.exec(await rows.first().innerText());
  if (!no?.[1] || !no[2]) throw new Error("у чека нет номера телефона");
  await page.getByRole("button", { name: "Поиск", exact: true }).click();
  const field = page.getByRole("searchbox");
  await expect(field).toHaveAttribute("autocomplete", "off");
  const [node, count] = [no[1], no[2]];
  // Номер вида «5‑1» набирают с любым дефисом (замечание 842).
  for (const typed of [node, `${node}-`, `${node}-${count}`, `${node}–${count}`, `${node} ${count}`]) {
    await field.fill(typed);
    await expect(page.locator(".m-chk", { hasText: `Чек № ${node}\u2011${count}` }).first(), typed).toBeVisible();
  }
  await field.fill("999999");
  await expect(page.getByText("Чеков не найдено").or(page.getByText(/не найден/)).first()).toBeVisible();
  await page.goBack();
  await expect(rows.first()).toBeVisible();
  await rows.first().click();
  const w = win(/^Возврат по чеку/);
  const line = w.locator(".m-item").first();
  await expect(line).toContainText(/арт\. D-\d+/);
  const go = w.getByRole("button", { name: /^Вернуть \d/ });
  await expect(go).toBeVisible();
  await fits(page, "возврат");
  await swipe(page, line, -90);
  await expect(pulled("right")).toHaveText(["Не возвращать"]);
  await pulled("right").click();
  await expect(line.locator("output")).toHaveText(/^0 из /);
  await swipe(page, line, 90);
  await expect(pulled("left")).toHaveText(["Вернуть"]);
  await pulled("left").click();
  await expect(line.locator("output")).toHaveText(/^(\d+) из \1$/);
  await w.getByRole("button", { name: "Причина возврата" }).click();
  await page.getByRole("option", { name: "Другое" }).click();
  await expect(w.getByLabel("Причина своими словами")).toBeVisible();
  await w.getByLabel("Причина своими словами").fill("Проверка");
  await fits(page, "возврат: своя причина");
  await go.click();
  await sign();
  await win(/^Возврат № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
  await part(page, "Чеки").click();
  await expect(page.locator(".m-chk", { hasText: "Возврат № " }).first()).toBeVisible();
});

test("закрытие смены: деньги сходятся, смена видна в «Финансы › Касса»", async () => {
  await closeShift(page, async () => {
    const w = win("Закрытие смены");
    // Всё на одном экране: главная кнопка видна без прокрутки, Z-отчёт раскрывается (ADR-0126).
    await expect(w.getByRole("button", { name: "Закрыть смену" })).toBeInViewport({ ratio: 1 });
    await w.getByRole("button", { name: /^Z-отчёт внешней кассы/ }).click();
    await expect(w.getByLabel("Номер")).toBeVisible();
    await readable(page, "закрытие смены");
  });
  await open("#/money/cash");
  await page.locator(".m-rows .m-row").first().click();
  await expect(page.getByText("Расхождение", { exact: true })).toBeVisible();
  await fits(page, "смена");
});
