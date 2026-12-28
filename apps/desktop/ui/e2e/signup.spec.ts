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
  await page.getByLabel("Пароль").fill("long-password-1");
}

async function ownPin(page: Page, pin: string, again = pin) {
  await page.getByLabel("PIN-код", { exact: true }).fill(pin);
  await page.getByLabel("PIN-код ещё раз").fill(again);
}

test("владелец создаёт магазин и сразу в нём; ошибки — до отправки", async ({ page }) => {
  await about(page, `signup-${Date.now()}@e2e.test`);
  await page.getByLabel("Пароль").fill("short");
  await page.getByRole("button", { name: "Далее" }).click();
  await expect(page.getByRole("alert")).toContainText("не короче 10 символов");
  await page.getByLabel("Пароль").fill("long-password-1");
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
  await page.getByLabel("Новый пароль ещё раз").fill("other-long-password");
  await page.getByRole("button", { name: "Сохранить пароль" }).click();
  await expect(page.getByRole("alert")).toContainText("по-разному");
  await page.getByLabel("Новый пароль ещё раз").fill("new-long-password");
  await page.getByRole("button", { name: "Сохранить пароль" }).click();
  await expect(page.getByRole("status")).toContainText("Пароль изменён");
  await expect(page.getByLabel("E-mail владельца")).toHaveValue("dana@e2e.test");
  expect(asked).toEqual([
    { email: "dana@e2e.test", purpose: "password" },
    { email: "dana@e2e.test", code: "654321", new_password: "new-long-password" },
  ]);
});
