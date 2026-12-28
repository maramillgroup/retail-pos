// Описание сборки для обновления программы (ADR-0105): node infra/desktop/update-manifest.mjs <папка> <версия> <адрес файлов>
// В папке — файлы обновления и их подписи `.sig`; описание — `desktop-update.json` там же.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, version, base] = process.argv.slice(2);
if (!base) throw new Error("нужны папка, версия и адрес файлов");
const FILES = { "darwin-aarch64": "uchet-magazina-macos-apple-silicon.app.tar.gz", "windows-x86_64": "uchet-magazina-0.1.0-windows-x64-setup.exe" };
const platforms = {};
for (const [platform, name] of Object.entries(FILES)) {
  const sig = join(dir, `${name}.sig`);
  if (!existsSync(join(dir, name)) || !existsSync(sig)) throw new Error(`нет файла обновления или подписи: ${name}`);
  platforms[platform] = { url: `${base}/${name}`, signature: readFileSync(sig, "utf8").trim() };
}
writeFileSync(join(dir, "desktop-update.json"), JSON.stringify({ version, platforms }, null, 2));
