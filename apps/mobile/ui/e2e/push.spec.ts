import { chromium, expect, test, type Browser, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { fits, login, opener, readSeed, register, typePin, watch } from "./helpers";

// Уведомления на заблокированный экран (ADR-0104). Службы Google в проверке нет: адрес выдаёт подмена (такого имени нет, сервер туда не достучится), само сообщение
// приходит от браузера — дальше всё настоящее: `sw.js`, уведомление системы, переход по нажатию.
test.describe.configure({ mode: "serial" });
test.skip(({ browserName }) => browserName !== "chromium", "в WebKit для проверок нет службы уведомлений");
// Урезанный Chromium, в котором идут остальные проверки, всегда отвечает, что уведомления запрещены, — здесь полный.
let full: Browser | undefined;
let context: BrowserContext;
let page: Page;
let errors: string[] = [];
let open: (hash: string) => Promise<void>;
let worker: Worker;

const row = () => page.getByRole("checkbox", { name: /На заблокированном экране/ });

test.beforeAll(async () => {
  const { launchOptions, contextOptions, ...use } = test.info().project.use;
  full = await chromium.launch(launchOptions?.executablePath ? launchOptions : { channel: "chromium" });
  context = await full.newContext({ ...contextOptions, ...use });
  await context.addInitScript(() => {
    if (!("PushManager" in window)) return;
    let now: PushSubscription | null = null;
    const b = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)).buffer;
    PushManager.prototype.getSubscription = () => Promise.resolve(now);
    PushManager.prototype.subscribe = (o) => {
      now = {
        endpoint: `https://${"x".repeat(64)}.notify.windows.com/phone`,
        options: { applicationServerKey: (o?.applicationServerKey as Uint8Array).buffer, userVisibleOnly: true },
        getKey: (k: string) => b(k === "auth" ? "BTBZMqHH6r4Tts7J_aSIgg" : "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"),
        unsubscribe: () => {
          now = null;
          return Promise.resolve(true);
        },
      } as unknown as PushSubscription;
      return Promise.resolve(now);
    };
  });
  page = await context.newPage();
  errors = watch(page);
  open = opener(page);
  await register(page, "Уведомления на телефоне", "Дарья");
  await login(page);
});
test.afterAll(() => full?.close());
test.afterEach(() => expect(errors.splice(0)).toEqual([]));

/** Сообщение от службы уведомлений. Сеанс отладки остаётся открытым: закрыть его сразу — сообщение изредка теряется. */
async function push(data: Record<string, unknown>) {
  const cdp = await context.newCDPSession(page);
  const scope = page.url().replace(/#.*/, "");
  const registration = new Promise<string>((done) => {
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e: { registrations: { registrationId: string; scopeURL: string }[] }) => {
      const r = e.registrations.find((x) => x.scopeURL === scope);
      if (r) done(r.registrationId);
    });
  });
  await cdp.send("ServiceWorker.enable");
  const before = await done();
  await cdp.send("ServiceWorker.deliverPushMessage", { origin: new URL(scope).origin, registrationId: await registration, data: JSON.stringify(data) });
  await expect.poll(done, "сообщение дошло и показано").toBe(before + 1);
}

/** Сколько уведомлений система показала. Спросить `getNotifications`, пока показ идёт, — Chromium сотрёт это уведомление. */
const done = () => worker.evaluate(() => (self as unknown as { done: number }).done);

const shown = () =>
  worker.evaluate(async () => (await (self as unknown as { registration: ServiceWorkerRegistration }).registration.getNotifications()).map((n) => [n.title, n.body]));

/** Нажатие на уведомление: настоящего экрана телефона в проверке нет. */
const tap = () =>
  worker.evaluate(async () => {
    const scope = self as unknown as { registration: ServiceWorkerRegistration };
    const [notification] = await scope.registration.getNotifications();
    self.dispatchEvent(Object.assign(new Event("notificationclick"), { notification, waitUntil: (p: Promise<unknown>) => void p.catch(() => undefined) }));
  });

test("включается в «Моих уведомлениях» и остаётся включённым", async () => {
  await open("#/settings/notify");
  await page.locator(".uk-set-entry", { has: page.getByText("Мои уведомления", { exact: true }) }).click();
  await expect(row()).toBeVisible();
  await expect(row()).not.toBeChecked();
  await fits(page, "«На заблокированном экране»");
  const saved = page.waitForResponse((r) => r.url().endsWith("/notify/push"));
  const sw = context.waitForEvent("serviceworker");
  // «Разрешить» в вопросе телефона: до этого уведомления сами не включаются.
  await context.grantPermissions(["notifications"]);
  await row().click();
  expect((await saved).status()).toBe(204);
  worker = await sw;
  await worker.evaluate(() => {
    const scope = self as unknown as { done: number; registration: ServiceWorkerRegistration };
    const show = scope.registration.showNotification.bind(scope.registration);
    scope.done = 0;
    scope.registration.showNotification = async (...args) => {
      await show(...args);
      scope.done += 1;
    };
  });
  await expect(row()).toBeChecked();
});

test("1203, 1117: список открыт — новое сразу в нём, без строки поверх; сервер узнаёт, что показано и что программу закрыли", async () => {
  const asked = page.waitForRequest((r) => /notifications\?.*news=true/.test(r.url()));
  await open("#/notifications");
  const news = await asked;
  expect(news.url()).toContain("open=true");
  await expect(page.getByText("Уведомления", { exact: true }).first()).toBeVisible();
  const title = `Принтер кассы ${Date.now()}`;
  const { authorization } = await news.allHeaders();
  const sent = await page.request.post(news.url().replace(/notifications\?.*/, "client-events"), { headers: { authorization }, data: { event: "system.printer", title, sub: "" } });
  expect(sent.status()).toBe(204);
  // Магазин у проверок общий: вместе с нашим может прийти уведомление о чужом событии.
  const told: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/notify/push/shown")) told.push(...(r.postDataJSON() as { ids: string[] }).ids);
  });
  const came = page.waitForResponse(async (r) => /notifications\?.*news=true/.test(r.url()) && (await r.text()).includes(title));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText(title)).toHaveCount(1);
  const { items } = (await (await came).json()) as { items: { id: string; title: string }[] };
  await expect.poll(() => told).toContain(items.find((n) => n.title === title)?.id);
  await expect(page.locator(".m-toast")).toHaveCount(0);

  const closed = page.waitForRequest((r) => r.url().endsWith("/notify/push/shown") && (r.postDataJSON() as { closed: boolean }).closed);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    Reflect.deleteProperty(document, "visibilityState");
  });
  expect((await closed).postDataJSON()).toEqual({ ids: [], closed: true });
  // Свёрнутая программа заблокирована (ADR-0139): вернулись — вход.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await login(page);
});

test("1203: строка нового появилась на другом экране, потом открыли список — поверх списка её нет", async () => {
  const asked = page.waitForRequest((r) => /notifications\?.*news=true/.test(r.url()));
  await open("#/home");
  const news = await asked;
  await news.response();
  const { authorization } = await news.allHeaders();
  const title = `Принтер зала ${Date.now()}`;
  const sent = await page.request.post(news.url().replace(/notifications\?.*/, "client-events"), { headers: { authorization }, data: { event: "system.printer", title, sub: "" } });
  expect(sent.status()).toBe(204);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const line = page.locator(".m-toast", { hasText: title });
  await expect(line).toBeVisible();
  await open("#/notifications");
  // Сама строка уходит через 7 секунд — здесь должна сразу.
  await expect(line).toHaveCount(0, { timeout: 2000 });
  await expect(page.getByText(title)).toHaveCount(1);
});

test("сообщение показывается, нажатие открывает нужный экран", async () => {
  await push({ id: null, event: "", title: "Уведомлений: 2", body: "Возврат\nСписание", object_kind: "", object_id: null });
  await expect.poll(shown).toEqual([["Уведомлений: 2", "Возврат\nСписание"]]);
  await tap();
  await expect(page).toHaveURL(/#\/notifications$/);
  await expect.poll(shown).toEqual([]);

  await push({ id: null, event: "system.printer", title: "Принтер недоступен", body: "", object_kind: "printer", object_id: null });
  await expect.poll(shown).toHaveLength(1);
  await tap();
  await expect(page).toHaveURL(/#\/settings\/print$/);
});

test("программа заблокирована: сначала PIN-код, потом экран из уведомления", async () => {
  await page.reload();
  await expect(page.getByRole("button", { name: "Цифра 1", exact: true })).toBeVisible();
  await push({ id: null, event: "", title: "Расход", body: "", object_kind: "expenses", object_id: null });
  await expect.poll(shown).toHaveLength(1);
  // При входе телефон сам сверяет адрес с сервером.
  const renewed = page.waitForResponse((r) => r.url().endsWith("/notify/push"));
  await tap();
  await expect(page).toHaveURL(/#\/open/);
  await typePin(page, readSeed().pin);
  await expect(page).toHaveURL(/#\/money\/expenses/);
  expect((await renewed).status()).toBe(204);
});

test("выключается", async () => {
  await open("#/settings/notify");
  await page.locator(".uk-set-entry", { has: page.getByText("Мои уведомления", { exact: true }) }).click();
  await expect(row()).toBeChecked();
  const off = page.waitForResponse((r) => r.url().endsWith("/notify/push/off"));
  await row().click();
  expect((await off).status()).toBe(204);
  await expect(row()).not.toBeChecked();
});

/** Вход после повторного запуска. `calls` — подписывался ли телефон. */
async function again(): Promise<string[]> {
  const calls: string[] = [];
  const note = (r: { url: () => string }) => void (/\/notify\/(push|settings)$/.test(r.url()) && calls.push(r.url().replace(/.*\/notify\//, "")));
  await open("#/home");
  page.on("requestfinished", note);
  await page.reload();
  await typePin(page, readSeed().pin);
  await expect.poll(() => calls).toContain("settings");
  await page.waitForTimeout(500);
  page.off("requestfinished", note);
  return calls;
}

test("выключил сам — при входе не включается; телефон подключили заново — включается само", async () => {
  await page.reload();
  await typePin(page, readSeed().pin);
  await open("#/settings/notify");
  await page.locator(".uk-set-entry", { has: page.getByText("Мои уведомления", { exact: true }) }).click();
  await expect(row()).not.toBeChecked();

  // Отвязали и подключили снова: программа о прежнем выборе не помнит, а разрешение телефона осталось.
  await page.evaluate(() => window.localStorage.removeItem("retail.push"));
  expect(await again()).toContain("push");
  await open("#/settings/notify");
  await page.locator(".uk-set-entry", { has: page.getByText("Мои уведомления", { exact: true }) }).click();
  await expect(row()).toBeChecked();
});
