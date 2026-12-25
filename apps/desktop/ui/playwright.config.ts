import { defineConfig, devices } from "@playwright/test";

// Сквозные тесты интерфейса против настоящего сервера (CI: PostgreSQL + retail-server + seed-demo).
// Часы — по магазину демо-набора: «сегодня» у программы, у проверок и у сервера — один и тот же день и после полуночи.
process.env.TZ = "Asia/Almaty";

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Одна поломка в начале роняет всё, что идёт дальше: после 15 падений прогон останавливается и показывает причину.
  maxFailures: process.env.CI ? 15 : 0,
  // Сценарии склада снимают десятки экранов и пар «макет | программа» — им нужно больше 30 с по умолчанию.
  timeout: 120_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
    // Снимок экрана в момент падения — в артефакт e2e-failures (CI).
    screenshot: "only-on-failure",
    locale: "ru-RU",
    timezoneId: "Asia/Almaty",
    // Анимация запуска идёт 3 с при каждом открытии и отнимала у набора 10 минут; саму её проверяет zz-profile.spec.ts.
    contextOptions: { reducedMotion: "reduce" },
  },
  // Слои и нажатия — ещё и в WebKit (WKWebView в macOS), после всех тестов в Chromium (WebView2 в Windows);
  // при аудите (AUDIT=1) — там же тот же обход экранов.
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } },
      testMatch: process.env.AUDIT ? /zz-(layers|audit)/ : /zz-layers/,
      dependencies: ["chromium"],
    },
  ],
  webServer: {
    command: "pnpm preview",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
