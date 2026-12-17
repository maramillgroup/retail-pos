import { expect, test } from "@playwright/test";
import { typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечание 15 к сборке b1.1 (ADR-0031 п. 6): пустой черновик удаляется сам, когда с него уходят. */
const seed = readSeed();

test("15: «+ Новый приход» и ушли, не добавив товар, — черновика в списке нет", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await page.getByLabel("Сотрудник").selectOption({ label: "Дарья С. — Владелец" });
  await typePin(page, "4821");
  await page.getByRole("button", { name: "Войти" }).click();
  const tabs = () => page.getByRole("navigation", { name: "Разделы склада" });
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Склад" }).click();
  await tabs().getByRole("link", { name: "Приход", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Найдено:" })).toBeVisible();
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Позиций пока нет", { exact: false })).toBeVisible();
  // Номера у пустого черновика нет (замечание 34 к b1.2) — ищем его в списке по адресу.
  const id = page.url().split("/").pop() ?? "";
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Приход", exact: true }).click();
  await expect(page.getByRole("table", { name: "Приходы" })).toBeVisible();
  // Список перечитывается: черновик удаляется, пока список уже открыт.
  await expect
    .poll(async () => {
      await tabs().getByRole("link", { name: "Товары", exact: true }).click();
      await tabs().getByRole("link", { name: "Приход", exact: true }).click();
      await expect(page.getByRole("table", { name: "Приходы" })).toBeVisible();
      return page.locator(`a[href$="${id}"]`).count();
    })
    .toBe(0);
});
