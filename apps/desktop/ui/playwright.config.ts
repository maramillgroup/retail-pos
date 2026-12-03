import { defineConfig, devices } from "@playwright/test";

// Сквозные тесты интерфейса против настоящего сервера (CI: PostgreSQL + retail-server + seed-demo).
export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "retain-on-failure",
    locale: "ru-RU",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: "pnpm preview",
      url: "http://127.0.0.1:4173",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    // Копия макетов (docs/mockups) для снимков «макет | программа» (ТЗ 12.6, шаг 6).
    {
      command: "python3 -m http.server 4174 --bind 127.0.0.1 --directory ../../../docs/mockups",
      url: "http://127.0.0.1:4174/README.md",
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
