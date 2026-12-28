// Обновление программы на настоящей системе (ADR-0105): node check-update.mjs <папка прежней сборки> <папка новой> <новая версия>
// Прежняя программа ставится, работает со своей базой, находит новую версию, загружает и ставит её сама; новая
// открывается без помощи человека, и её сервер ПК поднимает прежнюю базу.
import { execFileSync, spawn } from "node:child_process";
import { createReadStream, existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [oldDir, newDir, version] = process.argv.slice(2);
const windows = process.platform === "win32";
const find = (dir, end) => {
  const name = readdirSync(dir).find((n) => n.endsWith(end));
  if (!name) throw new Error(`в ${dir} нет файла ${end}`);
  return join(dir, name);
};
const end = windows ? ".exe" : ".app.tar.gz";
const file = find(newDir, end);
const signature = readFileSync(find(newDir, `${end}.sig`), "utf8").trim();

const server = createServer((req, res) => {
  if (req.url === "/file") {
    res.writeHead(200, { "content-length": statSync(file).size });
    createReadStream(file).pipe(res);
    return;
  }
  const url = `http://127.0.0.1:${server.address().port}/file`;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ version, platforms: { [windows ? "windows-x86_64" : "darwin-aarch64"]: { url, signature } } }));
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));

const logs = windows ? join(process.env.LOCALAPPDATA, "kz.maramill.retail", "logs") : join(homedir(), "Library/Logs/kz.maramill.retail");
const log = join(logs, "app.log");
const data = join(windows ? process.env.APPDATA : join(homedir(), "Library/Application Support"), "kz.maramill.retail", "local");
const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");

let exe;
if (windows) {
  execFileSync(find(oldDir, ".exe"), ["/S"]);
  const root = process.env.LOCALAPPDATA;
  const dir = readdirSync(root).find((d) => existsSync(join(root, d, "retail-desktop.exe")));
  if (!dir) throw new Error("прежняя программа не установилась");
  exe = join(root, dir, "retail-desktop.exe");
} else {
  rmSync("/Applications/Учёт магазина.app", { recursive: true, force: true });
  execFileSync("tar", ["-xzf", find(oldDir, end), "-C", "/Applications"]);
  exe = "/Applications/Учёт магазина.app/Contents/MacOS/retail-desktop";
  // Значок пакета — логотип магазина (ADR-0089): обновление ставится и поверх него.
  const icon = `ObjC.import("AppKit"); const w = $.NSWorkspace.sharedWorkspace;
    w.setIconForFileOptions(w.iconForFile("/System/Library/CoreServices/Finder.app"), "/Applications/Учёт магазина.app", 0)`;
  if (execFileSync("osascript", ["-l", "JavaScript", "-e", icon], { encoding: "utf8" }).trim() !== "true") throw new Error("значок пакета не поставлен");
}
const oldBytes = readFileSync(exe);
console.log(`прежняя программа: ${exe}`);

const child = spawn(exe, [], {
  stdio: ["ignore", "inherit", "inherit"],
  env: { ...process.env, RETAIL_SELFTEST: "update", RETAIL_SELFTEST_UPDATE: `http://127.0.0.1:${server.address().port}/` },
});
child.on("exit", (code, signal) => console.log(`прежняя программа закрылась: ${signal ?? `код ${code}`}`));

try {
  const stop = Date.now() + 360_000;
  let cluster = null;
  // База прежней программы: её метка создания не должна смениться.
  const made = () => (existsSync(join(data, "pg-data", "PG_VERSION")) ? statSync(join(data, "pg-data", "PG_VERSION")).mtimeMs : null);
  while (!read(log).includes(`app ${version}: pc server ready`)) {
    cluster ??= read(log).includes("pc server ready") ? made() : null;
    if (Date.now() > stop) throw new Error(`новая версия ${version} не заработала за 6 минут`);
    await sleep(500);
  }
  if (readFileSync(exe).equals(oldBytes)) throw new Error("файл программы прежний");
  if (cluster === null || made() !== cluster) throw new Error("база создана заново");
  await sleep(5000);
  const running = windows
    ? execFileSync("tasklist", ["/FI", "IMAGENAME eq retail-desktop.exe", "/FO", "CSV", "/NH"], { encoding: "utf8" }).split("retail-desktop.exe").length - 1
    : execFileSync("pgrep", ["-f", "MacOS/retail-desktop"], { encoding: "utf8" }).trim().split("\n").length;
  if (running !== 1) throw new Error(`работает копий программы: ${running}`);
  console.log(`обновилась и работает версия ${version}, база прежняя`);
} finally {
  for (const f of [log, join(logs, "local-server.log")]) console.log(`— ${f}\n${read(f).split("\n").filter((l) => !l.includes("migrat")).slice(-25).join("\n")}`);
  try {
    if (windows) execFileSync("taskkill", ["/F", "/IM", "retail-desktop.exe"]);
    else execFileSync("pkill", ["-f", "MacOS/retail-desktop"]);
  } catch {
    // уже закрыта
  }
  server.close();
}
