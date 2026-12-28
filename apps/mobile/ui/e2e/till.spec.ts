import { expect, test, type Page, type Route } from "@playwright/test";
import { closeShift, confirmPin, fakeCamera, fits, login, opener, register, swipe, watch, readable } from "./helpers";

test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;
const win = (name: string | RegExp) => page.getByRole("dialog", { name });
const money = (t: string) => Number(t.replace(/[^\d]/g, ""));
const due = async () => money(await page.locator(".m-pay b").innerText());

/** PIN-код в окне кассы: своих цифр нет, набирают клавиатурой телефона (замечание 951). */
async function sign(ok: string) {
  const w = page.getByRole("dialog").last();
  await confirmPin(page);
  await w.getByRole("button", { name: ok, exact: true }).click();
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
  await expect(page.getByText(/^Смена № .+ · на связи$/)).toBeVisible();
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
  if (await page.getByRole("dialog").count()) await sign("Уменьшить");
  await expect(page.locator(".m-qty output")).toHaveText("1");
  await page.locator(".m-qty").getByRole("button").first().click();
  if (await page.getByRole("dialog").count()) await sign("Убрать");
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
  // Крестик закрывает камеру так же, как «Готово» (замечание 902).
  await page.getByRole("button", { name: "Сканировать", exact: true }).click();
  await page.locator(".m-cam").getByRole("button", { name: "Закрыть" }).click();
  await expect(page.locator(".m-cam")).toHaveCount(0);
  // Коробка пролежала в кадре полторы секунды, а пара в чеке одна.
  await expect(page.locator(".m-qty output")).toHaveText(["1", "1"]);
  for (const left of [1, 0]) {
    await page.locator(".m-qty").first().getByRole("button").first().click();
    if (await page.getByRole("dialog").count()) await sign("Убрать");
    await expect(page.locator(".m-item")).toHaveCount(left);
  }
});

test("состав смены: просьба о бейдже и PIN-коде одна, «PIN‑код» не делится на строки (замечание 963)", async () => {
  await page.getByRole("button", { name: "Действия со сменой" }).click();
  await page.getByRole("dialog").last().getByRole("button", { name: "Состав смены" }).click();
  await expect(win("Состав смены").getByRole("button", { name: "Окончание работы" })).toBeVisible();
  await win("Состав смены").getByRole("button", { name: "Отметить сотрудника" }).click();
  const w = win("Отметить сотрудника");
  // Второе слово — кнопка «Сканировать бейдж» (замечание 1113), просьба одна.
  await expect(w.getByRole("button", { name: "Сканировать бейдж" })).toBeVisible();
  const text = await w.innerText();
  expect(text.replace("Сканировать бейдж", "").match(/бейдж/g)).toHaveLength(1);
  expect(text).not.toContain("PIN-код");
  await w.getByRole("button", { name: "Закрыть" }).click();
  await win("Состав смены").getByRole("button", { name: "Закрыть" }).click();
  await expect(win("Состав смены")).toHaveCount(0);
});

test("возврат из карточки чека", async () => {
  await open("#/sales/checks");
  await page.locator(".m-rows .m-row").first().click();
  await page.getByRole("button", { name: "Действия" }).click();
  await page.getByRole("button", { name: "Оформить возврат" }).click();
  const w = win(/^Возврат по чеку/);
  await expect(w).toBeVisible();
  await w.getByRole("button", { name: "Причина возврата" }).click();
  await page.getByRole("option").nth(0).click();
  await w.getByRole("button", { name: /^Вернуть/ }).click();
  await sign("Вернуть");
  await win(/^Возврат № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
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
  await closeShift(page, async (n) => {
    // Номера шагов видны у всех, а не только у текущего (замечание 830).
    for (const i of await win("Закрытие смены").locator(".uk-rmk__steps i").all()) expect(await i.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThan(10);
    await readable(page, `закрытие смены, шаг ${n}`);
  });
  await open("#/money/cash");
  await page.locator(".m-rows .m-row").first().click();
  await expect(page.getByText("Расхождение", { exact: true })).toBeVisible();
  await fits(page, "смена");
});
