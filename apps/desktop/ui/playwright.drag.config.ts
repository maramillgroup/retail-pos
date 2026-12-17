import { defineConfig, devices } from "@playwright/test";

// Перетаскивание мышью на витрине ui-kit (showcase/drag.spec.ts) — в WebKit и Chromium; на macOS-машине Actions
// это WebKit для macOS (как Safari и окно программы). Сервер не нужен.
export default defineConfig({
  testDir: "showcase",
  testMatch: "drag.spec.ts",
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:4175", locale: "ru-RU" },
  projects: [
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    command: "pnpm exec vite --config vite.showcase.config.ts",
    url: "http://127.0.0.1:4175",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
