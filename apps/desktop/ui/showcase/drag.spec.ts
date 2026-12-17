import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Перетаскивание мышью (замечание заказчика: на Mac столбцы в ⚙ не перетаскивались): настоящие нажатие, движение и
 * отпускание мыши — в WebKit (движок Safari и окна программы на macOS) и Chromium. Видео — e2e/screenshots/videos.
 */
test.use({ video: { mode: "on", size: { width: 1280, height: 800 } }, viewport: { width: 1280, height: 800 } });

async function drag(page: Page, from: Locator, to: Locator) {
  const a = await from.boundingBox();
  const b = await to.boundingBox();
  if (!a || !b) throw new Error("элемент не виден");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 6, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 });
  await page.waitForTimeout(200);
  await page.mouse.up();
}

test("перетаскивание: столбцы в ⚙ и фото товара", async ({ page, browserName }) => {
  test.setTimeout(60_000);
  await page.goto("/?s=Drag");
  const heads = () => page.getByRole("table", { name: "Порядок столбцов" }).locator("thead th").allInnerTexts();
  expect(await heads()).toEqual(["№", "Дата", "Кол-во", "Сумма закупа"]);
  await page.getByRole("button", { name: "Столбцы: показать, скрыть, порядок" }).click();
  const menu = page.getByRole("dialog", { name: "Столбцы" });
  const row = (t: string) => menu.locator(".uk-cols__row", { hasText: t });
  await page.waitForTimeout(500);
  await drag(page, row("Сумма закупа").locator(".uk-cols__grip"), row("Дата"));
  await page.waitForTimeout(500);
  await expect.poll(heads, { timeout: 3000 }).toEqual(["№", "Сумма закупа", "Дата", "Кол-во"]);
  await page.keyboard.press("Escape");

  const first = () => page.locator(".uk-photos [data-photo] img").first().getAttribute("src");
  const blue = await page.locator('[data-photo="3"] img').getAttribute("src");
  await drag(page, page.locator('[data-photo="3"]'), page.locator('[data-photo="1"]'));
  await page.waitForTimeout(500);
  await expect.poll(first, { timeout: 3000 }).toBe(blue);

  const video = page.video();
  await page.close();
  const { mkdirSync } = await import("node:fs");
  mkdirSync("e2e/screenshots/videos", { recursive: true });
  await video?.saveAs(`e2e/screenshots/videos/витрина-перетаскивание-${browserName}-${process.platform}.webm`);
});
