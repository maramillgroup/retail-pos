import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Интерфейс приложения ПК (ТЗ 3.2): только отрисовка экранов, учёт — на сервере и в Rust.
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { target: ["es2022", "chrome105", "safari15"], sourcemap: false },
  define: { __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? "0.1.0") },
  test: { environment: "jsdom", globals: true, include: ["src/**/*.test.{ts,tsx}"] },
});
