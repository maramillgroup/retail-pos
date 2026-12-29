import { expect, test } from "@playwright/test";
import { login, person, pickPerson, register, typePin } from "./helpers";

// Пауза после неверных PIN-кодов (1150, ADR-0118). Ответ сервера — заглушкой: настоящая пауза задержала бы остальные проверки.
test("1150: после неверных PIN-кодов — обратный отсчёт, бейдж и другие сотрудники работают", async ({ page }) => {
  await register(page, "Пауза");
  await pickPerson(page, /Дарья/);
  const pin = "**/api/v1/auth/login/pin";
  await page.route(pin, (r) => r.fulfill({ status: 423, json: { code: "locked", message: "Слишком много попыток", retry_after: 4 } }));
  await typePin(page, "0002");
  const timer = page.getByRole("timer");
  await expect(timer).toHaveText(/^Повторите через 0:0[34]$/);
  const digit = page.getByRole("button", { name: "Цифра 5", exact: true });
  await expect(digit).toBeDisabled();
  await expect(page.getByRole("button", { name: /бейдж/i })).toBeEnabled();
  // Пауза — у одного сотрудника: другой входит как обычно, у прежнего время идёт.
  await person(page).click();
  await page.getByRole("dialog", { name: "Сотрудник" }).getByRole("radio").filter({ hasNotText: "Дарья" }).first().click();
  await expect(timer).toHaveCount(0);
  await expect(digit).toBeEnabled();
  await pickPerson(page, /Дарья/);
  await expect(timer).toBeVisible();
  // Время вышло — код вводят снова.
  await expect(timer).toHaveCount(0, { timeout: 8000 });
  await page.unroute(pin);
  await login(page);
});
