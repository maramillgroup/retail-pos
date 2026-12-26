import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Приложение для телефона (ADR-0094): свои экраны, а клиент API, тексты и правила — те же, что у программы для
// компьютера (`@desktop`). Своих запросов к серверу и расчётов здесь нет.
export default defineConfig({
  // Страница живёт и в приложении, и на сервере под `/phone/`.
  base: "./",
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: { "@desktop": fileURLToPath(new URL("../../desktop/ui/src", import.meta.url)) },
    dedupe: ["react", "react-dom", "@retail/ui-kit"],
  },
  server: { port: 5174, strictPort: true },
  // Android 10 — Chrome WebView обновляется из Google Play; iOS 16 — Safari 16.
  build: { target: ["es2022", "chrome105", "safari16"], sourcemap: false },
  define: { __APP_VERSION__: JSON.stringify(process.env.RETAIL_BUILD_LABEL || process.env.npm_package_version || "0.1.0") },
});
