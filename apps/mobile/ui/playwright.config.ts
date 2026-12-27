import { defineConfig, devices } from "@playwright/test";

// Сквозные проверки действий на экране телефона против настоящего сервера (демо-магазин).
process.env.TZ = "Asia/Almaty";

// Страницу отдаёт сам сервер учёта (ADR-0095): собрана с `VITE_API_BASE=""`, лежит в `RETAIL_PHONE_DIR`.
const URL = process.env.PHONE_URL ?? "http://127.0.0.1:8080/phone";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  maxFailures: process.env.CI ? 10 : 0,
  timeout: 90_000,
  reporter: [["list"], ["html", { open: "never" }]],
  // Строка нового уведомления лежит поверх экрана 7 секунд (Shell.tsx): нажатие ждёт дольше, пока она уйдёт.
  use: { contextOptions: { reducedMotion: "reduce" }, baseURL: `${URL}/`, actionTimeout: 12_000, trace: "retain-on-failure", screenshot: "only-on-failure", locale: "ru-RU", timezoneId: "Asia/Almaty" },
  // Android — Chromium, iPhone — WebKit. Готовый Chromium среды — путём из переменной: WebKit там нет.
  projects: process.env.PW_CHROMIUM
    ? [{ name: "android", use: { ...devices["Pixel 7"], launchOptions: { executablePath: process.env.PW_CHROMIUM } } }]
    : [
        { name: "android", use: devices["Pixel 7"] },
        { name: "iphone", use: devices["iPhone 15"] },
      ],
});
