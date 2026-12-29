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
// Без вопроса Chrome об уведомлениях: его окно забирает нажатия.
sh("pm grant com.android.chrome android.permission.POST_NOTIFICATIONS");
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

/** Что сейчас на экране телефона, глазами самой Android: окна Chrome поверх страницы видны тоже. */
const nodes = () => {
  const xml = sh("uiautomator dump /sdcard/ui.xml > /dev/null 2>&1; cat /sdcard/ui.xml 2>/dev/null || true");
  return [...xml.matchAll(/<node [^>]*>/g)].map(([t]) => {
    const get = (k) => new RegExp(` ${k}="([^"]*)"`).exec(t)?.[1] ?? "";
    return { id: get("resource-id").split("/").at(-1), text: get("text") || get("content-desc"), at: get("bounds").match(/\d+/g).map(Number) };
  });
};
/** Низ страницы на экране: пробное нажатие в пустое место. От него и считается верх — строка адреса то есть, то нет. */
async function edge() {
  await run("window.at = null; for (const k of ['pointerdown', 'mousedown', 'click']) addEventListener(k, (e) => { if (window.done) return; e.preventDefault(); e.stopPropagation(); window.at = [e.clientX, e.clientY]; }, { capture: true })");
  for (let n = 0; n < 6; n++) {
    sh("input tap 200 900");
    for (let i = 0; i < 12 && !(await run("return window.at")); i++) await wait(250);
    const at = await run("return window.at && [window.at[0], window.at[1] - innerHeight].map((v) => v * devicePixelRatio)");
    if (at) {
      await wait(500);
      await run("window.done = true");
      return [Math.round(200 - at[0]), Math.round(900 - at[1])];
    }
    const no = nodes().find((v) => v.id === "negative_button");
    console.log("нажатие не дошло до страницы", no ? `— окно Chrome, «${no.text}»` : "");
    if (no) sh(`input tap ${(no.at[0] + no.at[2]) / 2} ${(no.at[1] + no.at[3]) / 2}`);
    await wait(1000);
  }
  throw new Error("нажатия не доходят до страницы");
}
let low = [0, 0];
const phone = {
  run,
  shown: async () => /mInputShown=true/.test(sh("dumpsys input_method | grep mInputShown")),
  tap: async (css) => {
    const p = await run("const r = document.querySelector(arguments[0]).getBoundingClientRect(); return [(r.left + Math.min(r.width / 2, 60)) * devicePixelRatio, (r.top + r.height / 2 - innerHeight) * devicePixelRatio]", css);
    sh(`input tap ${Math.round(low[0] + p[0])} ${Math.round(low[1] + p[1])}`);
  },
  back: async () => sh("input keyevent 111"),
  shot: async (name) => writeFileSync(`${dir}/${name}.png`, adb("exec-out", "screencap", "-p")),
};
await page.getByRole("button", { name: "Войти как владелец" }).click();
await page.getByLabel("E-mail").fill(email);
await page.getByLabel("Пароль").fill(password);
await page.getByLabel("Название телефона").fill("Эмулятор");
await page.getByRole("button", { name: "Далее" }).click();
await page.getByRole("radio", { name: "Общий" }).click();
await page.getByRole("button", { name: "Подключить телефон" }).click();
await page.getByRole("button", { name: /^Сотрудник: ./ }).click();
await page.getByRole("dialog", { name: "Сотрудник" }).getByRole("radio", { name: /Дарья/ }).click();
for (const d of pin) await page.getByRole("button", { name: `Цифра ${d}`, exact: true }).click();
await page.getByRole("navigation", { name: "Меню" }).waitFor();
console.log(await run("return navigator.userAgent + ' ' + innerWidth + 'x' + innerHeight + ' ' + devicePixelRatio"), "клавиатура:", sh("settings get secure default_input_method").trim(), "низ страницы:", (low = await edge()));
const found = await keyboardWalk(phone);
writeFileSync(`${dir}/found.json`, JSON.stringify(found, null, 1));
await browser.close();
