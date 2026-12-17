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
  const count = async () => Number(/Найдено: (\d+)/.exec((await page.getByRole("status").filter({ hasText: "Найдено:" }).textContent()) ?? "")?.[1] ?? -1);
  await expect(page.getByRole("status").filter({ hasText: "Найдено:" })).toBeVisible();
  const before = await count();
  await page.getByRole("button", { name: "Новый приход", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новый приход", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("Позиций пока нет", { exact: false })).toBeVisible();
  await page.getByRole("navigation", { name: "Где вы" }).getByRole("link", { name: "Приход" }).click();
  await expect.poll(count).toBe(before);
});
