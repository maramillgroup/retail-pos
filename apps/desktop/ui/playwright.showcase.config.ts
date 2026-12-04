import { defineConfig, devices } from "@playwright/test";

// Снимки витрины ui-kit и пары «макет | программа» (ТЗ 12.7, шаги 4 и 6). Сервер не нужен.
export default defineConfig({
  testDir: "showcase",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:4175",
    locale: "ru-RU",
    timezoneId: "Asia/Almaty",
    deviceScaleFactor: 1,
  },
  webServer: {
    command: "pnpm exec vite --config vite.showcase.config.ts",
    url: "http://127.0.0.1:4175",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
