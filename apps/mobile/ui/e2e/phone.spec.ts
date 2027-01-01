import { expect, test, type Page } from "@playwright/test";
import { bottom, fits, leave, lockedScreen, login, person, pickPerson, readSeed, register, tile, typePin, watch } from "./helpers";

test.describe.configure({ mode: "serial" });
let page: Page;
let errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watch(page);
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

test("подключение и вход: неверный PIN-код не пускает, верный открывает программу", async () => {
  await register(page);
  await fits(page, "вход");
  await pickPerson(page, /Дарья/);
  await typePin(page, readSeed().pin === "0000" ? "1111" : "0000");
  await expect(page.getByRole("alert")).toContainText(/Неверный PIN.код/);
  await login(page);
});

test("меню внизу и плитки: у владельца все разделы, каждый подраздел открывается без ошибок", async () => {
  test.setTimeout(180_000);
  await expect(bottom(page).getByRole("button")).toHaveText([/Главная$/, /Сканер$/, /Касса$/, /Помощник$/, /Уведомления$/]);
  // Кнопки меню — одной ширины, касса посередине экрана.
  const boxes = await bottom(page).getByRole("button").evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [r.width, r.left + r.width / 2]));
  expect(Math.max(...boxes.map((b) => b[0] ?? 0)) - Math.min(...boxes.map((b) => b[0] ?? 0))).toBeLessThan(1);
  expect(Math.abs((boxes[2]?.[1] ?? 0) - (page.viewportSize()?.width ?? 0) / 2)).toBeLessThan(1);
  await expect(page.getByRole("navigation", { name: "Разделы" }).getByRole("button")).toHaveText(["Продажи", "Склад", "Контрагенты", "Финансы", "Аналитика", "Персонал", "Настройки"]);
  await fits(page, "меню");
  for (const section of ["Продажи", "Склад", "Контрагенты", "Финансы", "Аналитика", "Персонал", "Помощник", "Настройки"]) {
    if (section === "Помощник") await bottom(page).getByRole("button", { name: section }).click();
    else await tile(page, section);
    await expect(bottom(page), section).toBeVisible();
    const chips = page.getByRole("navigation", { name: section, exact: true });
    await expect(chips).toBeVisible();
    const names = await chips.getByRole("button").allInnerTexts();
    expect(names.length, section).toBeGreaterThan(0);
    for (const name of names) {
      await chips.getByRole("button", { name, exact: true }).click();
      await expect(chips.locator("[aria-current]")).toHaveText(name);
      await expect(page.locator(".m-loading")).toHaveCount(0);
      await page.waitForTimeout(250);
      await expect.soft(page.locator(".m-failed"), `${section} › ${name}`).toHaveCount(0);
      await fits(page, `${section} › ${name}`);
      expect.soft(errors.splice(0), `${section} › ${name}`).toEqual([]);
    }
    // Стрелка из раздела ведёт на «Главную»: там остальные разделы.
    await page.getByRole("button", { name: "Назад" }).click();
    await expect(page.getByRole("navigation", { name: "Разделы" }), section).toBeVisible();
  }
});

test("967: повернули телефон и вернули — страница на месте, меню и «Настройки» нажимаются", async () => {
  const size = page.viewportSize() ?? { width: 393, height: 659 };
  // Как iPhone после поворота: страница осталась сдвинутой на высоту полосы с часами.
  await page.addStyleTag({ content: "html { height: calc(100% + 59px) !important; }" }).then((s) => s.evaluate((e) => ((e as HTMLElement).id = "shift")));
  for (const turned of [{ width: size.height, height: size.width }, size]) {
    // Сдвиг и замер — вместе: отложенная сверка прошлого поворота (до 700 мс) вернёт страницу на место и сама.
    const moved = await page.evaluate(() => {
      window.scrollTo(0, 59);
      return window.scrollY;
    });
    expect(moved).toBeGreaterThan(0);
    await page.setViewportSize(turned);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    await bottom(page).getByRole("button", { name: "Главная" }).click();
    await page.getByRole("navigation", { name: "Разделы" }).getByRole("button", { name: "Настройки" }).click();
    await expect(page.getByRole("navigation", { name: "Настройки", exact: true })).toBeVisible();
  }
  await page.evaluate(() => document.getElementById("shift")?.remove());
});

test("«Сменить сотрудника»: передумали — «Назад» возвращает на тот же экран без PIN-кода", async () => {
  const back = page.getByRole("button", { name: "Назад" });
  for (const how of ["стрелка", "телефон"]) {
    await page.evaluate(() => (window.location.hash = "#/home"));
    await page.locator(".m-me").click();
    await page.getByRole("button", { name: "Сменить сотрудника" }).click();
    await expect(person(page)).toBeVisible();
    await expect(back).toBeVisible();
    await fits(page, "смена сотрудника");
    if (how === "стрелка") await back.click();
    else await page.goBack();
    await expect(page.getByRole("navigation", { name: "Разделы" }), how).toBeVisible();
    expect(page.url(), how).toContain("#/home");
  }
  // Свой значок на «Главной»: меню сотрудника (макет, страница 5).
  await page.evaluate(() => (window.location.hash = "#/home"));
  await page.locator(".m-me").click();
  const mine = page.getByRole("dialog", { name: /^Дарья/ });
  await fits(page, "меню сотрудника");
  await mine.getByRole("button", { name: "Сменить сотрудника" }).click();
  await expect(page.getByRole("heading", { name: "Смена сотрудника" })).toBeVisible();
  await expect(person(page)).toHaveAccessibleName("Сотрудник: Выберите сотрудника");
  await back.click();
  await page.locator(".m-me").click();
  await mine.getByRole("button", { name: "Мой профиль" }).click();
  await fits(page, "мой профиль");
  await page.getByRole("button", { name: /^Сменить PIN.код$/ }).click();
  await fits(page, "смена PIN-кода");
  await page.getByRole("dialog", { name: /^Сменить PIN.код$/ }).getByRole("button", { name: "Отмена" }).click();
  await back.click();
  // Кнопки блокировки на телефоне нет: программа блокируется, когда её свернули (ADR-0139).
  await page.locator(".m-me").click();
  await expect(mine.getByRole("button", { name: "Сменить сотрудника" })).toBeVisible();
  await expect(mine.getByRole("button", { name: "Заблокировать" })).toHaveCount(0);
  await mine.getByRole("button", { name: "Закрыть" }).click();
  await leave(page);
  await expect(lockedScreen(page)).toBeVisible();
  await expect(back).toHaveCount(0);
  await login(page);
  // Программу открыли заново — возврата нет, только PIN-код.
  await page.reload();
  await expect(person(page)).toBeVisible();
  await expect(back).toHaveCount(0);
  await login(page);
});
