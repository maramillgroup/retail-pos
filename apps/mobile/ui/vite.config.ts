import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Запуск программы (ADR-0089, п. 9) — те же файлы, что у программы для компьютера: анимации, шрифты названия, чтение
 * логотипа. Берутся из её папки при сборке, второй копии в репозитории нет.
 */
function boot(): Plugin {
  const dir = fileURLToPath(new URL("../../desktop/ui/public/", import.meta.url));
  const files = [...["boot.css", "boot-fonts.css", "boot-scenes.js", "boot.js"], ...readdirSync(`${dir}fonts`).map((f) => `fonts/${f}`)];
  const types: Record<string, string> = { css: "text/css", js: "text/javascript", woff2: "font/woff2" };
  return {
    name: "retail-boot",
    generateBundle() {
      for (const fileName of files) this.emitFile({ type: "asset", fileName, source: readFileSync(dir + fileName) });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = files.find((f) => req.url === `/${f}`);
        if (!file) return next();
        res.setHeader("content-type", types[file.split(".").pop() ?? ""] ?? "text/plain");
        res.end(readFileSync(dir + file));
      });
    },
    // После Vite: адреса остаются как есть, файлы не собираются в общий сценарий и работают до его загрузки.
    transformIndexHtml: {
      order: "post",
      handler: () => [
        ...["boot.css", "boot-fonts.css"].map((f) => ({ tag: "link", attrs: { rel: "stylesheet", href: `./${f}` }, injectTo: "head" as const })),
        ...["boot-scenes.js", "boot.js"].map((f) => ({ tag: "script", attrs: { src: `./${f}` }, injectTo: "body" as const })),
      ],
    },
  };
}

// Приложение для телефона (ADR-0094): свои экраны, а клиент API, тексты и правила — те же, что у программы для
// компьютера (`@desktop`). Своих запросов к серверу и расчётов здесь нет.
export default defineConfig({
  // Страница живёт и в приложении, и на сервере под `/phone/`.
  base: "./",
  plugins: [react(), boot()],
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
