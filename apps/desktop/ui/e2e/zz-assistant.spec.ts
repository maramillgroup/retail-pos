import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { apiAs, openSetting, pickSetting, scanCode, typeSetting } from "./helpers";
import { readSeed } from "./seed";

/**
 * Раздел «Помощник» (ADR-0069). Вместо Claude и сервера Whisper — заглушка на этом компьютере: сервер учёта узнаёт её
 * адрес из своих настроек командой `ai-config`, как узнает и адрес любой другой службы.
 */
const seed = readSeed();
const PORT = 4299;
const STUB = `http://127.0.0.1:${PORT}`;
const SPOKEN = "Какие размеры заканчиваются?";

// Микрофон — встроенный в Chromium ненастоящий, с разрешением без вопроса.
test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

type Block = { type: string; text?: string };
type Ask = { messages: { role: string; content: Block[] }[] };

const line = (article: string, size: string, doubt: string) => ({
  article,
  name: "Туфли с фото, чёрные",
  category: "Обувь",
  product_type: "Туфли",
  color: "чёрный",
  sizes: size,
  cost: "10000",
  doubt,
});

/** Ответ «модели»: на фото — черновик приёмки, на вопрос о товаре — поиск по складу, потом текст. */
function answer(ask: Ask): { stop_reason: string; content: unknown[] } {
  const last = ask.messages[ask.messages.length - 1]?.content ?? [];
  const says = (text: string) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
  const calls = (name: string, input: unknown) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name, input }] });
  if (last.some((b) => b.type === "tool_result")) {
    const photo = ask.messages.some((m) => m.content.some((b) => b.type === "image"));
    return says(photo ? "Черновик готов, проверьте строку с подсветкой." : "Мало осталось **двух** моделей.\n[[Показать подробнее|Спасибо]]");
  }
  if (last.some((b) => b.type === "image")) return calls("create_receipt_draft", { markup_percent: 100, lines: [line("E2E-FOTO-1", "37", "цена смазана"), line("E2E-FOTO-2", "38", "")] });
  return calls("find_products", { query: "", stock: "low" });
}

/** Настройка сервера учёта — как её меняют на сервере, без новой сборки. */
function configure(task: string, value: unknown): void {
  execFileSync(process.env.LOCAL_SERVER ?? "", ["ai-config", "set", task, JSON.stringify(value)]);
}

let stub: Server;
const spoken: number[] = [];

test.beforeAll(async () => {
  stub = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (d: Buffer) => parts.push(d));
    req.on("end", () => {
      const body = Buffer.concat(parts).toString("utf8");
      const send = (v: unknown) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
      if (req.url?.includes("audio/transcriptions")) {
        spoken.push(Buffer.concat(parts).length);
        return send({ text: SPOKEN });
      }
      send({ id: "msg_1", type: "message", role: "assistant", model: "stub", stop_sequence: null, usage: { input_tokens: 100, output_tokens: 20 }, ...answer(JSON.parse(body) as Ask) });
    });
  });
  await new Promise<void>((ok) => stub.listen(PORT, "127.0.0.1", ok));
  for (const task of ["chat", "receipt"]) configure(task, { base_url: STUB, key_env: "" });
});

test.afterAll(() => {
  stub.close();
});

function badge(name: string): string {
  const user = seed.users[name];
  if (!user) throw new Error(`Нет сотрудника ${name} в демо-данных`);
  return user.badge;
}

async function enter(page: Page, badge: string) {
  await page.goto("/");
  await page.getByLabel("E-mail владельца").fill(seed.email);
  await page.getByLabel("Пароль").fill(seed.password);
  await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click();
  await expect(page.getByText("Выберите сотрудника или отсканируйте бейдж")).toBeVisible();
  await scanCode(page, badge);
  await expect(page.getByRole("navigation", { name: "Главное меню" })).toBeVisible();
}

const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    window.location.hash = h;
  }, hash);

test("чат: вопрос, ответ с источником, вариант ответа, оценка, переименовать и удалить диалог", async ({ page }) => {
  await enter(page, badge("Дарья"));
  await page.getByRole("navigation", { name: "Главное меню" }).getByRole("link", { name: "Помощник" }).click();
  const field = page.getByRole("textbox", { name: "Сообщение Помощнику" });
  await field.fill("Чего мало осталось?");
  await field.press("Enter");
  await expect(page.getByText("Мало осталось двух моделей.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Склад › Товары" })).toHaveAttribute("href", "#/stock/products");
  await page.getByRole("button", { name: "Полезно" }).click();
  await expect(page.getByRole("button", { name: "Полезно" })).toHaveAttribute("aria-pressed", "true");

  // Вариант ответа отправляется нажатием; у прошлого ответа вариантов больше нет.
  await page.getByRole("button", { name: "Показать подробнее" }).click();
  await expect(page.getByText("Мало осталось двух моделей.")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Показать подробнее" })).toHaveCount(1);

  await page.getByRole("button", { name: "Ещё", exact: true }).last().click();
  await page.getByRole("menuitem", { name: "Переименовать" }).click();
  await page.getByLabel("Название диалога").fill("Остатки к закупке");
  await page.getByRole("button", { name: "Сохранить" }).click();
  const row = page.getByRole("complementary", { name: "Диалоги" }).getByRole("link", { name: /Остатки к закупке/ });
  await expect(row).toBeVisible();
  await page.getByRole("button", { name: "Ещё", exact: true }).last().click();
  await page.getByRole("menuitem", { name: "Удалить" }).click();
  await page.getByRole("dialog", { name: "Удалить диалог?" }).getByRole("button", { name: "Удалить" }).click();
  await expect(row).toHaveCount(0);
});

test("приёмка по фото: из списка приёмок, черновик, подсветка и «Проверено»", async ({ page }) => {
  await enter(page, badge("Дарья"));
  await go(page, "#/stock/receipts");
  await page.getByRole("button", { name: "Новая приёмка", exact: true }).click();
  await page.getByRole("menuitem", { name: "Новая приёмка по фото накладной" }).click();
  await expect(page.getByText("Отправьте фото накладной — можно несколько страниц.")).toBeVisible();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.locator('input[type="file"][aria-label="Выбрать фото накладной"]').setInputFiles({ name: "накладная.png", mimeType: "image/png", buffer: png });
  await page.getByRole("button", { name: "Отправить" }).click();
  await expect(page.getByText("Черновик готов, проверьте строку с подсветкой.")).toBeVisible();
  await page.getByRole("link", { name: /Открыть/ }).click();

  await expect(page.getByText("Распознано с фото, проверьте строки с подсветкой: 1")).toBeVisible();
  const doubt = page.getByRole("row").filter({ hasText: "цена смазана" });
  await expect(doubt).toBeVisible();
  await doubt.getByRole("button", { name: "Проверено" }).click();
  await expect(page.getByText("цена смазана")).toHaveCount(0);
  await expect(page.getByText(/Распознано с фото/)).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: "Туфли с фото" })).toHaveCount(2);
});

test("голосом: без сервера речи микрофона нет; с ним запись уходит на сервер, текст — в поле, отправляет сотрудник", async ({ page }) => {
  await enter(page, badge("Татьяна"));
  await go(page, "#/assistant");
  await expect(page.getByRole("textbox", { name: "Сообщение Помощнику" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Сказать голосом" })).toHaveCount(0);
  configure("speech", { enabled: true, base_url: STUB });
  await go(page, "#/assistant/kb");
  await go(page, "#/assistant");
  await page.getByRole("button", { name: "Сказать голосом" }).click();
  await expect(page.getByText(/Говорите… 0:01/)).toBeVisible();
  await page.getByRole("button", { name: "Закончить запись" }).click();
  await expect(page.getByRole("textbox", { name: "Сообщение Помощнику" })).toHaveValue(SPOKEN);
  // Секунда и больше: 16 кГц, 16 бит.
  expect(spoken[0]).toBeGreaterThan(32_000);
});

test("база знаний: поиск, статья, следующая, своя статья", async ({ page }) => {
  await enter(page, badge("Дарья"));
  await go(page, "#/assistant/kb");
  await page.getByRole("searchbox", { name: "Поиск по базе знаний" }).fill("возврат без чека");
  await page.getByRole("link", { name: /Как оформить возврат/ }).first().click();
  await expect(page.getByRole("heading", { name: "Как оформить возврат" })).toBeVisible();
  await page.getByRole("button", { name: "Да", exact: true }).click();
  await expect(page.getByRole("button", { name: "Да", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("link", { name: "Следующая статья: Отложить чек" }).click();
  await expect(page.getByRole("heading", { name: "Отложить чек" })).toBeVisible();

  await go(page, "#/assistant/kb");
  await page.getByRole("button", { name: "Новая статья" }).click();
  await page.getByLabel("Название").fill("Правила нашего магазина");
  await page.getByLabel("Текст", { exact: true }).fill("## Утром\n\n1. Включить свет.\n2. Открыть смену.");
  await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByRole("heading", { name: "Утром" })).toBeVisible();
  await page.getByRole("button", { name: "Удалить" }).click();
  await page.getByRole("dialog", { name: "Удалить статью?" }).getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByText("Правила нашего магазина")).toHaveCount(0);
});

test("обращение: новое, список, ещё одно сообщение", async ({ page }) => {
  await enter(page, badge("Дарья"));
  await go(page, "#/assistant/tickets");
  await page.getByRole("button", { name: "Новое обращение" }).click();
  const panel = page.getByRole("dialog", { name: "Новое обращение" });
  await panel.getByRole("button", { name: "Ошибка" }).or(panel.getByRole("radio", { name: "Ошибка" })).click();
  await panel.getByRole("textbox", { name: "Описание" }).fill("Не печатает принтер. Лампа горит.");
  await panel.getByRole("button", { name: "Отправить" }).click();
  await expect(page.getByRole("region", { name: "Обращение" })).toContainText("Не печатает принтер");
  await page.getByRole("textbox", { name: "Ответ поддержке" }).fill("Уже печатает, спасибо");
  await page.getByRole("button", { name: "Отправить" }).click();
  await expect(page.getByText("Уже печатает, спасибо")).toBeVisible();
  await go(page, "#/assistant/tickets");
  await expect(page.getByRole("row", { name: /Не печатает принтер/ })).toContainText("Ошибка");
});

test("настройки Помощника: неверное число не сохраняется, верное остаётся; продавцу вкладки нет", async ({ page }) => {
  await enter(page, badge("Дарья"));
  await go(page, "#/settings/assist");
  const day = (await openSetting(page, "Вопросов на сотрудника в день")).getByRole("textbox");
  await day.fill("0");
  await expect(page.getByText("Целое число от 1 до 1000")).toBeVisible();
  await day.press("Enter");
  await typeSetting(page, "Вопросов на сотрудника в день", "35");
  await pickSetting(page, "Хранить диалоги", "30 дней");
  const owner = await apiAs(page, badge("Дарья"));
  const saved = await owner<{ settings: { limit_per_user_day: number; dialog_retention_days: number } }>("GET", "/assistant/settings");
  expect(saved.settings).toMatchObject({ limit_per_user_day: 35, dialog_retention_days: 30 });
});

test("продавец: вкладки «Помощник» в настройках нет, адрес её не открывает", async ({ page }) => {
  await enter(page, badge("Татьяна"));
  await go(page, "#/settings/assist");
  await expect(page.getByText("Вопросов на сотрудника в день")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Помощник", exact: true })).toHaveCount(1);
});

test("«Свой ИИ»: владелец видит адрес для Claude и ChatGPT", async ({ page }) => {
  await enter(page, badge("Дарья"));
  await go(page, "#/settings/assist");
  await openSetting(page, "Подключить");
  await expect(page.getByRole("textbox", { name: "Адрес для подключения" })).toHaveValue(/\/mcp$/);
});
