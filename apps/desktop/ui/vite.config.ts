import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Сквозные тесты (vite preview) идут под той же политикой безопасности (CSP), что и окно приложения
// (src-tauri/tauri.conf.json): что приложение заблокирует (например, фото по blob:), блокируется и в тестах.
const csp = (JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { app: { security: { csp: string } } }).app.security.csp;

// Интерфейс приложения ПК (ТЗ 3.2): только отрисовка экранов, учёт — на сервере и в Rust.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  preview: { headers: { "Content-Security-Policy": csp } },
  build: { target: ["es2022", "chrome105", "safari15"], sourcemap: false },
  // Номер сборки из метки установщика («0.1.0-b1.3»), иначе версия пакета.
  define: { __APP_VERSION__: JSON.stringify(process.env.RETAIL_BUILD_LABEL || process.env.npm_package_version || "0.1.0") },
});
