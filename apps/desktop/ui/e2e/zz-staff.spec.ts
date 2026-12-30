import { expect, test, type Locator, type Page } from "@playwright/test";
import { closePanel, confirmWith, openMore, pick, resetViews, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Сотрудники и бейджи (ADR-0050; задача 3 пакета b1.14). Созданному сотруднику в конце закрывается доступ. */
const seed = readSeed();
const API = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;

async function enter(page: Page, who = "Дарья С. — Владелец", pin = "4821") {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  // Поиск и фильтры списка хранятся за сотрудником: от прошлого теста список мог остаться пустым.
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  await resetViews(page, seed.users["Дарья"].badge);
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

async function openStaff(page: Page) {
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Персонал" }).click();
  await expect(page.getByRole("table", { name: "Сотрудники" })).toBeVisible();
}

/** Печать бейджа в открытом окне: до подтверждения кода нет; возвращает выпущенный код и напечатанное. */
async function printBadge(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __printed: string };
    w.__printed = "";
    window.print = () => {
      w.__printed = document.querySelector(".uk-print-area")?.textContent ?? "";
    };
  });
  let issued = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/staff/badges")) issued += 1;
  });
  await expect(page.getByText(/Будет выпущено новых бейджей: 1\. Прежние бейджи этих сотрудников сразу перестанут работать/)).toBeVisible();
  const name = page.locator(".uk-badge-lbl__name").first();
  expect(await name.evaluate((el) => el.scrollHeight > el.clientHeight * 1.4), "имя на бейдже обрезано").toBe(false);
  await page.getByRole("dialog").getByRole("button", { name: "Печать", exact: true }).click();
  const ask = page.getByRole("dialog", { name: "Выпустить новые бейджи?" });
  await expect(ask).toBeVisible();
  expect(issued).toBe(0);
  const answer = page.waitForResponse((r) => r.url().endsWith("/staff/badges"));
  await confirmWith(ask, "4821", "Печатать");
  const [badge] = (await (await answer).json()) as { code: string }[];
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __printed: string }).__printed)).not.toBe("");
  const text = await page.evaluate(() => (window as unknown as { __printed: string }).__printed);
  return { code: badge?.code ?? "", text };
}

/** Входит ли бейдж в программу (запросом, чтобы не выходить из своего сеанса). */
async function badgeWorks(page: Page, code: string) {
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  const r = await page.request.post(`${API}/auth/login/badge`, { headers: { "x-device-token": device ?? "" }, data: { code } });
  return r.ok();
}

test("новый сотрудник: временный PIN один раз, бейдж после подтверждения, новый бейдж отключает прежний, доступ с причиной", async ({ page }) => {
  await enter(page);
  await openStaff(page);
  const name = `Проверка ${Date.now() % 100000}`;

  // Пустая форма — ошибки у полей, запроса нет.
  await page.getByRole("button", { name: "Новый сотрудник" }).click();
  const panel = page.getByRole("region", { name: "Новый сотрудник" });
  await panel.getByRole("button", { name: "Сохранить" }).click();
  await expect(panel.getByText("Введите имя")).toBeVisible();
  await expect(panel.getByRole("alert").filter({ hasText: "Выберите роль" })).toBeVisible();
  await panel.getByLabel(/^Имя/).fill(name);
  await panel.getByLabel(/^Должность/).fill("Старший продавец");
  await pick(panel, /^Роль/, "Продавец");
  await openMore(panel);
  await panel.getByLabel(/^ИИН/).fill("123456789012");
  await panel.getByRole("button", { name: "Сохранить" }).click();
  await expect(panel.getByText(/ИИН с ошибкой/)).toBeVisible();
  await panel.getByLabel(/^ИИН/).fill("");
  await panel.getByRole("button", { name: "Сохранить" }).click();

  // Временный PIN-код: Esc не закрывает, «Готово» — закрывает.
  const once = page.getByRole("dialog", { name: "Временный PIN-код" });
  await expect(once.locator("output")).toHaveText(/^\d{4}$/);
  await page.keyboard.press("Escape");
  await expect(once).toBeVisible();
  await once.getByRole("button", { name: "Готово" }).click();

  // «Напечатать бейдж после сохранения» включено — окно открывается на бейдже.
  const first = await printBadge(page);
  expect(first.text).toContain(name);
  expect(first.text).toContain("Старший продавец");
  expect(await badgeWorks(page, first.code)).toBe(true);

  await page.getByPlaceholder("Поиск: имя или телефон").fill(name);
  await expect(page.getByText(/1 сотрудник/).first()).toBeVisible();
  await page.getByRole("table", { name: "Сотрудники" }).locator("a.uk-rowlink").click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByRole("table", { name: "История" })).toContainText("Принят на работу");
  await expect(page.locator("output")).toHaveCount(0);

  // Вторая печать — новый код, прежний не работает.
  await page.getByRole("button", { name: "Поделиться: печать, PDF, Excel" }).click();
  await page.getByRole("dialog").getByRole("radio", { name: "Бейджи сотрудников" }).check();
  const second = await printBadge(page);
  expect(second.code).not.toBe(first.code);
  expect(await badgeWorks(page, first.code)).toBe(false);
  expect(await badgeWorks(page, second.code)).toBe(true);
  await expect(page.getByRole("table", { name: "История" })).toContainText("Выпущен новый бейдж");

  // Закрыть доступ — с причиной; бейдж перестаёт работать.
  await page.locator(".uk-dh").getByRole("button", { name: "Ещё", exact: true }).click();
  await page.getByRole("menuitem", { name: "Закрыть доступ" }).click();
  const close = page.getByRole("dialog", { name: /^Закрыть доступ/ });
  await confirmWith(close, "4821", "Закрыть доступ");
  await expect(close.getByRole("alert")).toBeVisible();
  await pick(close, "Причина", "Увольнение");
  await confirmWith(close, "4821", "Закрыть доступ");
  await expect(page.locator(".uk-dh")).toContainText("Доступ закрыт");
  await expect(page.getByRole("table", { name: "История" })).toContainText("Увольнение");
  await expect(page.getByRole("button", { name: "Сбросить PIN-код" })).toHaveCount(0);
  expect(await badgeWorks(page, second.code)).toBe(false);
  // Поиск в списке остался. Закрытый виден вместе со всеми, с фильтром «Доступ: Открыт» его нет (ADR-0102).
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Персонал" }).click();
  await expect(page.getByPlaceholder("Поиск: имя или телефон")).toHaveValue(name);
  await expect(page.locator("a.uk-rowlink")).toHaveCount(1);
  await page.getByRole("button", { name: "Фильтры" }).click();
  await pick(page, "Доступ", "Открыт");
  await page.getByRole("button", { name: /^Показать 0 / }).click();
  await expect(page.locator("a.uk-rowlink")).toHaveCount(0);
  await expect(page.getByText("Ничего не найдено. Измените поиск или фильтры")).toBeVisible();
});

/** Экран шире окна — что именно вылезло вправо; помещается — пусто. */
const wider = () => {
  const limit = window.innerWidth;
  if (document.documentElement.scrollWidth <= limit) return [];
  const out = [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > limit);
  return [`ширина ${document.documentElement.scrollWidth}`, ...out.slice(0, 8).map((el) => `${el.tagName}.${el.className}: ${(el.textContent ?? "").slice(0, 60)}`)];
};

test("свой доступ закрыть нельзя, свою роль изменить нельзя; ширины 640–1440 без горизонтальной прокрутки", async ({ page }) => {
  await enter(page);
  await openStaff(page);
  await page.getByRole("table", { name: "Сотрудники" }).getByRole("row", { name: /Дарья/ }).locator("a.uk-rowlink").click();
  await expect(page.getByRole("heading", { level: 1, name: /Дарья/ })).toBeVisible();
  await expect(page.locator(".uk-dh").getByRole("button", { name: "Ещё", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Личные данные" })).toBeVisible();
  await page.getByRole("button", { name: "Изменить", exact: true }).click();
  const panel = page.getByRole("region", { name: "Изменить сотрудника" });
  await expect(panel.getByText("Свою роль изменить нельзя")).toBeVisible();
  await closePanel(panel);
  for (const width of [1440, 960, 760, 640]) {
    await page.setViewportSize({ width, height: 900 });
    // Подсказка колокольчика у правого края раскрывается внутрь окна.
    await page.getByRole("button", { name: /^Уведомления/ }).hover();
    // Меню сворачивается плавно: мерим, когда экран встал на место.
    await expect.poll(() => page.evaluate(wider), { message: `${width}` }).toEqual([]);
  }
});

test("действия в кассе — у каждого сотрудника: начальные по роли, предел скидки и возврата в карточке (111, 115, 116, ADR-0119)", async ({ page }) => {
  await enter(page);
  await openStaff(page);

  await page.getByRole("table", { name: "Сотрудники" }).getByRole("row", { name: /Марина/ }).locator("a.uk-rowlink").click();
  await expect(page.getByRole("heading", { level: 1, name: /Марина/ })).toBeVisible();
  const till = page.getByRole("region", { name: "Действия в кассе" });
  const line = (name: string) => till.getByRole("button", { name: new RegExp(`^${name}`) });
  await expect(line("Ручная скидка")).toContainText("Разрешено · до 10 %");
  const open = async (name: string) => {
    await line(name).click();
    const w = page.getByRole("dialog", { name });
    await expect(w).toBeVisible();
    return w;
  };
  const save = async (w: Locator) => {
    await w.getByRole("button", { name: "Сохранить" }).click();
    await expect(w).toHaveCount(0);
  };
  // Свой предел одному сотруднику; больше 100 % и пустое поле — ошибка.
  const setMax = async (value: string) => {
    const w = await open("Ручная скидка");
    const max = w.getByLabel(/^Предел скидки/);
    for (const [bad, text] of [["101", /Не больше 100/], ["", /Введите наибольшую скидку/]] as const) {
      await max.fill(bad);
      await w.getByRole("button", { name: "Сохранить" }).click();
      await expect(w.getByText(text)).toBeVisible();
    }
    await max.fill(value);
    await save(w);
  };
  await setMax("12,5");
  await expect(line("Ручная скидка")).toContainText("до 12,5 %");
  await expect(page.getByRole("table", { name: "История" })).toContainText("до 10 % → Разрешено · до 12,5 %");
  await setMax("10");
  await expect(line("Ручная скидка")).toContainText("до 10 %");

  // Изъятие запретили и вернули; у возврата предел по желанию.
  let w = await open("Изъятие наличных");
  await w.getByRole("radio", { name: "Запрещено" }).check();
  await save(w);
  await expect(line("Изъятие наличных")).toContainText("Запрещено");
  w = await open("Изъятие наличных");
  await w.getByRole("radio", { name: "Разрешено" }).check();
  await save(w);
  w = await open("Возврат");
  await w.getByLabel(/^Предел возврата/).fill("50000");
  await save(w);
  await expect(line("Возврат")).toContainText(/Разрешено · до 50\s000\s₸/);
  w = await open("Возврат");
  await w.getByLabel(/^Предел возврата/).fill("");
  await save(w);
  await expect(line("Возврат")).toHaveText(/Разрешено$/);

  await page.evaluate(() => {
    window.location.hash = "#/settings/roles";
  });
  await expect(page.getByText("Скидка ко дню рождения").first()).toBeVisible();
  // Переключателя нет, где она задаётся — сказано (замечание 577).
  await expect(page.getByRole("checkbox", { name: "Ручная скидка", exact: true })).toHaveCount(0);
  await expect(page.getByRole("checkbox", { name: "PIN-код: Ручная скидка" })).toBeVisible();
  await expect(page.getByText("Предел скидки задаётся в карточке сотрудника")).toBeVisible();
  // Размер, с которого спрашивают код, — здесь же (ADR-0142).
  await expect(page.getByText("PIN-код: при любой скидке")).toBeVisible();
  await page.getByRole("button", { name: /^Ручная скидка/ }).click();
  await page.getByRole("button", { name: /^Запрашивать PIN-код/ }).click();
  await page.getByRole("option", { name: /^При скидке больше 10/ }).click();
  await expect(page.getByText(/^PIN-код: при скидке больше 10/)).toBeVisible();
});

test("личный телефон: QR-код и 6 цифр в карточке, отменённый код не подключает (ADR-0117)", async ({ page }) => {
  await enter(page);
  await openStaff(page);
  await page.getByRole("table", { name: "Сотрудники" }).getByText("Татьяна").first().click();
  await page.getByRole("button", { name: "Подключить телефон" }).click();
  await confirmWith(page.getByRole("dialog"), "4821", "Показать код");
  const shown = page.getByRole("dialog", { name: "Личный телефон: Татьяна" });
  await expect(shown.getByRole("img")).toBeVisible();
  const code = ((await shown.getByLabel("Код подключения").textContent()) ?? "").replace(/\s/g, "");
  expect(code).toMatch(/^\d{6}$/);
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  const { code: shop } = (await (await page.request.get(`${API}/sales/phone-page`, { headers: { "x-device-token": device ?? "" } })).json()) as { code: string };
  const check = () => page.request.post(`${API}/phone/check`, { data: { shop, code } });
  expect((await check()).ok()).toBe(true);
  await shown.getByRole("button", { name: "Отменить код" }).click();
  await expect(shown).toHaveCount(0);
  expect((await check()).status()).toBe(422);
});
