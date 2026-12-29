import { test, expect, type Page } from "@playwright/test";

// Новый магазин создаёт сам владелец на первом экране (ADR-0110). Письма — с заглушкой ответа сервера: почты у теста нет.
const API = "**/api/v1/owner";

async function about(page: Page, email: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("heading", { name: "Новый магазин" })).toBeVisible();
  await page.getByLabel("Название магазина").fill("Обувь у дома");
  await page.getByLabel("Город").fill("Астана");
  await page.getByLabel("Ваше имя").fill("Дана");
  await page.getByLabel("E-mail").fill(email);
  await password(page, "long-password-1");
}

async function password(page: Page, value: string, again = value) {
  await page.getByLabel(/^Пароль(?! ещё)/).fill(value);
  await page.getByLabel("Пароль ещё раз").fill(again);
}

async function ownPin(page: Page, pin: string, again = pin) {
  await page.getByLabel("PIN-код", { exact: true }).fill(pin);
  await page.getByLabel("PIN-код ещё раз").fill(again);
}

test("владелец создаёт магазин и сразу в нём; ошибки — до отправки", async ({ page }) => {
  await about(page, `signup-${Date.now()}@e2e.test`);
  await password(page, "short");
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByRole("alert")).toContainText("не короче 10 символов");
  await password(page, "long-password-1", "long-password-2");
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByRole("alert")).toContainText("Пароли не совпадают");
  await password(page, "long-password-1");
  await page.getByRole("button", { name: "Далее" }).click();

  await expect(page.getByRole("heading", { name: "Придумайте PIN-код" })).toBeVisible();
  await ownPin(page, "1234");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("alert")).toContainText("Слишком простой");
  await ownPin(page, "4821", "4822");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("alert")).toContainText("не совпадают");
  // «Назад» сведений не теряет.
  await page.getByRole("button", { name: "Назад" }).click();
  await expect(page.getByLabel("Название магазина")).toHaveValue("Обувь у дома");
  await page.getByRole("button", { name: "Далее" }).click();
  await ownPin(page, "4821");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  // Ни экрана входа, ни смены временного PIN-кода: владелец в своём магазине.
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  await expect(page.locator(".uk-store__btn")).toContainText("Дана");
});

test("занятый e-mail: понятный отказ", async ({ page }) => {
  await about(page, "owner@e2e.test");
  await page.getByRole("button", { name: "Далее" }).click();
  await ownPin(page, "4821");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("alert")).toContainText("магазин уже есть");
});

test("несколько магазинов: ещё один — по решению владельца, какой подключить — из списка", async ({ page }) => {
  const email = `several-${Date.now()}@e2e.test`;
  // Сервер проверки собран без оптимизации и пароли сверяет долго — отсюда ожидание до 15 секунд.
  const menu = page.getByRole("navigation", { name: "Главное меню" });
  const create = page.getByRole("button", { name: "Создать магазин" });
  const again = async () => {
    await page.evaluate(() => localStorage.clear());
    await page.goto("/");
  };
  await about(page, email);
  await page.getByRole("button", { name: "Далее" }).click();
  await ownPin(page, "4821");
  await create.click();
  await expect(menu).toBeVisible({ timeout: 15_000 });

  // Тот же e-mail в «Создать магазин»: сам собой второй не появляется.
  await again();
  await about(page, email);
  await page.getByLabel("Название магазина").fill("Обувь на рынке");
  await page.getByRole("button", { name: "Далее" }).click();
  await ownPin(page, "7359");
  await create.click();
  await expect(page.getByRole("heading", { name: "Какой магазин подключить?" })).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(1);
  await page.getByRole("button", { name: "Создать «Обувь на рынке»" }).click();
  await expect(menu).toBeVisible({ timeout: 15_000 });

  // Вход по e-mail и паролю: магазинов два, владелец выбирает; здесь же добавляет третий.
  await again();
  await page.getByLabel("E-mail владельца").fill(email);
  await page.getByLabel("Пароль").fill("long-password-1");
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByRole("radio")).toHaveCount(2);
  const connect = page.getByRole("button", { name: "Подключить", exact: true });
  await expect(connect).toBeDisabled();
  await page.getByRole("button", { name: "Добавить магазин" }).click();
  await expect(page.getByLabel("E-mail")).toHaveCount(0);
  await page.getByRole("button", { name: "Назад" }).click();
  await page.getByRole("radio", { name: "Обувь на рынке" }).click();
  await connect.click();
  await expect(page.getByText("Обувь на рынке").first()).toBeVisible();
  await expect(page.getByText("Дана").first()).toBeVisible();

  await again();
  await page.getByLabel("E-mail владельца").fill(email);
  await page.getByLabel("Пароль").fill("long-password-1");
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await page.getByRole("button", { name: "Добавить магазин" }).click();
  await page.getByLabel("Название магазина").fill("Сумки");
  await page.getByLabel("Город").fill("Алматы");
  await page.getByRole("button", { name: "Далее" }).click();
  await ownPin(page, "5836");
  await create.click();
  await expect(menu).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".uk-store__btn")).toContainText("Дана");
});

test("с почтой: код из письма, повторная отправка и восстановление пароля", async ({ page }) => {
  const asked: unknown[] = [];
  await page.route(`${API}/signup`, async (r) => {
    if (r.request().method() === "GET") return r.fulfill({ json: { open: true, mail: true } });
    asked.push(r.request().postDataJSON());
    return r.fulfill({ status: 422, json: { code: "validation", message: "Неверный код" } });
  });
  await page.route(`${API}/code`, (r) => {
    asked.push(r.request().postDataJSON());
    return r.fulfill({ status: 204 });
  });
  await page.route(`${API}/password`, (r) => {
    asked.push(r.request().postDataJSON());
    return r.fulfill({ status: 204 });
  });
  await about(page, "dana@e2e.test");
  await page.getByRole("button", { name: "Далее" }).click();
  await ownPin(page, "4821");
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByText("Письмо отправлено на dana@e2e.test")).toBeVisible();
  await page.getByRole("button", { name: "Отправить ещё раз" }).click();
  await expect(page.getByRole("status")).toContainText("Действует последний код");
  await page.getByLabel("Код из письма").fill("12 34-56");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("alert")).toContainText("Неверный код");
  const signup = { email: "dana@e2e.test", purpose: "signup" };
  expect(asked.slice(0, 2)).toEqual([signup, signup]);
  expect(asked[2]).toMatchObject({ code: "123456", pin: "4821", personal: false });

  asked.length = 0;
  await page.goto("/");
  await page.getByRole("button", { name: "Забыли пароль?" }).click();
  await page.getByLabel("E-mail владельца").fill("dana@e2e.test");
  await page.getByRole("button", { name: "Отправить код" }).click();
  await page.getByLabel("Код из письма").fill("654321");
  await page.getByLabel("Новый пароль, от 10 символов").fill("new-long-password");
  await page.getByLabel("Повторите новый пароль").fill("other-long-password");
  await page.getByRole("button", { name: "Сохранить пароль" }).click();
  await expect(page.getByRole("alert")).toContainText("Пароли не совпадают");
  await page.getByLabel("Повторите новый пароль").fill("new-long-password");
  await page.getByRole("button", { name: "Сохранить пароль" }).click();
  await expect(page.getByRole("status")).toContainText("Пароль изменён");
  await expect(page.getByLabel("E-mail владельца")).toHaveValue("dana@e2e.test");
  expect(asked).toEqual([
    { email: "dana@e2e.test", purpose: "password" },
    { email: "dana@e2e.test", code: "654321", new_password: "new-long-password" },
  ]);
});
