// Настоящий Chrome и клавиатура Android в эмуляторе с экраном OPPO A17: вход и `keyboardWalk`.
//   node --experimental-strip-types looks/emulator.mjs <папка отчёта>
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { keyboardWalk } from "./keyboard.mjs";

const [dir] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const seed = readFileSync(process.env.SEED_FILE, "utf8");
const [, email, password] = /e-mail (\S+), пароль (\S+)/.exec(seed);
const [, pin] = /PIN для входа (\d{4})/.exec(seed);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const adb = (...args) => execFileSync("adb", args, { maxBuffer: 64e6 });
const sh = (cmd) => adb("shell", cmd).toString();

adb("reverse", "tcp:8080", "tcp:8080");
sh("wm size 720x1612 && wm density 320");
sh("settings put secure show_ime_with_hard_keyboard 1");
sh("echo 'chrome --disable-fre --no-default-browser-check --no-first-run --disable-notifications' > /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome");
sh("am force-stop com.android.chrome; am start -a android.intent.action.VIEW -d http://127.0.0.1:8080/phone/ com.android.chrome");
await wait(12_000);
adb("forward", "tcp:9222", "localabstract:chrome_devtools_remote");
/** Chrome на эмуляторе поднимается по минуте. */
async function connect() {
  for (let i = 0; ; i++)
    try {
      return await chromium.connectOverCDP("http://127.0.0.1:9222");
    } catch (e) {
      if (i > 20) throw e;
      await wait(5000);
    }
}
const browser = await connect();
const pages = () => browser.contexts().flatMap((c) => c.pages());
for (let i = 0; i < 30 && !pages().some((p) => p.url().includes("/phone")); i++) await wait(1000);
const page = pages().find((p) => p.url().includes("/phone"));
if (!page) {
  writeFileSync(`${dir}/oshibka.png`, adb("exec-out", "screencap", "-p"));
  throw new Error(`страница не открылась: ${pages().map((p) => p.url())}; ${sh("dumpsys activity activities | grep -m3 -i resumed")}`);
}
const run = (body, ...args) => page.evaluate(([b, a]) => new Function(b)(...a), [body, args]);

/** Всё, что сейчас на экране телефона, глазами самой Android: подсказки Chrome поверх страницы видны тоже. */
const nodes = async () => {
  for (let n = 0; n < 5; n++) {
    const xml = sh("rm -f /sdcard/ui.xml; uiautomator dump /sdcard/ui.xml > /dev/null 2>&1; cat /sdcard/ui.xml 2>/dev/null || true");
    if (xml.includes("<node"))
      return [...xml.matchAll(/<node [^>]*>/g)].map(([t]) => {
        const get = (k) => new RegExp(` ${k}="([^"]*)"`).exec(t)?.[1] ?? "";
        return { type: get("class"), id: get("resource-id"), text: get("text") || get("content-desc"), at: get("bounds").match(/\d+/g).map(Number) };
      });
    await wait(1000);
  }
  return [];
};
/** Где на экране начинается страница — под строкой состояния и адресом. */
const origin = async () => {
  const web = (await nodes()).find((n) => n.type === "android.webkit.WebView");
  return web ? web.at.slice(0, 2) : from;
};
let from = [0, 0];
const phone = {
  run,
  shown: async () => /mInputShown=true/.test(sh("dumpsys input_method | grep mInputShown")),
  tap: async (css) => {
    // Строка адреса прячется и появляется — начало страницы каждый раз своё.
    from = await origin();
    const p = await run("const r = document.querySelector(arguments[0]).getBoundingClientRect(); return [(r.left + Math.min(r.width / 2, 60)) * devicePixelRatio, (r.top + r.height / 2) * devicePixelRatio]", css);
    sh(`input tap ${Math.round(from[0] + p[0])} ${Math.round(from[1] + p[1])}`);
  },
  back: async () => sh("input keyevent 111"),
  shot: async (name) => writeFileSync(`${dir}/${name}.png`, adb("exec-out", "screencap", "-p")),
};
await page.getByLabel("E-mail").fill(email);
await page.getByLabel("Пароль").fill(password);
await page.getByLabel("Название телефона").fill("Эмулятор");
await page.getByRole("button", { name: "Подключить телефон" }).click();
await page.getByRole("button", { name: /Дарья/ }).click();
for (const d of pin) await page.getByRole("button", { name: `Цифра ${d}`, exact: true }).click();
await page.getByRole("button", { name: "Меню" }).waitFor();
console.log(await run("return navigator.userAgent + ' ' + innerWidth + 'x' + innerHeight + ' ' + devicePixelRatio"), "клавиатура:", sh("settings get secure default_input_method").trim(), "начало страницы:", (from = await origin()));
for (const n of await nodes()) if (n.id.startsWith("com.android.chrome") || n.type.endsWith("WebView")) console.log("на экране:", n.type.split(".").at(-1), n.id.split("/").at(-1), n.text.slice(0, 60), n.at.join(","));
const found = await keyboardWalk(phone);
writeFileSync(`${dir}/found.json`, JSON.stringify(found, null, 1));
await browser.close();
