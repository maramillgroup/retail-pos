import { expect, test, type Locator, type Page } from "@playwright/test";
import { apiAs, closeShift, menuCloseShift, pick, receiveShoe, scanCode, typePin } from "./helpers";
import { readSeed } from "./seed";

/** Замечания 616–637 к настройкам, ролям и кассе: то, что видно только в работе экранов. Остальное — тесты сервера. */
const seed = readSeed();

async function enter(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
}

async function login(page: Page, who: string | RegExp, pin: string) {
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await page.getByRole("button", { name: "Войти" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

/** Новая смена: вошедший и Татьяна (бейджем). */
async function openShift(page: Page, badge?: string) {
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  const dlg = page.getByRole("dialog", { name: "Открытие смены" });
  await expect(dlg).toBeFocused();
  if (badge) {
    await scanCode(page, badge);
    await expect(dlg.getByText(/^✓ Татьяна/)).toBeVisible();
  }
  await dlg.getByLabel("Наличные в кассе на начало (размен)").fill("0");
  await dlg.getByRole("button", { name: "Открыть смену" }).click();
  await expect(page.getByLabel("Сканер или поиск товара")).toBeFocused();
}

async function add(page: Page, name: string) {
  await page.getByLabel("Сканер или поиск товара").fill(name);
  await page.getByRole("listbox", { name: "Найденные товары" }).getByRole("button", { name: /, размер / }).first().click();
  await expect(page.getByRole("table", { name: "Чек" }).locator("tbody tr")).not.toHaveCount(0);
}

async function box(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("нет на экране");
  return b;
}

test("616: на экране входа «Выберите сотрудника» — подпись, а не пункт списка", async ({ page }) => {
  await enter(page);
  const who = page.getByRole("button", { name: "Сотрудник", exact: true });
  await expect(who).toBeVisible();
  await who.click();
  await expect(page.getByRole("option", { name: /Татьяна/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Выберите/ })).toHaveCount(0);
});

test("618, 633: код «Удаление товара из чека» — и на «−», и на отложенном чеке; смешанная оплата не закрывает покупателя", async ({ page }) => {
  await enter(page);
  await expect(page.getByLabel("Сотрудник")).toBeVisible();
  const call = await apiAs(page, seed.users["Дарья"].badge);
  const name = `Лоферы ${Date.now() % 1_000_000}`;
  await receiveShoe(call, name, "38", `LF-${Date.now() % 1_000_000}`);
  await call("POST", "/auth/security", { switch: { remove_line: true } });
  try {
    await login(page, "Дарья С. — Владелец", "4821");
    await openShift(page, seed.users["Татьяна"].badge);
    await add(page, name);
    const table = page.getByRole("table", { name: "Чек" });
    const total = page.getByRole("status", { name: /^Итого: / });
    await table.getByRole("button", { name: /^Больше: / }).click();
    await expect(total).toHaveAttribute("aria-label", /40\s000\s₸/);

    // 633: на экране ноутбука поля «Смешанной» и покупатель видны целиком, итог их не закрывает.
    await page.setViewportSize({ width: 1368, height: 870 });
    const side = page.getByRole("complementary", { name: "Итог и оплата" });
    await side.getByRole("radio", { name: "Смешанная" }).click();
    const part = side.getByLabel("Наличными");
    await expect(part).toBeVisible();
    const foot = await box(side.locator(".uk-rmk__foot"));
    const customer = await box(side.getByLabel("Телефон покупателя"));
    expect(customer.y + customer.height).toBeLessThanOrEqual(foot.y + 1);
    // Низкое окно и ошибка у суммы: покупатель всё равно виден.
    await pick(page, "Продавец", /^Татьяна/);
    await page.getByRole("button", { name: /^Оплатить / }).click();
    await expect(part).toHaveAttribute("aria-invalid", "true");
    for (const [width, height] of [[1340, 672], [1340, 720], [1368, 768], [1240, 700]]) {
      await page.setViewportSize({ width, height });
      await expect
        .poll(async () => {
          const c = await box(side.getByLabel("Телефон покупателя"));
          return c.y + c.height - (await box(side.locator(".uk-rmk__foot"))).y;
        }, `${width} × ${height}`)
        .toBeLessThanOrEqual(1);
      if (process.env.SHOT) await page.screenshot({ path: `/tmp/k${width}x${height}.png` });
    }
    // 641: в колонке 300 px надпись способа оплаты не касается краёв кнопки.
    for (const width of [1000, 1060, 1100, 1240]) {
      await page.setViewportSize({ width, height: 870 });
      await expect
        .poll(() =>
          side.getByRole("radio", { name: /^Смешанная/ }).evaluate((b) => {
            const r = document.createRange();
            r.selectNodeContents(b);
            return (b.getBoundingClientRect().width - r.getBoundingClientRect().width) / 2;
          }),
        )
        .toBeGreaterThanOrEqual(8);
    }
    await page.setViewportSize({ width: 1368, height: 870 });
    await side.getByRole("radio", { name: /^Наличные/ }).click();

    // «−» — тоже удаление: сначала код.
    await table.getByRole("button", { name: /^Меньше: / }).click();
    const less = page.getByRole("dialog", { name: "Уменьшить количество на 1?" });
    await expect(total).toHaveAttribute("aria-label", /40\s000\s₸/);
    await less.getByLabel("PIN-код").fill("4821");
    await less.getByRole("button", { name: "Уменьшить", exact: true }).click();
    await expect(less).toHaveCount(0);
    await expect(total).toHaveAttribute("aria-label", /20\s000\s₸/);

    // Отложить и удалить отложенный — не обход.
    const heldKey = page.getByRole("button", { name: /^Отложенные · \d+ F4$/ });
    await heldKey.click();
    const held = page.getByRole("dialog", { name: "Отложенные чеки" });
    await held.getByRole("button", { name: /^Отложить текущий чек/ }).click();
    await expect(table).toHaveCount(0);
    await heldKey.click();
    await held.getByRole("button", { name: "Удалить", exact: true }).click();
    const drop = page.getByRole("dialog", { name: /^Удалить отложенный чек на / });
    await drop.getByLabel("PIN-код").fill("0000");
    await drop.getByRole("button", { name: "Удалить", exact: true }).click();
    await expect(drop.getByRole("alert")).toContainText("Неверный PIN-код");
    await drop.getByLabel("PIN-код").fill("4821");
    await drop.getByRole("button", { name: "Удалить", exact: true }).click();
    await expect(page.getByText("Отложенный чек удалён")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(held).toHaveCount(0);
    await closeShift(page);
  } finally {
    await call("POST", "/auth/security", { switch: { remove_line: false } });
  }
});

test("635, 620: продавцу о Z-отчёте — без «Финансы › Касса»; после другого сотрудника «Назад» не ведёт на его экраны", async ({ page }) => {
  await enter(page);
  await login(page, "Дарья С. — Владелец", "4821");
  await page.evaluate(() => {
    window.location.hash = "#/settings";
  });
  await expect(page.getByRole("button", { name: "Назад", exact: true })).toBeEnabled();
  await page.locator(".uk-store__btn").first().click();
  await page.getByRole("menuitem", { name: "Сменить пользователя" }).click();
  await login(page, /^Татьяна/, "5937");
  await expect(page.getByRole("button", { name: "Назад", exact: true })).toBeDisabled();

  await openShift(page);
  await menuCloseShift(page);
  const close = page.getByRole("dialog", { name: "Закрытие смены" });
  await close.getByLabel("Посчитайте наличные в кассе").fill("0");
  for (let i = 0; i < 5 && !(await close.getByText("Z-отчёт внешней кассы не введён").isVisible()); i++) {
    await close.getByRole("button", { name: "Далее" }).click();
    await page.waitForTimeout(500);
  }
  await expect(close.getByText("Z-отчёт внешней кассы не введён. Его допишет владелец или управляющий")).toBeVisible();
  await expect(close.getByText(/Финансы › Касса/)).toHaveCount(0);
  await close.getByRole("button", { name: "Закрыть смену" }).click();
  await expect(page.getByText("Z-отчёт не введён. Его допишет владелец или управляющий")).toBeVisible();
});

test("638, 639: в узком окне подписи часов не сливаются; табель открыт на сегодня, «К выплате» видно без прокрутки", async ({ page }) => {
  await enter(page);
  await login(page, "Дарья С. — Владелец", "4821");
  const go = (hash: string) =>
    page.evaluate((h) => {
      window.location.hash = h;
    }, hash);
  await go("#/analytics");
  const heat = page.getByRole("table", { name: "Продажи по дням и часам" });
  for (const width of [1440, 1100, 960, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(heat).toBeVisible();
    await expect
      .poll(() =>
        heat.locator("thead th").evaluateAll((ths) => {
          const boxes = ths
            .filter((t) => t.textContent)
            .map((t) => {
              const r = document.createRange();
              r.selectNodeContents(t);
              return r.getBoundingClientRect();
            });
          return boxes.filter((b, i) => i > 0 && b.left < boxes[i - 1].right + 2).length;
        }),
      )
      .toBe(0);
  }

  await page.setViewportSize({ width: 800, height: 900 });
  await go("#/staff/timesheet");
  const grid = page.getByRole("table", { name: "Табель", exact: true });
  await expect(grid).toBeVisible();
  const day = String(Number(new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" }).slice(8)));
  const seen = async () => {
    const today = await box(grid.getByRole("columnheader", { name: day, exact: true }));
    const name = await box(grid.getByRole("columnheader", { name: "Сотрудник" }));
    const sums = await box(grid.getByRole("columnheader", { name: "Смен", exact: true }));
    return today.x >= name.x + name.width - 1 && today.x + today.width <= sums.x + 1;
  };
  await expect.poll(seen).toBe(true);
  const due = page.getByRole("table", { name: "Начисления" }).getByRole("columnheader", { name: /К выплате/ });
  const wrap = await box(page.locator(".uk-payl__main"));
  const col = await box(due);
  expect(col.x + col.width).toBeLessThanOrEqual(wrap.x + wrap.width + 1);
});
