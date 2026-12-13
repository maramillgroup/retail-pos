// Адрес сервера для сборки установщиков (ADR-0024): берётся из переменной Actions API_BASE, в репозитории его нет.
// Пишет VITE_API_BASE для сборки интерфейса и добавляет адрес в CSP окна (connect-src) вместо локального.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const base = (process.env.API_BASE ?? "").trim();
if (!base) {
  console.error("::error::не задана переменная Actions API_BASE (адрес сервера, например https://<адрес>)");
  process.exit(1);
}
const origin = new URL(base).origin;
const file = "apps/desktop/src-tauri/tauri.conf.json";
const conf = JSON.parse(readFileSync(file, "utf8"));
conf.app.security.csp = conf.app.security.csp.replace("http://127.0.0.1:8080", origin);
writeFileSync(file, `${JSON.stringify(conf, null, 2)}\n`);
appendFileSync(process.env.GITHUB_ENV, `VITE_API_BASE=${base.replace(/\/$/, "")}\n`);
console.log("адрес сервера задан из переменной Actions API_BASE");
