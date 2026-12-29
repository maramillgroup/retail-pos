import { expect, test, type Page, type Route } from "@playwright/test";
import { catchShare, closeShift, confirmPin, fakeCamera, fits, login, opener, register, swipe, watch, readable, sharedFile } from "./helpers";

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

/** Найти товар и добавить размер, которого хватит на две пары. */
async function add(what = "кож") {
  await page.getByRole("searchbox").fill(what);
  await page.locator(".m-sizes button", { has: page.locator("small", { hasText: /^([2-9]|\d\d)$/ }) }).first().click();
}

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
  // Поле поиска не сжимается (замечание 829).
  expect((await page.locator(".m-search--till").boundingBox())?.height).toBe(48);
});

test("продажа наличными: поиск, количество, сдача", async () => {
  await add();
  await expect(page.locator(".m-item")).toHaveCount(1);
  await expect.poll(due).toBeGreaterThan(0);
  const one = await due();
  await page.getByRole("button", { name: "Ещё 1" }).last().click();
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
  await win(/^Оплата наличными/).getByRole("button", { name: "Отмена" }).click();
  await page.getByRole("button", { name: "Ещё 1" }).last().click();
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

test("сдвиг строки чека: «Ещё 1» и «Удалить»; кнопка «Назад» закрывает окно, а не кассу", async () => {
  await add();
  const row = page.locator(".m-item").first();
  await expect.poll(due).toBeGreaterThan(0);
  await swipe(page, row, 90);
  await page.locator(".m-swipe__side[data-at=left]").getByRole("button").click();
  await expect(page.locator(".m-qty output")).toHaveText("2");
  await page.getByRole("button", { name: /^Отложенные/ }).click();
  await expect(win(/^Отложенные/)).toBeVisible();
  await page.goBack();
  await expect(win(/^Отложенные/)).toHaveCount(0);
  await expect(page.locator(".m-item")).toHaveCount(1);
  await page.getByRole("button", { name: /^Отложенные/ }).click();
  await win(/^Отложенные/).getByRole("button", { name: /^Отложить текущий чек/ }).click();
  await expect(page.locator(".m-item")).toHaveCount(0);
  await page.getByRole("button", { name: "Отложенные · 1" }).click();
  await win(/^Отложенные/).getByRole("button", { name: "Продолжить" }).click();
  await expect(page.locator(".m-item")).toHaveCount(1);
  await page.locator(".m-qty").getByRole("button").first().click();
  if (await page.getByRole("dialog").count()) await sign();
  await expect(page.locator(".m-qty output")).toHaveText("1");
  await page.locator(".m-qty").getByRole("button").first().click();
  if (await page.getByRole("dialog").count()) await sign();
  await expect(page.locator(".m-item")).toHaveCount(0);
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
  await page.getByRole("button", { name: "На смене: 1" }).click();
  await expect(win("На смене").getByRole("button", { name: /^Закончить: / })).toBeVisible();
  await win("На смене").getByRole("button", { name: "Добавить" }).click();
  const w = win("Добавить на смену");
  await expect(w.locator(".uk-pinpad").getByRole("button", { name: "Сканировать бейдж" })).toBeVisible();
  expect(await w.innerText()).not.toMatch(/бейдж|PIN/);
  await w.getByRole("button", { name: "Отмена" }).click();
  await win("На смене").getByRole("button", { name: "Закрыть" }).click();
  await expect(win("На смене")).toHaveCount(0);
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

test("возврат: чек находится по мере набора номера, без набора — последние чеки", async () => {
  await page.getByRole("button", { name: "Возврат", exact: true }).click();
  const w = win("Возврат: найти чек");
  const found = w.getByRole("option");
  await expect(found.first()).toBeVisible();
  const no = /№ (\d+)\u2011(\d+)/.exec(await found.first().innerText());
  if (!no?.[1] || !no[2]) throw new Error("у чека нет номера телефона");
  const field = w.getByLabel("Номер чека или скан");
  // Клавиатура — с дефисом: номер вида «5‑1» (замечание 842).
  await expect(field).toHaveAttribute("inputmode", "text");
  await expect(field).toHaveAttribute("autocomplete", "off");
  const [node, count] = [no[1], no[2]];
  for (const typed of [node, `${node}-`, `${node}-${count}`, `${node}–${count}`, `${node} ${count}`]) {
    await field.fill(typed);
    await expect(w.getByText(`Чек № ${node}\u2011${count} `).first(), typed).toBeVisible();
  }
  // Найденное — сразу под полем, выше даты.
  const [a, b] = [await found.first().boundingBox(), await w.getByLabel("Дата покупки, необязательно").first().boundingBox()];
  expect(a?.y ?? 0).toBeLessThan(b?.y ?? 0);
  await page.goBack();
  await expect(w).toHaveCount(0);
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
