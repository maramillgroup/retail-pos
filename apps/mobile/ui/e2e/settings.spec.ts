import { expect, request, test, type Page } from "@playwright/test";
import { confirmPin, fits, login, opener, register, watch } from "./helpers";

// «Настройки» (макет телефона): вкладка — список, внутри — только выбранное, параметры те же, что на компьютере.
test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;
const entries = () => page.locator(".uk-set-entry b");
const enter = (name: string) => page.locator(".uk-set-entry", { has: page.getByText(name, { exact: true }) }).click();
const title = (name: string) => expect(page.locator(".m-head").getByText(name, { exact: true })).toBeVisible();
const back = () => page.getByRole("button", { name: "Назад" }).click();

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Настройки на телефоне");
  await login(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

// Замечание 1143: значок на экране «Домой» — логотип магазина, подпись — его название.
test("подключённый телефон ставит на экран «Домой» значок и название своего магазина", async () => {
  const head = () => page.evaluate(() => ({ manifest: document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href ?? "", title: document.title }));
  const { manifest, title } = await head();
  const made = (await (await page.request.get(manifest)).json()) as { name: string; start_url: string; icons: { src: string }[] };
  expect(made.name).toBe(title);
  expect(title).not.toBe("Учёт магазина");
  expect((await page.request.get(new URL(made.icons[0]?.src ?? "", manifest).href)).headers()["content-type"]).toBe("image/png");
  // Ссылка со значком открывает то же и на телефоне, который ещё не подключали.
  const fresh = await request.newContext();
  expect(await (await fresh.get(new URL(made.start_url, manifest).href)).text()).toContain(`<title>${title}</title>`);
  await fresh.dispose();

  await open("#/settings/phone");
  await page.getByRole("button", { name: "Значок с логотипом магазина" }).click();
  const sheet = page.getByRole("dialog", { name: "Значок с логотипом магазина" });
  await expect(sheet.getByRole("listitem").first()).toContainText(test.info().project.name === "iphone" ? "«Поделиться»" : "«Добавить на главный экран»");
  await sheet.getByRole("button", { name: "Закрыть" }).click();
});

test("вкладка — список страниц, внутри только выбранная, «Назад» возвращает к списку", async () => {
  await open("#/settings/company");
  await expect(entries()).toHaveText(["Магазин", "Организация", "Банковские реквизиты", "Контакты для покупателей"]);
  await fits(page, "Профиль компании");
  for (const name of ["Магазин", "Организация"]) {
    await enter(name);
    await title(name);
    await expect(page.locator(".uk-set-group")).toHaveCount(1);
    await expect(entries()).toHaveCount(0);
    await back();
    await expect(entries()).toHaveCount(4);
  }
  // «Общие» — числа, инвентаризация (ADR-0147) и регион; «Продажи сотрудников» — с покупателями (ADR-0112).
  await open("#/settings/general");
  await expect(entries()).toHaveText(["Числа и округление", "Инвентаризация", "Регион и язык"]);
  await open("#/settings/customers");
  await expect(entries().first()).toHaveText("Продажи сотрудников");
  await open("#/settings/company");
});

test("правка сохраняется и видна после возврата", async () => {
  // У проверок одна база: прежнее значение не сохраняется второй раз.
  const city = test.info().project.name === "android" ? "Караганда" : "Шымкент";
  await enter("Магазин");
  await page.getByRole("button", { name: /^Город/ }).click();
  await page.getByRole("textbox", { name: "Город" }).fill(city);
  // Значение видно сразу, а на сервер уходит следом — перечитываем, когда сохранилось.
  const saved = page.waitForResponse((r) => r.request().method() !== "GET" && r.url().includes("/company"));
  await page.getByRole("textbox", { name: "Город" }).press("Enter");
  expect((await saved).ok()).toBe(true);
  await expect(page.getByRole("button", { name: /^Город/ })).toContainText(city);
  await back();
  await open("#/settings/security");
  await open("#/settings/company");
  await enter("Магазин");
  await expect(page.getByRole("button", { name: /^Город/ })).toContainText(city);
});

test("роль: список ролей, группы прав, правка с PIN-кодом", async () => {
  await open("#/settings/roles");
  await expect(entries()).toHaveText(["Владелец", "Управляющий", "Продавец"]);
  await enter("Продавец");
  await page.getByRole("button", { name: "Склад", exact: true }).or(page.getByRole("tab", { name: "Склад" })).last().click();
  await enter("Операции");
  await title("Операции");
  const right = page.getByRole("checkbox", { name: "Провести приёмку", exact: true });
  const was = await right.isChecked();
  await page.locator(".uk-nset-ev", { hasText: "Провести приёмку" }).locator("label, input").first().click();
  await expect(right).toBeChecked({ checked: !was });
  // Несохранённое остаётся при возврате к группам роли.
  await back();
  const save = page.getByRole("button", { name: "Сохранить роль" });
  await expect(save).toBeVisible();
  // 901: строка нового уведомления не ложится на «Сохранить роль», где бы кнопка ни стояла.
  const over = await page.evaluate(() => {
    const news = document.createElement("button");
    news.className = "m-toast";
    news.dataset.news = "true";
    news.textContent = "Подключён компьютер";
    document.querySelector(".m-app")?.append(news);
    const a = news.getBoundingClientRect();
    const b = document.querySelector(".uk-set-dock")?.getBoundingClientRect();
    news.remove();
    return !b || (a.top < b.bottom && b.top < a.bottom);
  });
  expect(over).toBe(false);
  await save.click();
  await confirmPin(page);
  await expect(page.getByText(/^Роль .*Продавец.* сохранена/)).toBeVisible();
  await enter("Операции");
  await expect(right).toBeChecked({ checked: !was });
});

test("уведомления: разделы, «Кому», сводки, «Мои уведомления»; ссылка из «Связи» открывает нужное событие", async () => {
  await open("#/settings/notify");
  await expect(entries()).toHaveText(["Касса и продажи", "Склад", "Персонал и финансы", "Система", "Сводки", "Мои уведомления"]);
  await enter("Сводки");
  await expect(page.locator(".uk-set-group")).toHaveCount(1);
  await back();
  await enter("Мои уведомления");
  await expect(page.locator(".uk-set-group")).toHaveCount(1);
  await expect(entries()).toHaveCount(0);
  await back();
  await enter("Касса и продажи");
  await title("Касса и продажи");
  await expect(page.locator(".uk-nset-type").first()).toBeVisible();
  await page.getByRole("button", { name: /^Крупный возврат/ }).click();
  await page.getByRole("button", { name: /^Кому:/ }).click();
  await expect(page.getByRole("option", { name: "Управляющий" })).toBeVisible();
  await fits(page, "«Кому»");
  await page.keyboard.press("Escape");
  await open("#/settings/notify?event=staff.wrong_pin");
  await expect(page.getByRole("button", { name: /^Неверный PIN.код/ })).toHaveAttribute("aria-expanded", "true");
  await back();
});

test("«Внешний вид» и «Связь»: слова про телефон, а не про компьютер", async () => {
  for (const tab of ["company", "general", "security", "print", "customers", "assist", "sync", "look"]) {
    await open(`#/settings/${tab}`);
    await expect(entries().first()).toBeVisible();
    const names = await entries().allInnerTexts();
    for (const name of names) {
      await enter(name);
      await title(name);
      if (["sync", "look", "company", "general"].includes(tab)) await expect(page.locator(".m-desk")).not.toContainText(/компьютер/i);
      await fits(page, `${tab} › ${name}`);
      await back();
      await expect(entries().first()).toBeVisible();
    }
  }
});
