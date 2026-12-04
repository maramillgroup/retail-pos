import { defineConfig, devices } from "@playwright/test";

// Снимки макетов холста (docs/mockups/src) — эталон для сверки экранов (ТЗ 12.7).
export default defineConfig({
  testDir: "mockups",
  fullyParallel: true,
  retries: 0,
  reporter: [["list"]],
  use: { locale: "ru-RU", timezoneId: "Asia/Almaty" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], deviceScaleFactor: 1 } }],
  webServer: {
    command: "python3 -m http.server 4174 --bind 127.0.0.1 --directory ../../../docs/mockups/src",
    url: "http://127.0.0.1:4174/canvas.json",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
