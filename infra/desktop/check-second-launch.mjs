// Второй запуск программы (замечание 813): node check-second-launch.mjs <программа ПК>, рядом с ней — retail-server.
// Первая копия работает, вторая закрывается сама, база первой не остановлена и та же; программа, открытая сразу после
// закрытия первой, получает свою базу. Windows — ещё и свёрнутое окно возвращается.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const exe = resolve(process.argv[2]);
const windows = process.platform === "win32";
if (!existsSync(join(dirname(exe), windows ? "retail-server.exe" : "retail-server"))) throw new Error("рядом с программой нет retail-server");
const appData = {
  win32: process.env.APPDATA,
  darwin: join(homedir(), "Library/Application Support"),
  linux: process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"),
}[process.platform];
const data = join(appData, "kz.maramill.retail", "local");
const pidFile = join(data, "pg-data", "postmaster.pid");
const serverLog = {
  win32: join(process.env.LOCALAPPDATA ?? "", "kz.maramill.retail", "logs"),
  darwin: join(homedir(), "Library/Logs/kz.maramill.retail"),
  linux: join(appData, "kz.maramill.retail", "logs"),
}[process.platform];

/** Номер процесса работающей базы; `null` — база не запущена или ещё не готова. */
function base() {
  let lines;
  try {
    lines = readFileSync(pidFile, "utf8").split(/\r?\n/);
  } catch {
    return null;
  }
  if (lines[7]?.trim() !== "ready") return null;
  try {
    process.kill(Number(lines[0]), 0);
    return Number(lines[0]);
  } catch {
    return null;
  }
}

async function until(what, seconds, f) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(200)) {
    const r = await f();
    if (r) return r;
  }
  throw new Error(`не дождались за ${seconds} с: ${what}`);
}

// [ОТЛАДКА-813]
function debug(what) {
  const sh = "ls -la /tmp/*_si.sock; lsof -U 2>/dev/null | grep -i 'retail\\|_si.sock'; ps -axo pid,ppid,stat,lstart,command | grep -i '[r]etail-\\|[p]g_ctl'; true";
  console.log(`[ОТЛАДКА-813] ${what} ${new Date().toISOString()}\n${execFileSync("sh", ["-c", sh], { encoding: "utf8" })}`);
}
const running = new Set();
function open() {
  const p = spawn(exe, [], { stdio: ["ignore", "inherit", "inherit"] });
  running.add(p);
  p.on("exit", (code, signal) => {
    running.delete(p);
    console.log(`копия ${p.pid} закрылась: ${signal ?? `код ${code}`}`);
  });
  return p;
}
/**
 * Закрыть: Windows — как закрывает человек; macOS и Linux — сигналом. Дождаться, пока программа перестанет считаться
 * открытой: база в это время ещё останавливается.
 */
async function close(p) {
  if (windows) {
    execFileSync("taskkill", ["/PID", String(p.pid)]);
    await sleep(300);
  } else {
    p.kill();
    await until("программа закрылась", 5, () => !running.has(p));
  }
}

/** Свёрнуто ли окно программы; `minimize` — сначала свернуть. */
function minimized(p, minimize = false) {
  const script = `Add-Type -Namespace W -Name A -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);'
$h = (Get-Process -Id ${p.pid}).MainWindowHandle
if ($h -eq 0) { throw "нет окна" }
${minimize ? "[void][W.A]::ShowWindow($h, 6)" : ""}
[W.A]::IsIconic($h)`;
  return execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim() === "True";
}

try {
  const first = open();
  const pg = await until("база первой копии", 120, base);
  console.log(`первая копия работает, база ${pg}`);
  if (windows) await until("окно свёрнуто", 20, () => minimized(first, true));

  const second = open();
  await until("вторая копия закрылась сама", 20, () => !running.has(second));
  if (second.exitCode !== 0) throw new Error(`вторая копия вышла с кодом ${second.exitCode}`);
  await sleep(5000);
  if (!running.has(first)) throw new Error("первая копия закрылась");
  if (base() !== pg) throw new Error("база первой копии остановлена");
  if (windows) await until("свёрнутое окно вернулось", 10, () => !minimized(first));
  console.log("вторая копия закрылась, первая работает с той же базой");

  await close(first);
  console.log(`первая закрыта, база ${base() ? "ещё работает" : "останавливается"}`);
  if (process.platform === "darwin") debug("перед третьей");
  const third = open();
  if (process.platform === "darwin") { await sleep(1500); debug("после третьей"); if (!running.has(third)) { const p4 = open(); await sleep(8000); debug(`четвёртая работает: ${running.has(p4)}`); } }
  const next = await until("база программы, открытой сразу после закрытия", 60, () => base() !== pg && base());
  await sleep(5000);
  if (!running.has(third) || base() !== next) throw new Error("у программы, открытой сразу после закрытия, база остановлена");
  console.log(`открыта сразу после закрытия, база ${next}`);
  await close(third);
  await until("база остановлена вместе с программой", 30, () => !base());
} catch (e) {
  console.log(`работают копии: ${[...running].map((p) => p.pid).join(", ") || "нет"}; база: ${base()}`);
  for (const f of [join(data, "pg-data", "start.log"), join(serverLog, "local-server.log")]) {
    console.log(`— ${f}`);
    if (existsSync(f)) console.log(readFileSync(f, "utf8").split("\n").filter((l) => !l.includes("migrat")).slice(-30).join("\n"));
  }
  throw e;
} finally {
  for (const p of running) p.kill();
}
