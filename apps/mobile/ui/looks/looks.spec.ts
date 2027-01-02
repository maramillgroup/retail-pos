import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { actions, add, bottom, docStep, finish, leave, leftTop, lockedScreen, login, newPin, opener, person, pickGoods, readSeed, register, swipe, tile, typePin } from "../e2e/helpers";
import { fakeSafeArea, Looker, watchFocus } from "./look";

// Каждый экран, окно и форма телефона — на наборе телефонов и во всех темах. Группы независимы: у каждой свой телефон.
type Step = (at: { page: Page; see: Looker; open: (hash: string) => Promise<void> }) => Promise<void>;

function group(id: string, title: string, run: Step, enter = true) {
  test(title, async ({ page }) => {
    await fakeSafeArea(page);
    await watchFocus(page);
    const see = new Looker(page, id, test.info().project.name);
    const traffic = follow(page);
    try {
      if (enter) {
        await page.goto("./");
        await login(page);
        await dismiss(page);
      }
      await run({ page, see, open: opener(page) });
    } catch (e) {
      // До упавшего шага экраны осмотрены: их находки не теряются.
      console.log(id, see.at, String(e).slice(0, 600));
      console.log(await page.locator("body").innerText({ timeout: 2_000 }).then((t) => `${page.url()} ${t.slice(0, 500)}`, () => "страница не отвечает"));
      console.log(await traffic());
      see.save();
      throw e;
    }
    see.finish();
  });
}

/** Последние нажатия и запросы к серверу — для разбора падения: нажатие не дошло до кнопки или сервер не ответил. */
function follow(page: Page): () => Promise<string> {
  const start = Date.now();
  const log: string[] = [];
  const waiting = new Set<Request>();
  const note = (mark: string, r: Request) => {
    const path = new URL(r.url()).pathname;
    if (path.startsWith("/api/")) log.push(`${Date.now() - start} ${mark} ${r.method()} ${path}`);
  };
  page.on("request", (r) => {
    waiting.add(r);
    note(">", r);
  });
  for (const [event, mark] of [["requestfinished", "<"], ["requestfailed", "×"]] as const)
    page.on(event as "requestfinished", (r) => {
      waiting.delete(r);
      note(mark, r);
    });
  const ready = page.addInitScript(() => {
    const seen: string[] = ((window as unknown as { looksClicks: string[] }).looksClicks = []);
    for (const t of ["mousedown", "mouseup", "click"])
      window.addEventListener(
        t,
        (e) => {
          const el = e.target instanceof Element ? e.target : null;
          seen.push(`${t} ${(e as MouseEvent).clientX}:${(e as MouseEvent).clientY} ${el?.tagName ?? ""}.${el?.className ?? ""} ${(el?.textContent ?? "").slice(0, 30)}`);
        },
        true,
      );
  });
  return async () => {
    await ready;
    const clicks = await page
      .evaluate(() => [
        ...(window as unknown as { looksClicks: string[] }).looksClicks.slice(-9),
        `неактивны: ${[...document.querySelectorAll("button:disabled")].map((b) => b.textContent).join(", ")}`,
      ])
      .catch(() => []);
    return ["нажатия:", ...clicks, "запросы:", ...log.slice(-25), `без ответа: ${[...waiting].map((r) => r.url()).join(", ")}`].join("\n");
  };
}

const dialogs = (page: Page) => page.locator(".m-veil, [role=dialog]");
/** Предложение включить Face ID и подобное. */
async function dismiss(page: Page) {
  await page.waitForTimeout(400);
  if (await dialogs(page).count()) await page.keyboard.press("Escape");
}
async function closeAll(page: Page) {
  for (let i = 0; i < 4 && (await dialogs(page).count()); i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(80);
    if (await dialogs(page).count()) await page.goBack();
    await page.waitForTimeout(80);
  }
}

/** Страницы внутри «Фильтров»: варианты каждого поля и свои даты. */
async function filterPages({ page, see }: { page: Page; see: Looker }) {
  const w = page.getByRole("dialog", { name: "Фильтры" });
  const fields = w.locator(".m-select, .m-period .m-ib");
  const n = await fields.count();
  for (let i = 0; i < n; i++) {
    const field = (await fields.nth(i).locator("small").count()) ? await fields.nth(i).locator("small").innerText() : "свои даты";
    await fields.nth(i).click();
    if (!seenFields.has(field)) await see.look(`Фильтры › ${field}`);
    seenFields.add(field);
    // Список под полем закрывает само поле, страницу — «Назад».
    if (await fields.nth(i).getAttribute("aria-expanded")) await fields.nth(i).click();
    else await page.getByRole("dialog").last().getByRole("button", { name: "Назад" }).click();
  }
}
const seenFields = new Set<string>();

/** Значки шапки: каждый открывает окно, лист или форму. */
async function tools(at0: { page: Page; see: Looker }, screen: string) {
  const { page, see } = at0;
  const names = await page.locator(".m-head__tools button:not(:disabled)").and(page.locator(":not(.m-finish > *)")).evaluateAll((all) => all.map((e) => e.getAttribute("aria-label") ?? ""));
  const at = page.url();
  for (const name of names) {
    if (!name || /Сканировать|Поиск|Уведомления/.test(name)) continue;
    await page.locator(".m-head__tools").getByRole("button", { name, exact: true }).first().click();
    await page.waitForTimeout(150);
    if (page.url() !== at || (await dialogs(page).count())) await see.look(`${screen} › ${name}`);
    if (name === "Фильтры") await filterPages(at0);
    await closeAll(page);
    // Правка открывается на той же странице — экран открывается заново.
    await opener(page)("#/home");
    await opener(page)(new URL(at).hash);
    await page.waitForTimeout(200);
  }
}

async function hold(page: Page, row: Locator) {
  const box = await row.boundingBox();
  if (!box) throw new Error("строки нет на экране");
  await page.mouse.move(box.x + 100, box.y + 20);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
}

/** Раздел: подразделы, значки шапки, карточка первой строки с вкладками и действиями. */
async function section(at: Parameters<Step>[0], name: string, hash: string, pages: string[]) {
  const { page, see, open } = at;
  for (const p of pages) {
    const url = `#/${hash}/${p}`;
    await open(url);
    await page.waitForTimeout(250);
    await see.look(`${name} › ${p}`);
    await tools(at, `${name} › ${p}`);
    await open(url);
    const row = page.locator(".m-rows .m-row").first();
    if (!(await row.count())) continue;
    for (const by of [200, -200]) {
      await swipe(page, row, by);
      if (await page.locator(".m-swipe__side:not([hidden])").count()) await see.look(`${name} › ${p}: сдвиг ${by > 0 ? "вправо" : "влево"}`);
      await open("#/home");
      await open(url);
    }
    // Удержание: выбор нескольких строк.
    await hold(page, row);
    await see.look(`${name} › ${p}: выбор`);
    await open("#/home");
    await open(url);
    await row.click();
    await page.waitForTimeout(300);
    await see.look(`${name} › ${p}: карточка`);
    const chips = page.locator(".m-chips button");
    const n = await chips.count();
    for (let i = 1; i < n; i++) {
      await chips.nth(i).click();
      await page.waitForTimeout(150);
      await see.look(`${name} › ${p}: карточка, ${await chips.nth(i).innerText()}`);
    }
    if (n) await chips.first().click();
    await tools(at, `${name} › ${p}: карточка`);
    // Действия внизу: каждое открывает окно, форму или другой экран (ADR-0127).
    const card = page.url();
    const names = await page.locator(".m-foot button:not([aria-disabled])").evaluateAll((all) => all.map((e) => e.getAttribute("aria-label") ?? ""));
    for (const act of names) {
      // Звонок, переписка и камера — вне программы.
      if (/Позвонить|WhatsApp|Сканер/.test(act)) continue;
      await actions(page).getByRole("button", { name: act, exact: true }).click();
      await page.waitForTimeout(700);
      // Карточка товара в документе открывается, когда документ загрузится: до этого осматривать нечего.
      if (page.url().includes("product=")) await expect(page.locator(".uk-sp-bg").last()).toBeVisible();
      if (page.url() !== card || (await dialogs(page).count())) await see.look(`${name} › ${p} › ${act}`);
      await closeAll(page);
      // Документ закрывает свои страницы шагом назад: пусть закончит до перехода.
      await page.waitForTimeout(400);
      await open("#/home");
      await open(new URL(card).hash);
      await page.waitForTimeout(200);
    }
  }
}

/** Форма: сверху донизу; ввод с клавиатурой — в `look`. */
async function form({ page, see }: Parameters<Step>[0], name: string) {
  await page.waitForTimeout(300);
  await see.look(name);
}

group("entry", "подключение, вход, меню, главная, поиск, уведомления", async (at) => {
  const { page, see, open } = at;
  await page.addInitScript(() => sessionStorage.getItem("looks") ?? (localStorage.clear(), sessionStorage.setItem("looks", "1")));
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Подключение телефона" })).toBeVisible();
  await see.look("Подключение телефона");
  await page.getByRole("button", { name: "Войти как владелец" }).click();
  await see.look("Подключение телефона: владелец");
  await page.getByLabel("Название телефона").focus();
  await see.look("Подключение телефона: владелец", true);
  // Телефон сотрудника по коду из его карточки (ADR-0117).
  const codes = "**/api/v1/phone/check";
  await page.route(codes, (r) => r.fulfill({ status: 422, json: { code: "validation", message: "Код устарел, попросите новый" } }));
  await page.goto("./?s=looks");
  await page.getByLabel("Код подключения").focus();
  await see.look("Подключение телефона: код", true);
  await page.getByLabel("Код подключения").fill("482915");
  await expect(page.getByRole("alert")).toBeVisible();
  await see.look("Подключение телефона: код устарел");
  await page.unroute(codes);
  await page.route(codes, (r) => r.fulfill({ json: { store_name: "Магазин женской обуви и сумок на Центральном рынке", display_name: "Александра-Мария К.", new_pin: true } }));
  await page.goto("./?s=another#c=482915");
  const skip = page.getByRole("button", { name: "Продолжить без значка" });
  const invited = page.getByRole("heading", { name: "Александра-Мария К." });
  await expect(skip.or(invited)).toBeVisible();
  if (await skip.count()) {
    await see.look("Подключение телефона: значок на экран «Домой»");
    await skip.click();
  }
  await expect(invited).toBeVisible();
  await see.look("Подключение телефона: свой PIN-код");
  await page.unroute(codes);
  await page.goto("./");
  // Новый магазин и забытый пароль (ADR-0110): писем у проверки нет, ответы сервера — заглушкой.
  const owner = "**/api/v1/owner";
  await page.route(`${owner}/signup`, (r) => (r.request().method() === "GET" ? r.fulfill({ json: { open: true, mail: true } }) : r.fulfill({ status: 422, json: { code: "validation", message: "Неверный код" } })));
  await page.route(`${owner}/code`, (r) => r.fulfill({ status: 204 }));
  await page.reload();
  await page.getByRole("button", { name: "Войти как владелец" }).click();
  await page.getByRole("button", { name: "Забыли пароль?" }).click();
  await see.look("Восстановление пароля: e-mail");
  await page.getByLabel("E-mail владельца").fill("dana@e2e.test");
  await page.getByRole("button", { name: "Отправить код" }).click();
  await expect(page.getByLabel("Код из письма")).toBeVisible();
  await see.look("Восстановление пароля: новый пароль");
  await page.reload();
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("heading", { name: "Новый магазин" })).toBeVisible();
  await see.look("Новый магазин");
  for (const [label, text] of [["Название магазина", "Обувь у дома"], ["Город", "Астана"], ["Ваше имя", "Дана"], ["E-mail", "dana@e2e.test"], [/^Пароль(?! ещё)/, "long-password-1"], ["Пароль ещё раз", "long-password-1"]] as const) await page.getByLabel(label).fill(text);
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByRole("heading", { name: /^Придумайте PIN.код$/ })).toBeVisible();
  await see.look("Новый магазин: PIN-код");
  await newPin(page, "4821");
  await page.getByRole("button", { name: "Далее" }).click();
  await page.getByLabel("Код из письма").fill("123456");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await see.look("Новый магазин: код из письма");
  // Магазинов у владельца несколько.
  const several = [["Обувь у дома", "Астана"], ["Магазин женской обуви и сумок на Центральном рынке", "Усть-Каменогорск"]].map(([name, city], i) => ({ store_id: `00000000-0000-7000-8000-00000000000${i}`, name, city }));
  await page.route("**/api/v1/auth/devices/register/stores", (r) => r.fulfill({ json: several }));
  await page.reload();
  await page.getByRole("button", { name: "Войти как владелец" }).click();
  await page.getByLabel("E-mail").fill("dana@e2e.test");
  await page.getByLabel("Пароль").fill("long-password-1");
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByRole("heading", { name: "Какой магазин подключить?" })).toBeVisible();
  await see.look("Какой магазин подключить");
  await page.getByRole("button", { name: "Добавить магазин" }).click();
  await see.look("Ещё один магазин");
  // Только свои заглушки: остальные перехваты держит сама проверка — вырез и полоса внизу экрана.
  for (const url of [`${owner}/signup`, `${owner}/code`, "**/api/v1/auth/devices/register/stores"]) await page.unroute(url);
  await page.reload();
  await page.getByRole("button", { name: "Войти как владелец" }).click();
  await page.getByLabel("E-mail").fill(readSeed().email);
  await page.getByLabel("Пароль").fill(readSeed().password);
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByRole("heading", { name: "Чей это телефон?" })).toBeVisible();
  await see.look("Чей это телефон");
  await page.getByRole("button", { name: /^Чей это телефон/ }).click();
  await see.look("Чей это телефон: сотрудник");
  // Телефон с Face ID или отпечатком: у цифр одна кнопка — бейдж, а когда Face ID включён, его значок (замечание 1142).
  await page.addInitScript(() => void Object.assign(window, { PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true) } }));
  await register(page, "Вид: личный", "Дарья");
  await expect(page.getByRole("button", { name: "Отсканируйте свой бейдж" })).toBeVisible();
  await see.look("Вход: личный телефон");
  const lock = "**/auth/lock-screen/users";
  await page.route(lock, async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, json: ((await r.json()) as object[]).map((u) => ({ ...u, face: true })) });
  });
  await page.reload();
  const face = page.getByRole("button", { name: /^Войти по/ });
  await expect(face).toBeVisible();
  await see.look("Вход: Face ID включён");
  await page.route("**/auth/login/face/start", (route) => route.fulfill({ status: 500, json: {} }));
  await face.click();
  await expect(page.getByRole("button", { name: "Войти по бейджу" })).toBeVisible();
  await see.look("Вход: Face ID не сработал");
  await page.unroute(lock);
  await page.evaluate(() => localStorage.clear());
  await register(page, "Вид: вход");
  await see.look("Вход: общий телефон");
  await person(page).click();
  await see.look("Вход: выбор сотрудника");
  await page.getByRole("radio", { name: /Дарья/ }).click();
  await typePin(page, readSeed().pin === "0000" ? "1111" : "0000");
  await expect(page.getByRole("alert")).toBeVisible();
  await see.look("Вход: неверный PIN-код");
  const pins = "**/api/v1/auth/login/pin";
  await page.route(pins, (r) => r.fulfill({ status: 423, json: { code: "locked", message: "Слишком много попыток", retry_after: 272 } }));
  await typePin(page, "0002");
  await expect(page.getByRole("timer")).toBeVisible();
  await see.look("Вход: пауза после неверных PIN-кодов");
  await page.unroute(pins);
  await page.reload();
  await login(page);
  await page.waitForTimeout(400);
  if (await dialogs(page).count()) await see.look("Предложение Face ID");
  await closeAll(page);
  await open("#/home");
  await see.look("Главная");
  // Меню сотрудника, «Мой профиль», смена сотрудника и блокировка (макеты, страницы 3–5).
  await page.locator(".m-me").click();
  await see.look("Меню сотрудника");
  await page.getByRole("button", { name: "Мой профиль" }).click();
  await see.look("Мой профиль");
  await page.getByRole("button", { name: /^Сменить PIN.код$/ }).click();
  await see.look("Мой профиль: смена PIN-кода");
  await closeAll(page);
  await open("#/home");
  await page.locator(".m-me").click();
  await page.getByRole("button", { name: "Сменить сотрудника" }).click();
  await expect(page.getByRole("heading", { name: "Смена сотрудника" })).toBeVisible();
  await expect(page.locator(".m-entry__who")).toContainText("Выберите");
  await see.look("Смена сотрудника");
  await page.getByRole("button", { name: "Назад" }).click();
  await leave(page);
  await expect(lockedScreen(page)).toBeVisible();
  await expect(page.locator(".m-entry__who")).toContainText("Дарья");
  await see.look("Программа заблокирована");
  await login(page);
  // Личный телефон: на «Главной» нет кружка сотрудника, «Мой профиль» — в «Персонале».
  await expect(bottom(page)).toBeVisible();
  await tile(page, "Персонал");
  await page.getByRole("navigation", { name: "Персонал" }).getByRole("button", { name: "Мой профиль" }).click();
  await see.look("Персонал › Мой профиль");
  await open("#/search");
  await see.look("Поиск");
  await page.getByRole("searchbox").fill("туфли");
  await page.waitForTimeout(600);
  await see.look("Поиск: найдено", true);
  await open("#/notifications");
  await see.look("Уведомления");
}, false);

group("stock-a", "Склад: товары, приёмки, списания", (at) => section(at, "Склад", "stock", ["products", "receipts", "writeoffs"]));
group("stock-b", "Склад: переоценки, инвентаризация, места", (at) => section(at, "Склад", "stock", ["revaluations", "inventory", "places"]));
group("partners", "Контрагенты", (at) => section(at, "Контрагенты", "partners", ["customers", "suppliers"]));
group("history", "«История» шести разделов", async (at) => {
  for (const [name, hash] of [["Склад", "stock"], ["Продажи", "sales"], ["Контрагенты", "partners"], ["Финансы", "money"], ["Персонал", "staff"], ["Настройки", "settings"]]) await section(at, name, hash, ["history"]);
});
group("sales", "Продажи", (at) => section(at, "Продажи", "sales", ["checks", "promos", "orders"]));
group("money", "Финансы, аналитика", async (at) => {
  await section(at, "Финансы", "money", ["cash", "expenses", "profit"]);
  await section(at, "Аналитика", "analytics", ["overview", "goods", "stock", "sizes", "sellers"]);
});
group("staff", "Персонал, помощник", async (at) => {
  await section(at, "Персонал", "staff", ["employees", "timesheet", "me"]);
  await section(at, "Помощник", "assistant", ["", "kb", "tickets"]);
});

group("forms", "формы «+»", async (at) => {
  for (const [hash, name] of [
    ["partners/suppliers?new=1", "Новый поставщик"],
    ["stock/places?new=place", "Новое место"],
    ["stock/places?new=rack", "Новый стеллаж"],
    ["stock/inventory?new=1", "Новая инвентаризация"],
    ["sales/promos?new=1", "Новая акция"],
    ["sales/orders?new=1", "Новый заказ"],
    ["partners/customers?new=1", "Новый покупатель"],
    ["money/expenses?new=1", "Новый расход"],
    ["staff/employees?new=1", "Новый сотрудник"],
  ] as const) {
    await at.open(`#/${hash}`);
    await form(at, name);
    // Выбор из списка: окно открывается от поля.
    const pick = at.page.locator('.m-desk [aria-haspopup="listbox"]:not(:disabled), .m-desk [role=combobox]:not(:disabled)').first();
    if (await pick.count()) {
      await pick.click();
      await at.page.waitForTimeout(150);
      await at.see.look(`${name}: выбор из списка`);
      await at.page.keyboard.press("Escape");
    }
    await closeAll(at.page);
  }
});

for (const [id, tabs] of [
  ["settings-a", ["company", "general", "security", "roles", "phone"]],
  ["settings-b", ["print", "customers", "assist", "sync", "look", "notify"]],
] as const)
  group(id, `Настройки: ${tabs.join(", ")}`, async (at) => {
    const { page, see, open } = at;
    const entries = page.locator(".uk-set-entry b");
    for (const tab of tabs) {
      const back = `#/settings/${tab}`;
      await open(back);
      await page.waitForTimeout(300);
      await see.look(`Настройки › ${tab}`);
      const names = await entries.allInnerTexts();
      for (const name of names) {
        await page.locator(".uk-set-entry", { has: page.getByText(name, { exact: true }) }).first().click();
        await page.waitForTimeout(250);
        await see.look(`Настройки › ${tab} › ${name}`);
        const inner = await entries.allInnerTexts();
        const own = page.url();
        for (const deep of inner.slice(0, name === "Продавец" ? 20 : 2)) {
          await page.locator(".uk-set-entry", { has: page.getByText(deep, { exact: true }) }).first().click();
          await page.waitForTimeout(200);
          await see.look(`Настройки › ${tab} › ${name} › ${deep}`);
          await page.evaluate((h) => (window.location.href = h), own);
          await page.waitForTimeout(150);
        }
        await open(back);
        await page.waitForTimeout(150);
      }
    }
  });

group("docs", "документы по шагам: приёмка, списание, переоценка", async (at) => {
  const { page, see, open } = at;
  for (const [list, name] of [
    ["receipts", "Новая приёмка"],
    ["writeoffs", "Новое списание"],
    ["revaluations", "Новая переоценка"],
  ] as const) {
    await open(`#/stock/${list}`);
    if (list === "receipts") {
      await page.locator(".m-head").getByRole("button", { name: "Добавить" }).click();
      await see.look("Приёмка: способ");
      await closeAll(page);
    }
    await add(page, name);
    // Новый документ открывает «Добавить товар» (ADR-0149).
    await expect(page.locator(".uk-sp")).toBeVisible();
    await form(at, `${name}: добавить товар`);
    if (list !== "receipts") {
      // Отмечены два товара: размеры или цена всем сразу.
      const goods = page.locator(list === "writeoffs" ? ".uk-sp .m-ck" : ".uk-sp .m-row");
      for (const i of [0, 1]) await goods.nth(i).click();
      await see.look(`${name}: отмечены товары`);
      await finish(page).click();
      await form(at, `${name}: несколько товаров`);
      await leftTop(page).click();
      // Вернулись к выбору: отметки прежние, снимаем и открываем один товар.
      for (const i of [0, 1]) await goods.nth(i).click();
      await pickGoods(page, "туфли");
      await expect(page.locator(".uk-szt, .uk-rv-price").first()).toBeVisible();
      await form(at, `${name}: товар выбран`);
    }
    for (let i = 0; i < 4 && (await page.locator(".uk-sp").count()); i++) {
      await leftTop(page).click();
      await page.waitForTimeout(200);
      // Отмеченное не потеряно: «Добавить выбранные товары?».
      const drop = page.getByRole("button", { name: "Не добавлять" });
      if (await drop.count()) await drop.click();
    }
    const steps = page.getByRole("navigation", { name: "Разделы документа" });
    await expect(steps).toBeVisible();
    for (const s of ["Данные", "Товары"]) {
      await docStep(page, s).click();
      await form(at, `${name}: ${s}`);
    }
    // Черновик с товарами: строки, выбор нескольких, данные.
    await open(`#/stock/${list}`);
    const filled = page.locator(".m-rows .m-row", { hasText: "Черновик" }).filter({ hasText: /пар/ });
    if (await filled.count()) {
      await filled.first().click();
      await expect(page.locator(".m-steps .m-row").first()).toBeVisible();
      await see.look(`${name}: черновик с товарами`);
      await hold(page, page.locator(".m-steps .m-row").first());
      await see.look(`${name}: выбор товаров`);
      await leftTop(page).click();
      await docStep(page, "Данные").click();
      await see.look(`${name}: данные черновика`);
    }
    if (list !== "receipts") continue;
    // Загрузка из Excel: файл, столбцы, строки, итог с кнопкой (замечание 1149).
    await open(`#/stock/${list}`);
    await add(page, "Новая приёмка из Excel");
    await expect(page.getByText("Скачайте шаблон")).toBeVisible();
    await see.look(`${name}: из Excel`);
    const csv = ["Название;Категория;Группа;Размеры;Цена продажи", "Туфли из файла;Обувь;Проверка;36, 37×2;20000", "Туфли без цены;Обувь;Проверка;38;"].join("\n");
    await page.getByLabel("Файл приёмки").setInputFiles({ name: "остатки.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf8") });
    await expect(page.getByRole("dialog")).toContainText("Группа");
    await form(at, `${name}: столбцы файла`);
    await page.getByRole("button", { name: "Проверить строки" }).click();
    await expect(page.getByRole("button", { name: /^Добавить 1 / })).toBeEnabled();
    await form(at, `${name}: строки файла`);
    await page.route("**/import", (r) => r.abort());
    await page.getByRole("button", { name: /^Добавить 1 / }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await see.look(`${name}: строки не добавились`);
    await page.unroute("**/import");
  }
});

group("order", "новый заказ: товары, размеры, данные", async (at) => {
  const { page, see, open } = at;
  await open("#/sales/orders?new=1");
  await page.locator(".uk-sp .m-ck").first().click();
  await see.look("Новый заказ: отмечен товар");
  await finish(page).click();
  await form(at, "Новый заказ: размеры");
  await page.locator(".uk-stepper__btn").nth(1).click();
  await finish(page).click();
  await form(at, "Новый заказ: товары");
  await page.locator(".uk-ftabs button").nth(1).click();
  await form(at, "Новый заказ: данные");
});

group("rows", "вид списков: поля строки, все поля сразу, выбор черновиков", async ({ page, see, open }) => {
  await open("#/settings/phone");
  await page.getByRole("button", { name: /Что показывать в строке/ }).click();
  await see.look("Вид списков");
  const names = await page.getByRole("dialog").last().getByRole("button").allInnerTexts();
  for (const name of names.filter((n) => ["Товары", "Приёмка", "Поставщики", "Чеки", "Сотрудники"].includes(n))) {
    await page.getByRole("dialog").last().getByRole("button", { name, exact: true }).click();
    const all = page.getByRole("dialog").last().getByRole("switch");
    await expect(all.first()).toBeVisible();
    // Все поля сразу — самая длинная строка списка.
    for (const s of await all.all()) if ((await s.getAttribute("aria-checked")) === "false") await s.click();
    await see.look(`Вид списков › ${name}`);
    await page.getByRole("dialog").last().getByRole("button", { name: "Назад" }).click();
  }
  await closeAll(page);
  for (const [hash, name] of [["stock/products", "Товары"], ["stock/receipts", "Приёмка"], ["partners/suppliers", "Поставщики"], ["sales/checks", "Чеки"], ["staff/employees", "Сотрудники"]] as const) {
    await open(`#/${hash}`);
    await page.waitForTimeout(300);
    await see.look(`${name}: все поля`);
  }
});

group("till", "касса: смена, чек, оплата, возврат, закрытие", async (at) => {
  const { page, see, open } = at;
  const win = (name: string | RegExp) => page.getByRole("dialog", { name });
  await open("#/pos");
  // Касса загрузилась: смены нет — окно открытия, есть — её строка. Раньше решать нельзя: окно пропускалось.
  await expect(win("Открытие смены").or(page.locator(".m-till").getByText(/^Смена № [^·]+$/))).toBeVisible();
  if (await win("Открытие смены").count()) {
    await see.look("Касса: открытие смены");
    await win("Открытие смены").getByRole("button", { name: "Открыть смену" }).click();
  }
  await expect(page.locator(".m-till").getByText(/^Смена № [^·]+$/)).toBeVisible();
  await see.look("Касса: пустой чек");
  const part = (name: string) => page.getByRole("navigation", { name: "Разделы кассы" }).getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: "Поиск", exact: true }).click();
  await page.getByRole("searchbox").fill("кож");
  const size = page.locator(".m-sizes button", { has: page.locator("small", { hasText: /^[1-9]/ }) }).first();
  await size.waitFor();
  await see.look("Касса: поиск товара", true);
  await size.click();
  const item = page.locator(".m-pos > .m-scroll .m-item");
  await expect(item).toHaveCount(1);
  await see.look("Касса: чек с товаром");
  // Раскрывается на месте: скидка на товар, продавец, покупатель с QR-кодом, акция (ADR-0145).
  await page.locator(".m-goods__name").click();
  await expect(page.getByRole("region", { name: "Скидка", exact: true })).toBeVisible();
  await see.look("Касса: скидка на товар");
  await page.goBack();
  const seller = page.getByRole("button", { name: "Продавец" });
  if (await seller.count()) {
    await seller.click();
    await see.look("Касса: продавец");
    await page.getByRole("option").last().click();
  }
  await page.getByRole("button", { name: /^Покупатель/ }).click();
  await see.look("Касса: покупатель");
  await page.goBack();
  await page.getByRole("button", { name: /^Акция или скидка/ }).click();
  await see.look("Касса: акция или скидка");
  await page.goBack();
  // Отложенный чек: строка, чек с кнопками, вопрос об удалении; потом чек возвращается.
  await part("Отложенные").click();
  await see.look("Касса: отложить чек");
  await page.getByRole("button", { name: /^Отложить/ }).click();
  await page.locator(".m-chk").waitFor();
  await see.look("Касса: отложенные");
  await page.locator(".m-chk").click();
  const held = win("Отложенный чек");
  await held.locator(".m-item").waitFor();
  await see.look("Касса: отложенный чек");
  await held.getByRole("button", { name: "Удалить", exact: true }).click();
  await see.look("Касса: удалить отложенный чек");
  await held.getByRole("button", { name: "Отмена" }).click();
  await held.getByRole("button", { name: "Продолжить" }).click();
  await expect(item).toHaveCount(1);
  await part("Смена").click();
  await expect(page.getByText("В кассе по программе", { exact: true })).toBeVisible();
  await see.look("Касса: смена");
  for (const name of ["Внесение", "Изъятие"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await see.look(`Касса: ${name}`);
    await page.goBack();
  }
  await part("Продажа").click();
  await page.getByRole("button", { name: "Оплатить" }).click();
  for (const way of await win(/^Оплата/).getByRole("radio").allInnerTexts()) {
    await page.getByRole("dialog").last().getByRole("radio", { name: way, exact: true }).click();
    await page.waitForTimeout(150);
    await see.look(`Оплата: ${way}`);
    const f = page.getByRole("dialog").last().locator("input:visible").first();
    if (await f.count()) {
      await f.focus();
      await see.look(`Оплата: ${way}`, true);
    }
  }
  await page.getByRole("dialog").last().getByRole("radio", { name: "Наличные" }).click();
  await page.getByRole("dialog").last().getByLabel("Получено от покупателя").fill("90000");
  await page.getByRole("button", { name: "Провести оплату" }).click();
  await expect(win(/^Чек № .+ проведён$/)).toBeVisible();
  await see.look("Чек проведён");
  await win(/^Чек № .+ проведён$/).getByRole("button", { name: "Готово" }).click();
  await part("Чеки").click();
  await page.locator(".m-chk").first().waitFor();
  await see.look("Касса: чеки смены");
  await page.locator(".m-chk", { hasText: "Чек № " }).first().click();
  await win(/^Чек № /).locator(".m-item").first().waitFor();
  await see.look("Касса: чек");
  await page.goBack();
  await part("Возврат").click();
  await page.locator(".m-chk").first().waitFor();
  await see.look("Касса: возврат, чеки");
  await page.locator(".m-chk").first().click();
  const back = win(/^Возврат по чеку/);
  await back.locator(".m-item").first().waitFor();
  await see.look("Касса: возврат по чеку");
  await back.getByRole("button", { name: "Причина возврата" }).click();
  await page.getByRole("option", { name: "Другое" }).click();
  await see.look("Касса: возврат, своя причина");
  await page.goBack();
  // Вчерашняя смена не закрыта: касса сразу просит её закрыть (ADR-0129).
  await page.route("**/pos/state", async (r) => {
    const res = await r.fetch();
    const b = (await res.json()) as { shift: object | null };
    await r.fulfill({ response: res, json: { ...b, shift: b.shift && { ...b.shift, overdue: true } } });
  });
  await open("#/home");
  await open("#/pos");
  await expect(win("Закрытие смены")).toContainText("не закрыта");
  await see.look("Касса: вчерашняя смена не закрыта");
  await page.unroute("**/pos/state");
  await open("#/home");
  await open("#/pos");
  await expect(page.locator(".m-till").getByText(/^Смена № [^·]+$/)).toBeVisible();
  // Последний в кассе: «Закончить» ведёт к закрытию смены (замечание 903).
  await part("Смена").click();
  await page.getByRole("button", { name: /^На смене: / }).click();
  await see.look("На смене");
  await page.getByRole("region", { name: "На смене", exact: true }).getByRole("button", { name: /^Закончить: / }).first().click();
  const w = win("Закрытие смены");
  await see.look("Закрытие смены");
  const expected = w.locator(".uk-rmk__row", { hasText: "Должно быть" }).locator("span").nth(1);
  await w.getByLabel("Посчитано в кассе").fill((await expected.innerText()).replace(/[^\d,]/g, ""));
  await see.look("Закрытие смены: посчитано", true);
  const sum = await w.getByLabel("Посчитано в кассе").inputValue();
  await w.getByLabel("Посчитано в кассе").fill("1");
  await expect(w.getByText("Причина расхождения", { exact: true })).toBeVisible();
  await see.look("Закрытие смены: не сошлось");
  await w.getByLabel("Посчитано в кассе").fill(sum);
  await expect(w.getByText("сходится", { exact: true })).toBeVisible();
  await w.getByRole("button", { name: /^Z-отчёт внешней кассы/ }).click();
  await see.look("Закрытие смены: Z-отчёт");
  await w.getByRole("button", { name: "Закрыть смену" }).click();
  // Плашки при съёмке невидимы — ищем саму плашку.
  await expect(page.locator(".m-toast").filter({ hasText: /^Смена № .+ закрыта$/ })).toBeAttached();
  await see.look("Смена закрыта");
});

// Окна, где вместе с PIN-кодом есть другие поля, и кнопка Face ID в них (замечания 951, 964).
group("confirm", "подтверждения: PIN-код, Face ID, причина", async ({ page, see, open }) => {
  // Телефон, на котором Face ID включил вошедший: кнопка видна в каждом окне подтверждения.
  await page.addInitScript(() => Object.assign(window, { PublicKeyCredential: { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true) } }));
  await page.route("**/api/v1/auth/face", async (route) => {
    const me = await route.fetch({ url: route.request().url().replace(/face$/, "me") });
    const { user_id, display_name } = (await me.json()) as { user_id: string; display_name: string };
    await route.fulfill({ json: { user_id, display_name } });
  });
  await page.goto("./");
  await login(page);
  await dismiss(page);
  const face = page.getByRole("dialog").getByRole("button", { name: /^(По отпечатку|Подтвердить по Face ID)$/ });
  await open("#/settings/roles");
  await page.getByRole("button", { name: /^Продавец/ }).first().click();
  await page.getByRole("button", { name: "Скидки", exact: true }).click();
  await page.locator('.m-desk [role="switch"], .m-desk input[type="checkbox"]').first().click();
  await see.look("Права: роль изменена");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(face).toBeVisible();
  await see.look("Права: PIN-код");
  await closeAll(page);
  for (const [name, hash] of [
    ["Приёмка", "receipts"],
    ["Списание", "writeoffs"],
    ["Переоценка", "revaluations"],
  ] as const) {
    await open(`#/stock/${hash}`);
    await page.locator(".m-row", { hasText: /Проведен[ао]/ }).last().click();
    await actions(page).getByRole("button", { name: /Отменить проведение/ }).click();
    // Окно открывается, когда загрузится документ: до этого осматривать нечего.
    await expect(dialogs(page).last()).toBeVisible();
    await see.look(`${name}: отмена проведения`);
    const why = page.getByRole("dialog").last().getByLabel(/^Причина/);
    if (await why.count()) {
      await why.first().click();
      await page.getByRole("option", { name: "Другое" }).click();
      await see.look(`${name}: отмена проведения, своя причина`);
    }
    await closeAll(page);
  }
  await open("#/settings/phone");
  await page.getByRole("button", { name: "Значок с логотипом магазина" }).click();
  await see.look("Этот телефон: значок с логотипом");
  await closeAll(page);
  await page.getByRole("button", { name: "Отключить телефон от магазина" }).click();
  await expect(face).toBeVisible();
  await see.look("Отключение телефона");
  await closeAll(page);
  // «Добавить на смену»: список, PIN-код и кнопка вместе.
  await open("#/pos");
  const start = page.getByRole("button", { name: "Открыть смену" });
  const shift = page.locator(".m-till").getByText(/^Смена № [^·]+$/);
  await expect(start.or(shift)).toBeVisible();
  if (await start.count()) await start.click();
  await expect(shift).toBeVisible();
  await page.getByRole("navigation", { name: "Разделы кассы" }).getByRole("button", { name: "Смена", exact: true }).click();
  await page.getByRole("button", { name: /^На смене: / }).click();
  await page.getByRole("region", { name: "На смене", exact: true }).getByRole("button", { name: "Добавить" }).click();
  const crew = page.getByRole("dialog", { name: "Добавить на смену" });
  await see.look("Добавить на смену");
  await crew.getByLabel("Сотрудник").first().click();
  await page.getByRole("option", { name: /Татьяна/ }).click();
  await see.look("Добавить на смену: выбран", true);
}, false);

// Вход по временному PIN-коду: «Задайте свой PIN-код» (замечание 1103).
group("own-pin", "свой PIN-код вместо временного", async ({ page, see }) => {
  await page.route("**/api/v1/auth/me", async (route) => route.fulfill({ json: { ...((await (await route.fetch()).json()) as object), must_change_pin: true } }));
  await page.goto("./");
  await login(page).catch(() => undefined);
  await expect(page.getByRole("heading", { name: /^Задайте свой PIN.код$/ })).toBeVisible();
  await see.look("Свой PIN-код");
  await page.locator(".uk-pin-input button").nth(1).click();
  await see.look("Свой PIN-код: второе поле");
}, false);

// Ответ на запрос разрешения (ADR-0121): сам запрос подставлен — его шлёт касса другого сотрудника.
group("answer", "разрешить или отклонить запрос из кассы", async ({ page, see, open }) => {
  const ask = {
    id: "01900000-0000-7000-8000-000000000001",
    permission: "pos.discount",
    title: "Скидка",
    lines: [
      { label: "Ботинки женские зимние на шнуровке, чёрный, 38", value: "128 900 ₸" },
      { label: "Со скидкой", value: "116 010 ₸" },
    ],
    amount: 1_289_000,
    percent_bp: 1000,
    asked_by: "Александра К.",
    device: "Касса у входа",
    asked_at: new Date().toISOString(),
    status: "waiting",
    to: ["Дарья С."],
    decided_by: null as string | null,
    decided_by_id: null,
    decided_via: null,
    decided_at: null,
  };
  await page.route("**/api/v1/auth/asks/*", (r) => r.fulfill({ json: ask }));
  await open(`#/ask/${ask.id}`);
  const allow = page.getByRole("button", { name: "Разрешить" });
  await expect(allow).toBeVisible();
  await see.look("Запрос разрешения");
  await allow.click();
  await see.look("Запрос разрешения: подтверждение");
  await page.getByRole("button", { name: "Закрыть" }).last().click();
  Object.assign(ask, { status: "allowed", decided_by: "Марина" });
  await expect(page.getByText("Разрешает: Марина")).toBeVisible({ timeout: 10_000 });
  await see.look("Запрос разрешения: уже ответили");
});
