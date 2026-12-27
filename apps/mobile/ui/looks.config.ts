import { defineConfig, devices, type PlaywrightTestConfig as PlaywrightTestOptions } from "@playwright/test";
import { DEVICES } from "./looks/devices";

// Проверка вида на наборе телефонов (looks/devices.ts, ADR-0099). Данные — те, что оставили сквозные тесты.
process.env.TZ = "Asia/Almaty";
const fixed = DEVICES.find((d) => d.id === process.env.LOOKS_FIXED);
const phone = { deviceScaleFactor: process.env.SHOTS ? 2 : 1, ...(fixed && { viewport: { width: fixed.width, height: fixed.height } }) };

// Готовый Chromium среды — путём из переменной: WebKit там нет.
const chrome = process.env.PW_CHROMIUM;
const engines: [string, PlaywrightTestOptions["use"]][] = [["android", { ...devices["Pixel 7"], ...phone, launchOptions: chrome ? { executablePath: chrome } : {} }]];
if (!chrome) engines.push(["iphone", { browserName: "webkit", ...(devices["iPhone 15"] ?? devices["iPhone 14"]), ...phone }]);

export default defineConfig({
  testDir: "looks",
  outputDir: "looks-report/tmp",
  fullyParallel: true,
  workers: Number(process.env.LOOKS_WORKERS ?? 4),
  retries: 0,
  timeout: 420_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: { contextOptions: { reducedMotion: "reduce" }, baseURL: `${process.env.PHONE_URL ?? "http://127.0.0.1:8080/phone"}/`, actionTimeout: 7_000, locale: "ru-RU", timezoneId: "Asia/Almaty" },
  projects: engines.flatMap(([name, use]) => [
    { name: `setup-${name}`, testMatch: "phone.setup.ts", use },
    { name, testMatch: "looks.spec.ts", dependencies: [`setup-${name}`], use: { ...use, storageState: `looks-report/phone-${name}.json` } },
  ]),
});
