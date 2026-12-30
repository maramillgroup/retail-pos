import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { confirmWith, openSetting, pick, typePin } from "./helpers";
import { readSeed } from "./seed";

/**
 * «Имитация отсутствия связи» (задача 442, ADR-0053) — на настоящем сервере ПК со своей базой, как в установленной
 * программе: окно открыто с её адреса (CORS и CSP — те же), сервер ПК запускается и останавливается вместе с окном.
 */
const seed = readSeed();
const API_BASE = (process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "");
const ORIGIN = "http://tauri.localhost";
const TEST = "Имитация отсутствия связи";

// Адрес окна программы в Windows — настоящей загрузкой с сервера интерфейса, а не подменой ответа: у подменённой
// страницы Chromium не знает, что она с этого же компьютера, и не пускает её к 127.0.0.1.
test.use({ launchOptions: { args: ["--host-resolver-rules=MAP tauri.localhost:80 127.0.0.1:4173"] } });

type Program = { page: Page; pc: string; close: () => Promise<void> };

/** Запуск программы: сервер ПК (порт каждый раз новый), затем окно. Закрытие — окно, затем вход сервера ПК. */
async function start(context: BrowserContext, data: string): Promise<Program> {
  const child: ChildProcess = spawn(process.env.LOCAL_SERVER ?? "", ["local", "--data", data], { stdio: ["pipe", "pipe", "inherit"] });
  const said: string[] = [];
  const pc = await new Promise<string>((ok, fail) => {
    if (!child.stdout) return fail(new Error("нет вывода сервера ПК"));
    createInterface({ input: child.stdout }).on("line", (l) => {
      said.push(l);
      if (l.includes('"ERROR"')) console.log(`сервер ПК: ${l}`);
      const port = /^RETAIL_LOCAL_LISTEN (\d+)$/.exec(l)?.[1];
      if (port) ok(`http://127.0.0.1:${port}`);
    });
    child.on("error", fail);
    child.on("exit", () => fail(new Error(`сервер ПК остановился:\n${said.slice(-10).join("\n")}`)));
  });
  const page = await context.newPage();
  await page.addInitScript((url) => {
    const token = "e2e.device_token";
    const commands: Record<string, (a: Record<string, string | null>) => unknown> = {
      local_api: () => url,
      device_token_get: () => window.localStorage.getItem(token),
      device_token_set: (a) => (a.token ? window.localStorage.setItem(token, a.token) : window.localStorage.removeItem(token)),
      printers: () => [],
      log_read: () => "",
    };
    (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args: Record<string, string | null> = {}) => Promise.resolve(commands[cmd]?.(args) ?? null),
    };
  }, pc);
  // Причина отказа браузера (CORS, CSP, доступ к локальной сети) — в вывод теста.
  page.on("console", (m) => m.type() === "error" && console.log(`окно: ${m.text()}`));
  page.on("requestfailed", (r) => console.log(`окно: ${r.method()} ${r.url()} — ${r.failure()?.errorText ?? ""}`));
  await page.goto(`${ORIGIN}/`);
  const close = async () => {
    await page.close();
    const stopped = new Promise((ok) => child.on("exit", ok));
    child.stdin?.end();
    await stopped;
  };
  return { page, pc, close };
}

async function login(page: Page, who: string, pin: string) {
  await pick(page, "Сотрудник", who);
  await typePin(page, pin);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const link = (page: Page, name: string | RegExp) => page.getByRole("img", { name });
const openSettings = (page: Page, tab: "sync" | "security/login" | "security/devices") =>
  page.evaluate((t) => {
    window.location.hash = `#/settings/${t}`;
  }, tab);

/** Продажа картой и возврат по этому же чеку; ответ — номер чека. */
async function sellAndReturn(page: Page) {
  await page.evaluate(() => {
    window.location.hash = "#/pos";
  });
  const open = page.getByRole("button", { name: "Открыть смену" });
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(open.or(sale)).toBeVisible();
  if (await open.isVisible()) {
    await open.click();
  }
  await expect(sale).toBeVisible();
  await page.getByLabel("Сканер или поиск товара").fill("Сапоги");
  await page.getByRole("button", { name: /, размер / }).first().click();
  await page.getByRole("radiogroup", { name: "Способ оплаты" }).getByRole("radio", { name: "Карта" }).click();
  await page.getByRole("button", { name: /^Оплатить / }).click();
  const noStock = page.getByRole("dialog", { name: "Нет на складе" });
  const pay = page.getByRole("dialog", { name: /^Оплата картой · / });
  await expect(noStock.or(pay)).toBeVisible();
  if (await noStock.isVisible()) {
    await confirmWith(noStock, "4821", "Продать");
  }
  await pay.getByRole("button", { name: "Провести оплату" }).click();
  const done = page.getByRole("dialog", { name: /^Чек № \d+‑\d+ проведён$/ });
  await expect(done).toBeVisible();
  // Номер — со счётом этого компьютера: «2‑48» (ADR-0063).
  const [, node, count] = /№ (\d+)‑(\d+)/.exec(await done.getByRole("heading").innerText()) ?? [];
  const no = `${node}‑${count}`;
  await done.getByRole("button", { name: "Готово" }).click();

  await page.getByRole("button", { name: /^История F7$/ }).click();
  const name = `Чек № ${no}`;
  await page.getByRole("dialog", { name: "История чеков смены" }).getByRole("link", { name, exact: true }).or(page.getByRole("button", { name, exact: true })).first().click();
  await page.getByRole("dialog", { name }).getByRole("button", { name: "Оформить возврат" }).click();
  const ret = page.getByRole("dialog", { name: `Возврат по чеку № ${no}` });
  await pick(ret, "Причина возврата", "Не подошёл размер");
  await ret.getByRole("button", { name: /^Вернуть / }).click();
  const confirm = page.getByRole("dialog", { name: /^Вернуть / });
  await confirmWith(confirm, "4821", "Вернуть");
  await expect(page.getByRole("dialog", { name: /^Возврат № \d+‑\d+‑В проведён$/ })).toBeVisible();
  await page.getByRole("button", { name: "Готово" }).click();
  return Number(node) * 1_000_000 + Number(count);
}

/** Чеки за день и остатки — как их отдаёт сервер `base`. */
async function books(page: Page, base: string) {
  const device = (await page.evaluate(() => window.localStorage.getItem("e2e.device_token"))) ?? "";
  const r = await page.request.post(`${base}/api/v1/auth/login/badge`, { headers: { "x-device-token": device }, data: { code: seed.users["Дарья"].badge } });
  expect(r.ok(), await r.text()).toBe(true);
  const headers = { authorization: `Bearer ${((await r.json()) as { session_token: string }).session_token}` };
  const checks = await page.request.get(`${base}/api/v1/pos/receipts`, { headers });
  const goods = await page.request.get(`${base}/api/v1/stock/products?q=${encodeURIComponent("Сапоги")}`, { headers });
  expect(checks.ok() && goods.ok()).toBe(true);
  return {
    checks: (await checks.json()) as { rows: { kind: string; number: number | null }[]; sales_total: number; returns_total: number },
    goods: (await goods.json()) as unknown,
  };
}

test("442: имитация — продажа и возврат без связи, перезапуск, выключение: чеки на сервере без дублей, остатки и деньги сошлись", async ({ context }) => {
  test.setTimeout(420_000);
  const data = mkdtempSync(join(tmpdir(), "retail-pc-"));
  let program = await start(context, data);
  let { page } = program;
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  // Начальная копия магазина — в базу ПК.
  await expect(page.getByLabel("Сотрудник")).toBeVisible({ timeout: 60_000 });

  // Управляющий: раздел есть, переключателя нет.
  await login(page, "Марина — Управляющий", "7395");
  await expect(link(page, "На связи")).toBeVisible();
  await openSettings(page, "security/devices");
  await openSetting(page, "Отключение компьютера");
  await expect(page.getByRole("button", { name: "Отвязать этот компьютер" })).toBeVisible();
  await expect(page.getByLabel(TEST)).toHaveCount(0);
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить сотрудника" }).click();

  // Сервер назвал себя сервером разработки при первой проверке связи.
  const known = async () => ((await (await page.request.get(`${program.pc}/api/v1/sync/local/offline-test`)).json()) as { available: boolean }).available;
  await expect.poll(known, { timeout: 20_000 }).toBe(true);
  await login(page, "Дарья С. — Владелец", "4821");
  await openSettings(page, "sync");
  await expect(page.getByText("Для проверки. Программа работает так, будто интернета нет. Только на этом компьютере")).toBeVisible();
  const direct: string[] = [];
  const watch = (p: Page) => p.on("request", (r) => r.url().startsWith(API_BASE) && direct.push(r.url()));
  watch(page);
  await page.getByRole("checkbox", { name: TEST }).click();
  await expect(page.getByRole("checkbox", { name: TEST })).toBeChecked();
  const lost = /^Нет связи · с \d\d:\d\d$/;
  // Сервер ПК сначала заканчивает начатый обмен; окно ждёт этого до 10 с (`recheckLink`).
  await expect(link(page, lost)).toBeVisible({ timeout: 15_000 });
  const before = await books(page, API_BASE);
  const no = await sellAndReturn(page);

  // Закрыли и открыли программу: связи по-прежнему нет, вход и переключатель работают.
  await program.close();
  program = await start(context, data);
  page = program.page;
  watch(page);
  await login(page, "Дарья С. — Владелец", "4821");
  await expect(link(page, lost)).toBeVisible();
  expect(direct, "окно обратилось к серверу").toEqual([]);
  expect(await books(page, API_BASE)).toEqual(before);

  await openSettings(page, "sync");
  await expect(page.getByRole("checkbox", { name: TEST })).toBeChecked();
  await page.getByRole("checkbox", { name: TEST }).click();
  await expect(link(page, "На связи")).toBeVisible({ timeout: 20_000 });
  await expect
    .poll(async () => ((await (await page.request.get(`${program.pc}/api/v1/sync/local/status`)).json()) as { pending: number }).pending, { timeout: 30_000 })
    .toBe(0);

  const server = await books(page, API_BASE);
  expect(server).toEqual(await books(page, program.pc));
  expect(server.checks.rows.filter((r) => r.kind === "sale" && r.number === no)).toHaveLength(1);
  expect(server.checks.rows).toHaveLength(before.checks.rows.length + 2);
  // Продали и вернули один и тот же товар: остатки прежние, продажи и возвраты выросли на одну сумму.
  expect(server.goods).toEqual(before.goods);
  const sold = server.checks.sales_total - before.checks.sales_total;
  expect(sold).toBeGreaterThan(0);
  expect(Math.abs(server.checks.returns_total - before.checks.returns_total)).toBe(sold);
  await program.close();
});

test("ADR-0079: проверка без PIN-кодов — включает владелец; вход и подтверждение проходят без кода и после перезапуска", async ({ context }) => {
  test.setTimeout(300_000);
  const data = mkdtempSync(join(tmpdir(), "retail-pc-"));
  let program = await start(context, data);
  let { page } = program;
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible({ timeout: 60_000 });
  const known = async () => ((await (await page.request.get(`${program.pc}/api/v1/sync/local/offline-test`)).json()) as { available: boolean }).available;
  await expect.poll(known, { timeout: 20_000 }).toBe(true);
  await login(page, "Дарья С. — Владелец", "4821");
  await openSettings(page, "security/login");
  const free = page.getByRole("checkbox", { name: "Проверка без PIN-кодов" });
  // Замечание 837: владелец уже вошёл, но включение подтверждает его PIN-код.
  await free.click();
  const turnOn = page.getByRole("dialog", { name: /^Включить проверку без PIN-кодов/ });
  await confirmWith(turnOn, "0000", "Включить");
  await expect(turnOn.getByText(/Неверный PIN/)).toBeVisible();
  await expect(free).not.toBeChecked();
  await confirmWith(turnOn, "4821", "Включить");
  await expect(turnOn).toHaveCount(0);
  await expect(free).toBeChecked();

  // Перезапуск: на входе поля PIN-кода нет, у управляющего прежние права — переключателей проверки он не видит.
  await program.close();
  program = await start(context, data);
  page = program.page;
  const enter = async (who: string) => {
    await expect(page.getByText("Проверка без PIN-кодов: вводить код не нужно")).toBeVisible();
    await expect(page.getByLabel("PIN-код")).toHaveCount(0);
    await pick(page, "Сотрудник", who);
    // Кода нет, четвёртой цифры не будет: входят кнопкой (ADR-0118).
    await page.getByRole("button", { name: "Войти" }).click();
    await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
  };
  await enter("Марина — Управляющий");
  await openSettings(page, "security/devices");
  await openSetting(page, "Отключение компьютера");
  await expect(page.getByRole("button", { name: "Отвязать этот компьютер" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Проверка без PIN-кодов" })).toHaveCount(0);
  await page.locator(".uk-store__btn").click();
  await page.getByRole("menuitem", { name: "Сменить сотрудника" }).click();

  await enter("Дарья С. — Владелец");
  await openSettings(page, "security/devices");
  await openSetting(page, "Отключение компьютера");
  await page.getByRole("button", { name: "Отвязать этот компьютер" }).click();
  const ask = page.getByRole("dialog", { name: /^Отвязать этот компьютер/ });
  await expect(ask.getByLabel("PIN-код")).toHaveCount(0);
  await ask.getByRole("button", { name: "Отвязать", exact: true }).click();
  // Перед отвязкой — полный обмен с сервером: сразу после запуска он дольше обычных 5 с, как и при регистрации.
  await expect(page.getByLabel("E-mail владельца")).toBeVisible({ timeout: 60_000 });

  // Замечание 836: в базе ПК осталась прежняя регистрация, и после новой программа снова показывала пустую форму.
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByLabel("Название компьютера").fill("Снова подключён");
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByLabel("Сотрудник")).toBeVisible({ timeout: 60_000 });
  await program.close();
});

test("ADR-0110: магазин создан на компьютере — владелец сразу в нём, данные уже в базе ПК", async ({ context }) => {
  test.setTimeout(180_000);
  const program = await start(context, mkdtempSync(join(tmpdir(), "retail-pc-")));
  const { page } = program;
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await page.getByLabel("Название магазина").fill("Обувь у дома");
  await page.getByLabel("Город").fill("Астана");
  await page.getByLabel("Ваше имя").fill("Дана");
  await page.getByLabel("E-mail").fill(`pc-${Date.now()}@e2e.test`);
  await page.getByLabel(/^Пароль(?! ещё)/).fill("long-password-1");
  await page.getByLabel("Пароль ещё раз").fill("long-password-1");
  await page.getByRole("button", { name: "Далее" }).click();
  await page.getByLabel("PIN-код", { exact: true }).fill("4821");
  await page.getByLabel("PIN-код ещё раз").fill("4821");
  await page.getByRole("button", { name: "Создать магазин" }).click();
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".uk-store__btn")).toContainText("Дана");
  await expect(link(page, "На связи")).toBeVisible();
  await program.close();
});

test("ADR-0082: смена сломанного компьютера продолжается на другом, один продавец, наличные пересчитаны", async ({ browser }) => {
  test.setTimeout(420_000);
  const computer = async (name: string) => {
    const context = await browser.newContext();
    const program = await start(context, mkdtempSync(join(tmpdir(), "retail-pc-")));
    const { page } = program;
    await page.getByLabel("E-mail владельца").fill(seed.email);
    await page.getByLabel("Пароль").fill(seed.password);
    await page.getByLabel("Название компьютера").fill(name);
    await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
    await expect(page.getByLabel("Сотрудник")).toBeVisible({ timeout: 60_000 });
    await login(page, "Дарья С. — Владелец", "4821");
    // Своя смена — только у отдельной кассы (ADR-0141): её выбирают на самом компьютере, решает сервер учёта.
    await page.evaluate(() => {
      window.location.hash = "#/settings/security/devices";
    });
    const till = await openSetting(page, `${name} (это устройство)`, "Касса на устройствах");
    await till.getByRole("radio", { name: "Отдельная" }).click();
    await confirmWith(page.getByRole("dialog", { name: `Сделать кассу отдельной: ${name}?` }), "4821", "Сохранить");
    // Перед записью компьютер передаёт и получает всё своё: сразу после подключения это дольше обычных 5 секунд.
    await expect(till.getByRole("radio", { name: "Отдельная" })).toBeChecked({ timeout: 40_000 });
    await page.evaluate(() => {
      window.location.hash = "#/pos";
    });
    return program;
  };
  const broken = await computer("Сломается");
  await broken.page.getByRole("button", { name: "Открыть смену" }).click();
  await expect(broken.page.getByRole("heading", { name: "Касса", exact: true })).toBeVisible();
  await broken.page.getByRole("button", { name: /^Внесение \/ изъятие F8$/ }).click();
  const cash = broken.page.getByRole("dialog", { name: "Внесение / изъятие" });
  await cash.getByLabel("Сумма").fill("12345");
  await pick(cash, "Причина", "Размен");
  await cash.getByRole("button", { name: "Провести" }).click();
  const sure = broken.page.getByRole("dialog", { name: /^Внесение / });
  await confirmWith(sure, "4821", "Провести");
  await expect(broken.page.getByText(/^Внесено 12\s345\s₸$/)).toBeVisible();
  await expect
    .poll(async () => ((await (await broken.page.request.get(`${broken.pc}/api/v1/sync/local/status`)).json()) as { pending: number }).pending, { timeout: 30_000 })
    .toBe(0);

  const { page, close } = await computer("Запасной");
  const item = page.locator(".uk-rmk__item-box", { hasText: "на устройстве «Сломается»" });
  await item.getByRole("button", { name: "Продолжить здесь" }).click({ timeout: 30_000 });
  const ask = page.getByRole("dialog", { name: /^Продолжить смену № / });
  await expect(ask.getByText(/12\s345/)).toBeVisible();
  await ask.getByLabel("Посчитайте наличные в кассе").fill("12000");
  await expect(ask.getByText(/недостача 345/)).toBeVisible();
  await ask.getByRole("button", { name: "Продолжить смену" }).click();
  // Под окном — поле PIN-кода экрана открытия смены: нужно поле окна.
  const pin = ask.getByLabel("PIN-код");
  const sale = page.getByRole("heading", { name: "Касса", exact: true });
  await expect(pin.or(sale).first()).toBeVisible({ timeout: 20_000 });
  if (!(await sale.isVisible())) {
    await confirmWith(ask, "4821", "Продолжить смену");
  }
  await expect(sale).toBeVisible({ timeout: 20_000 });

  // Прежний компьютер узнаёт о переводе сам: касса на нём закрывается.
  await expect(broken.page.getByText(/открыта на устройстве «Запасной»/)).toBeVisible({ timeout: 40_000 });
  await close();
  await broken.close();
});

test("813: второй сервер ПК на той же базе ждёт, пока закроют первый, и базу у него не останавливает", async ({ context }) => {
  test.setTimeout(240_000);
  const data = mkdtempSync(join(tmpdir(), "retail-pc-"));
  const first = await start(context, data);
  // Запрос к базе, а не только к серверу: без неё он отвечал «Внутренняя ошибка сервера».
  const works = async (p: Program) => (await p.page.request.get(`${p.pc}/api/v1/sync/local/status`)).status();
  expect(await works(first)).toBe(200);

  let opened = false;
  const second = start(context, data).then((p) => {
    opened = true;
    return p;
  });
  await first.page.waitForTimeout(8_000);
  expect(opened).toBe(false);
  expect(await works(first)).toBe(200);

  await first.close();
  const program = await second;
  expect(await works(program)).toBe(200);
  await program.close();
});
