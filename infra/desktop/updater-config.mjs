// Настройки сборки с обновлением программы (ADR-0105): открытый ключ и файлы обновления рядом с установщиками.
// node infra/desktop/updater-config.mjs <файл>; ключ — в переменной UPDATE_PUBKEY.
import { writeFileSync } from "node:fs";

const pubkey = (process.env.UPDATE_PUBKEY ?? "").trim();
if (!pubkey) throw new Error("не задана переменная UPDATE_PUBKEY — открытый ключ обновлений");
// «app» — архив программы для macOS; Windows обновляется самим установщиком.
const config = { plugins: { updater: { pubkey, requireSignedVersion: true } }, bundle: { createUpdaterArtifacts: true, targets: ["nsis", "dmg", "app"] } };
writeFileSync(process.argv[2], JSON.stringify(config, null, 2));
