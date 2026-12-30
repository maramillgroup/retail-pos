// Настоящий Safari в симуляторе iPhone (Xcode): вход, все разделы, снимки экрана телефона целиком и та же проверка
// вида, что на наборе размеров. Клавиатуру так не проверить: нажатия драйвера курсор в поле не ставят. Драйвер — `safaridriver` самой macOS, без сторонних библиотек.
//   node --experimental-strip-types looks/simulator.mjs <UDID> <версия iOS> <папка отчёта>
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { audit } from "./audit.ts";

const [udid, version, dir] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });
const seed = readFileSync(process.env.SEED_FILE, "utf8");
const [, email, password] = /e-mail (\S+), пароль (\S+)/.exec(seed);
const [, pin] = /PIN для входа (\d{4})/.exec(seed);
const PORT = 4445;
let driver;
const drive = () => {
  driver = spawn("safaridriver", ["-p", String(PORT)], { stdio: "inherit" });
  driver.on("exit", (code, signal) => console.log("safaridriver завершился:", code ?? signal));
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  const res = await fetch(`http://localhost:${PORT}${path}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(300_000) });
  const { value } = await res.json();
  if (!res.ok) throw new Error(`${path}: ${JSON.stringify(value).slice(0, 400)}`);
  return value;
}

let id = "";
const run = (script, ...args) => call("POST", `/session/${id}/execute/sync`, { script, args });
const until = async (what, script, ...args) => {
  for (let i = 0; i < 60; i++) {
    if (await run(script, ...args).catch(() => false)) return;
    await wait(500);
  }
  shot("oshibka");
  throw new Error(`не дождались: ${what}; на экране: ${await run("return document.body.innerText.slice(0,400)").catch(String)}`);
};
const shot = (name) => execFileSync("xcrun", ["simctl", "io", udid, "screenshot", "--type=jpeg", `${dir}/${name}.jpg`], { stdio: "ignore" });
const element = (css) => call("POST", `/session/${id}/element`, { using: "css selector", value: css }).then((e) => Object.values(e)[0]);
/** Вписать как программа: набор через драйвер зависит от раскладки и подсказок клавиатуры телефона. */
const type = (css, text) => run("const f = document.querySelector(arguments[0]); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, arguments[1]); f.dispatchEvent(new Event('input', { bubbles: true }))", css, text);
const click = (text) => run("const b=[...document.querySelectorAll('button,[role=radio]')].find(b=>(b.innerText||b.ariaLabel||'').trim().includes(arguments[0])||b.getAttribute('aria-label')===arguments[0]); if(!b) return false; b.click(); return true;", text);

const SCREENS = ["home", "stock/products", "stock/receipts", "stock/writeoffs", "stock/inventory", "stock/places", "stock/revaluations", "partners/suppliers", "sales/checks", "partners/customers", "sales/promos", "sales/orders", "money/cash", "money/expenses", "analytics/overview", "staff/employees", "staff/timesheet", "assistant/kb", "settings", "notifications", "settings/look", "sales/promos?new=1", "stock/receipts?new=1", "pos"];
const found = [];
try {
  // На свежей машине драйвер поднимается не сразу и не всегда с первого раза.
  for (let i = 0; i < 240 && !(await call("GET", "/status").catch(() => null)); i++) {
    if (!driver || driver.exitCode !== null) drive();
    await wait(1000);
  }
  // Safari только что запущенного симулятора отвечает драйверу не с первого раза.
  const open = () => call("POST", "/session", { capabilities: { alwaysMatch: { browserName: "Safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": udid, "safari:platformVersion": version } } });
  const s = await open().catch(open).catch(open);
  id = s.sessionId;
  await call("POST", `/session/${id}/url`, { url: "http://127.0.0.1:8080/phone/" });
  await until("подключение", "return document.body.innerText.includes('Подключение телефона')");
  await wait(1000);
  shot("00-podklyuchenie");
  const agent = await run("return navigator.userAgent");
  await click("Войти как владелец");
  await until("вход владельца", "return !!document.querySelector('input[type=email]')");
  await run("[...document.querySelectorAll('input')].forEach((e,i)=>e.id='t'+i)");
  await type("#t0", email);
  await type("#t1", password);
  if (await run("return !!document.querySelector('#t2') && !document.querySelector('#t2').value")) await type("#t2", "Симулятор");
  await click("Далее");
  await until("чей телефон", "return document.body.innerText.includes('Чей это телефон?')");
  shot("01-chej-telefon");
  await click("Общий");
  await click("Подключить телефон");
  await until("сотрудники", "return [...document.querySelectorAll('button')].some(b=>/^Сотрудник: ./.test(b.ariaLabel||''))");
  await wait(800);
  shot("02-vhod");
  if (!(await run("const b=[...document.querySelectorAll('button')].find(b=>/^Сотрудник: ./.test(b.ariaLabel||'')); b.click(); return true"))) throw new Error("нет выбора сотрудника");
  await until("список сотрудников", "return [...document.querySelectorAll('[role=dialog] [role=radio]')].some(b=>b.innerText.includes('Дарья'))");
  await click("Дарья");
  await wait(500);
  for (const d of pin) {
    await wait(150);
    await click(`Цифра ${d}`);
  }
  await until("главная", "return !!document.querySelector('nav[aria-label=\"Меню\"]')");
  let n = 3;
  for (const screen of SCREENS) {
    await run("location.hash='#/'+arguments[0]", screen);
    await wait(700);
    await until(screen, "return !document.querySelector('.m-loading')");
    await wait(500);
    shot(`${String(n++).padStart(2, "0")}-${screen.replace(/[^a-z]+/g, "-")}`);
    const flaws = await run(`return (${audit.toString()})({ top: 0, bottom: 0, keyboard: false })`);
    for (const f of flaws) found.push({ ...f, screen, device: `iOS ${version}` });
  }
  const size = await run("return [innerWidth, innerHeight, devicePixelRatio, CSS.supports('selector(:has(a))')]");
  writeFileSync(`${dir}/info.json`, JSON.stringify({ agent, size, version }, null, 1));
  console.log(agent, size, "находок:", found.length);
  for (const line of new Set(found.map((f) => `${f.rule} | ${f.what} | ${f.by} | ${f.screen}`))) console.log("  +", line);
} finally {
  writeFileSync(`${dir}/found.json`, JSON.stringify(found, null, 1));
  if (id) await call("DELETE", `/session/${id}`).catch(() => undefined);
  driver?.kill();
}
