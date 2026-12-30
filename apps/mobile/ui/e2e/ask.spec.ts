import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { bottom, closeShift, confirmPin, fits, login, opener, part, pickPerson, readSeed, register, typePin, watch } from "./helpers";

// Запрос разрешения на телефон (ADR-0121): касса продавца и личный телефон владельца.
const PIN = "5937";
let till: Page;
let boss: Page;
let errors: string[];
const win = (page: Page, name: string | RegExp) => page.getByRole("dialog", { name });

/** Продавец задаёт свой PIN-код: временный — в выводе `seed-demo`. */
async function ownPin(page: Page) {
  const seed = readSeed();
  const temporary = /Татьяна .*временный PIN (\d{4})/.exec(readFileSync(process.env.SEED_FILE ?? "", "utf8"))?.[1];
  const call = async (path: string, data: unknown, headers: Record<string, string> = {}) => {
    const r = await page.request.post(new URL(`/api/v1/auth/${path}`, page.url()).href, { data, headers });
    return r.ok() && r.status() !== 204 ? r.json() : null;
  };
  const device = await call("devices/register", { email: seed.email, password: seed.password, device_name: "Проверка", platform: "android", app_version: "1" });
  const head = { "x-device-token": device.device_token };
  const people = await (await page.request.get(new URL("/api/v1/auth/lock-screen/users", page.url()).href, { headers: head })).json();
  const user = people.find((p: { display_name: string }) => p.display_name.startsWith("Татьяна")).user_id;
  const s = await call("login/pin", { user_id: user, pin: temporary }, head);
  // Второй прогон на той же базе: PIN-код уже свой.
  if (s) await call("pin/change", { current_pin: temporary, new_pin: PIN }, { authorization: `Bearer ${s.session_token}` });
}

test.beforeAll(async ({ browser }) => {
  boss = await (await browser.newContext()).newPage();
  till = await (await browser.newContext()).newPage();
  errors = watch(till);
  await register(boss, "Телефон владельца", "Дарья");
  await login(boss);
  await register(till, "Касса продавца");
  await ownPin(till);
  await pickPerson(till, /Татьяна/);
  await typePin(till, PIN);
  await expect(bottom(till)).toBeVisible();
  await opener(till)("#/pos");
  await win(till, "Открытие смены").getByRole("button", { name: "Открыть смену" }).click();
  await expect(till.getByText(/^Смена № [^·]+$/)).toBeVisible();
});
test.afterEach(() => expect(errors.splice(0)).toEqual([]));
test.afterAll(async () => {
  await boss.close();
  await till.close();
});

/** Внесение: у продавца — с разрешением. */
async function send(sum: string) {
  await part(till, "Смена").click();
  const w = till.getByRole("region", { name: "Внесение", exact: true });
  // После отказа внесение остаётся раскрытым.
  if (!(await w.count())) await till.getByRole("button", { name: "Внесение", exact: true }).click();
  await w.getByLabel(/^Сумма/).fill(sum);
  await w.getByLabel(/^Причина/).click();
  await till.getByRole("option").first().click();
  await w.getByRole("button", { name: "Провести" }).click();
  const ask = win(till, /^Внесение/);
  await fits(till, "подтверждение с запросом");
  await ask.getByRole("button", { name: "Отправить запрос на телефон" }).click();
  await expect(win(till, "Нужно разрешение")).toContainText("Ждём ответа");
  await expect(win(till, "Нужно разрешение")).toContainText("Дарья");
  await fits(till, "ждём ответа");
}

const asks = () => boss.locator(".m-row", { hasText: "просит разрешение" });

/** Сколько запросов в уведомлениях до отправки: в базе остаются прежние, с теми же суммами. */
async function asksBefore() {
  await opener(boss)("#/home");
  await opener(boss)("#/notifications");
  await expect(boss.locator(".m-row").first()).toBeVisible();
  return asks().count();
}

/** Новое уведомление в списке открывает лист ответа; новые — сверху. */
async function openAsk(sum: string, before: number) {
  await expect(async () => {
    await opener(boss)("#/home");
    await opener(boss)("#/notifications");
    await expect(asks()).toHaveCount(before + 1, { timeout: 1500 });
  }).toPass({ timeout: 10_000 });
  const row = asks().first();
  await expect(row).toContainText("Татьяна");
  await expect(row).toContainText(`${sum} ₸`);
  await row.click();
  const w = win(boss, /^Разрешить: Внесение\?$/);
  await expect(w).toContainText("Просит Татьяна");
  await fits(boss, "ответ на запрос");
  return w;
}

test("разрешили с телефона — внесение проводится само", async () => {
  const before = await asksBefore();
  await send("500");
  const w = await openAsk("500", before);
  await expect(w).toContainText("500 ₸");
  await w.getByRole("button", { name: "Разрешить" }).click();
  await confirmPin(boss);
  await expect(w).toHaveCount(0);
  await expect(win(till, "Нужно разрешение")).toHaveCount(0, { timeout: 10_000 });
  await expect(till.getByText(/^Внесено 500/)).toBeVisible();
});

test("отклонили — внесения нет, в кассе видно, кто ответил", async () => {
  const before = await asksBefore();
  await send("700");
  const w = await openAsk("700", before);
  await w.getByRole("button", { name: "Отклонить" }).click();
  await expect(w).toHaveCount(0);
  const no = win(till, "Не разрешено");
  await expect(no).toContainText("Не разрешает: Дарья", { timeout: 10_000 });
  await fits(till, "отклонили");
  await no.getByRole("button", { name: "Закрыть" }).last().click();
  await expect(no).toHaveCount(0);
});

test("смена закрывается", async () => {
  await opener(till)("#/home");
  await opener(till)("#/pos");
  await closeShift(till);
});
