// Автоматический проход по экранам программы: копия (Chromium) или установленная программа на Windows (порт отладки WebView2).
// node walk.mjs --mode copy|cdp --role owner --out out.jsonl --only screens,width,buttons,fields,themes,roles
import { appendFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => { const [k, ...v] = s.trim().split(" "); return [k, v.join(" ") || true]; }));
const MODE = args.mode ?? "copy";
const OUT = args.out ?? `out-${MODE}.jsonl`;
const ONLY = String(args.only ?? "screens,width,themes,buttons,fields").split(",");
const LIMIT = args.screen ? new RegExp(String(args.screen)) : null;
const ROLE = String(args.role ?? "owner");
let pw; try { pw = await import("playwright-core"); } catch { pw = await import("playwright"); }
pw = pw.default ?? pw;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = new Set();
const put = (sect, screen, what, expect, ok, note = "", extra = {}) => {
  const key = [ROLE, sect, screen, what].join(" | ");
  if (done.has(key)) return; done.add(key);
  appendFileSync(OUT, JSON.stringify({ key, role: ROLE, sect, screen, what, expect, ok, note: String(note).slice(0, 300), ...extra }) + "\n");
};
// ——— подключение
const NAMES = { owner: /Дарья/, manager: /Марина/, seller: /Татьяна/ };
let page, browser, errs = [];
if (MODE === "cdp") {
  browser = await pw.chromium.connectOverCDP(String(args.url ?? "http://127.0.0.1:9333"));
  page = browser.contexts()[0].pages().find((p) => /tauri/.test(p.url())) ?? browser.contexts()[0].pages()[0];
} else {
  browser = await pw[args.engine ?? "chromium"].launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "ru-RU", timezoneId: "Asia/Almaty", ...(existsSync("state.json") ? { storageState: "state.json" } : {}) });
  page = await ctx.newPage();
}
page.setDefaultTimeout(5000);
page.on("pageerror", (e) => errs.push("скрипт: " + e.message));
page.on("console", (m) => { if (m.type() === "error" && !/status of (40\d|41\d|42\d)/.test(m.text())) errs.push("консоль: " + m.text()); });
page.on("response", (r) => { if (r.status() >= 500) errs.push(`сервер ${r.status()}: ${new URL(r.url()).pathname}`); });
page.on("dialog", (d) => d.dismiss().catch(() => {}));
page.on("filechooser", () => {});
const cdp = MODE === "cdp" ? await page.context().newCDPSession(page) : null;
async function size(w, h) {
  if (!cdp) return page.setViewportSize({ width: w ?? 1440, height: h ?? 900 });
  if (!w) return cdp.send("Emulation.clearDeviceMetricsOverride");
  return cdp.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 0, mobile: false });
}
async function login() {
  if (MODE !== "cdp") await page.goto("http://127.0.0.1:4173/");
  await sleep(1500);
  const nav = page.getByRole("navigation", { name: /Главное меню|Басты мәзір/ });
  if (MODE === "copy") {
    const cfg = JSON.parse((await import("node:fs")).readFileSync("users.json", "utf8"));
    if (await page.getByLabel("E-mail владельца").isVisible().catch(() => false)) {
      await page.getByLabel("E-mail владельца").fill(cfg.email); await page.getByLabel("Пароль").fill(cfg.password);
      await page.getByRole("button", { name: "Зарегистрировать компьютер" }).click(); await sleep(1500);
      await page.context().storageState({ path: "state.json" });
    }
    const list = page.locator('[aria-haspopup="listbox"]').first(); await list.click();
    await page.getByRole("option", { name: NAMES[ROLE] ?? new RegExp(ROLE) }).first().click();
    await page.locator("input").first().focus().catch(() => {});
    await page.keyboard.type(cfg.pins[ROLE] ?? "4826"); 
  } else if (!(await nav.isVisible().catch(() => false))) {
    const list = page.locator('[aria-haspopup="listbox"]').first();
    if (await list.isVisible().catch(() => false)) { await list.click(); await page.getByRole("option", { name: NAMES[ROLE] ?? new RegExp(ROLE) }).first().click(); }
  }
  await sleep(2000);
}
const go = async (hash) => {
  for (let i = 0; i < 3 && (await dialogs()) > 0; i++) await closeTop();
  await page.evaluate((h) => { if (location.hash === h) { location.hash = "#/settings/look"; setTimeout(() => (location.hash = h), 60); } else location.hash = h; }, hash);
  await sleep(500);
  await dropDirty();
  await page.locator('[aria-busy="true"]').first().waitFor({ state: "detached", timeout: 6000 }).catch(() => {});
  await sleep(200);
};
const dialogs = () => page.locator('[role="dialog"]').count();
async function dropDirty() {
  const d = page.getByRole("dialog").filter({ hasText: /не сохранен/i }).last();
  if (await d.isVisible().catch(() => false)) await d.getByRole("button", { name: /Не сохранять|без сохранения|Выйти/ }).first().click().catch(() => {});
}
async function closeTop() {
  const n = await dialogs(); if (!n) return true;
  await page.keyboard.press("Escape"); await sleep(250); await dropDirty(); await sleep(150);
  if ((await dialogs()) < n) return true;
  const b = page.getByRole("dialog").last().getByRole("button", { name: /^(Закрыть|Отмена|Нет|Понятно|Не сейчас)$/ }).first();
  if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await sleep(250); await dropDirty(); }
  return (await dialogs()) < n;
}
// ——— проверки вида, выполняются внутри страницы
const look = () => page.evaluate(() => {
  const bad = { overflow: document.documentElement.scrollWidth > innerWidth + 1, covered: [], away: [], cut: [], text: [], contrast: [] };
  const desc = (e) => { const l = e?.getAttribute?.("aria-label") || e?.innerText?.trim().split("\n")[0]?.slice(0, 40) || ""; const c = typeof e?.className === "string" ? e.className.split(" ").slice(0, 2).join(".") : ""; return `${e?.tagName?.toLowerCase()}.${c} «${l}»`; };
  const modal = [...document.querySelectorAll('[aria-modal="true"]')].pop() ?? null;
  const root = modal ?? document;
  const seen = (el) => { const r = el.getBoundingClientRect(); let c = { l: 0, t: 0, r: innerWidth, b: innerHeight }; for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY)) { const q = p.getBoundingClientRect(); c = { l: Math.max(c.l, q.left), t: Math.max(c.t, q.top), r: Math.min(c.r, q.right), b: Math.min(c.b, q.bottom) }; } } return { l: Math.max(r.left, c.l), r: Math.min(r.right, c.r), t: Math.max(r.top, c.t), b: Math.min(r.bottom, c.b) }; };
  for (const el of root.querySelectorAll('a[href],button,[role=button],[role=radio],[role=tab],[role=menuitem],[role=checkbox],[role=switch],input:not([type=hidden]),textarea')) {
    if (el.closest('[aria-hidden="true"],.uk-print-area')) continue;
    const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) continue;
    const s = getComputedStyle(el); if (s.visibility === "hidden" || s.pointerEvents === "none" || s.opacity === "0") continue;
    const v = seen(el);
    if (v.r - v.l < Math.min(r.width, 24) - 2) { let sc = false; for (let p = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) sc = true; if (!sc && r.bottom > 0 && r.top < innerHeight && !el.closest("nav,.uk-sb") && s.clip === "auto" && r.width > 12) bad.away.push(desc(el)); }
    if (v.r - v.l < 4 || v.b - v.t < 4) continue;
    const hit = document.elementFromPoint((v.l + v.r) / 2, (v.t + v.b) / 2);
    if (hit && !(el === hit || el.contains(hit) || hit.contains(el) && !hit.matches("header,nav,[role=dialog],[class*=bar]"))) {
      if ([...(el.labels ?? [])].some((l) => l.contains(hit)) || (hit.closest("thead") && el.closest("tbody")) || hit.closest(".uk-pop,[role=menu],[role=listbox],[class*=__pop],.uk-toast,.uk-stabs,[class*=sticky]") || hit.closest("tr") && hit.closest("tr") === el.closest("tr")) {} else bad.covered.push(`${desc(el)} ← ${desc(hit)}`);
    }
    if (el.tagName === "BUTTON" && el.scrollWidth > el.clientWidth + 2 && s.overflow !== "visible") bad.cut.push(desc(el));
  }
  const t = (modal ?? document.body).innerText;
  for (const re of [/undefined/, /\bNaN\b/, /\[object/, /Внутренняя ошибка/, /\{\$?[a-z_]+\}/i, /\bnull\b/, /Invalid Date/, /\b(?:app|kit|pos|stock|settings|common|money|staff|sales|notify|assistant)\.[a-z_]{4,}/]) { const m = re.exec(t); if (m) bad.text.push(m[0]); }
  return bad;
});
const contrast = () => page.evaluate(() => {
  const lum = (c) => { const a = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2]; };
  const cv = document.createElement("canvas"); cv.width = cv.height = 1; const cx = cv.getContext("2d", { willReadFrequently: true });
  const rgb = (s) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const out = [];
  for (const el of document.querySelectorAll("body *")) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.bottom < 0 || r.top > innerHeight) continue;
    const s = getComputedStyle(el); if (s.visibility === "hidden") continue;
    if (el.closest("[disabled],[aria-disabled=true],.uk-print-area,[aria-hidden=true],[data-disabled]")) continue;
    let op = 1, bg = null, img = false; for (let p = el; p; p = p.parentElement) { const q = getComputedStyle(p); op *= +q.opacity; if (!bg) { if (q.backgroundImage !== "none") { img = true; break; } const b = rgb(q.backgroundColor); if (b[3] > 0.98) bg = b; else if (b[3] > 0.02) { img = true; break; } } }
    if (img || !bg || op < 0.9) continue;
    const f = rgb(s.color); if (f[3] < 0.98) continue;
    const a = lum(f), b = lum(bg), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.66 && +s.fontWeight >= 700);
    if (k < (big ? 3 : 4.5) - 0.05) out.push(`«${el.textContent.trim().slice(0, 30)}» ${k.toFixed(1)}`);
  }
  return [...new Set(out)];
});
const verdict = (b) => [b.overflow && "экран шире окна", ...b.covered.map((x) => "закрыто: " + x), ...b.away.map((x) => "ушло за край: " + x), ...b.cut.map((x) => "обрезано: " + x), ...b.text.map((x) => "текст: " + x)].filter(Boolean);
// ——— элементы экрана
const SEL = 'button,a[href],[role=button],[role=switch],[role=checkbox],[role=radio],[role=tab],[role=combobox],input:not([type=hidden]),textarea';
const list = (inDialog) => page.evaluate(([SEL, inDialog]) => {
  const root = inDialog ? [...document.querySelectorAll('[role="dialog"]')].pop() : (document.querySelector(".uk-frame__main") ?? document.querySelector("main") ?? document.body);
  if (!root) return [];
  const out = [], used = {};
  for (const el of root.querySelectorAll(SEL)) {
    if (el.closest("tbody,.uk-print-area,[aria-hidden=true]")) continue;
    const r = el.getBoundingClientRect(); const box = el.matches("input[type=checkbox],input[type=radio]"); if (!box && (r.width < 3 || r.height < 3)) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    let name = el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby") ?? "").split(" ").map((i) => document.getElementById(i)?.innerText ?? "").join(" ").trim() || [...(el.labels ?? [])].map((l) => l.innerText).join(" ") || el.innerText || el.placeholder || el.title || "";
    name = name.trim().replace(/\s+/g, " ").replace(/ ?[▲▼↑↓]$/, "").replace(/\d+/g, "#").slice(0, 60);
    const field = el.matches("textarea,input:not([type=checkbox]):not([type=radio]):not([type=file])");
    const grp = el.closest("[role=radiogroup],[role=region],fieldset,.uk-nset-ev"); const g = grp && grp !== root ? (grp.getAttribute("aria-label") || grp.querySelector("b,h2,h3,legend")?.innerText || "").split("\n")[0].slice(0, 40) : "";
    const base = `${field ? "поле" : box || el.matches("[role=switch],[role=checkbox]") ? "переключатель" : el.matches("[role=radio]") ? "вариант" : el.matches("[aria-haspopup=listbox]") ? "список" : el.matches("a") ? "ссылка" : "кнопка"} «${name || "без названия"}»${g && !name.startsWith(g) ? ` (${g.replace(/\d+/g, "#")})` : ""}`;
    used[base] = (used[base] ?? 0) + 1; if (used[base] > 1) continue;
    out.push({ key: base, name, field, kind: base.split(" ")[0], off: el.disabled || el.getAttribute("aria-disabled") === "true", file: el.type === "file", noname: !name, idx: [...root.querySelectorAll(SEL)].indexOf(el) });
  }
  return out;
}, [SEL, inDialog]);
const rootOf = (inDialog) => inDialog ? page.getByRole("dialog").last() : page.locator(".uk-frame__main,main").first();
const find = async (it, inDialog) => { const now = await list(inDialog); const m = now.find((x) => x.key === it.key); return m ? rootOf(inDialog).locator(SEL).nth(m.idx) : null; };
const snap = () => page.evaluate(() => location.hash + "|" + document.body.innerText + "|" + [...document.querySelectorAll("[aria-expanded],[aria-checked],[aria-pressed],[aria-selected],[aria-current],input,textarea")].map((e) => `${e.getAttribute("aria-expanded")}${e.getAttribute("aria-checked")}${e.getAttribute("aria-pressed")}${e.getAttribute("aria-current")}${e.checked}${e.value}`).join() + document.querySelectorAll("*").length + (document.activeElement?.className ?? "") + document.documentElement.dataset.theme + document.documentElement.dataset.scale);
// опасное: на общем магазине не нажимается
const DANGER = /Отвязать|Удалить|Закрыть доступ|Восстанов|Провести|Отменить пров|Стереть|Заблокир|Выйти|Закрыть смену|Закрыть месяц|Открыть (смену|доступ)|Начать|Создать копию|Скачать|Напечатать|^Печать$|Печать бейдж|Распечатать|Отправить|Оплатить|Выдать|Сохранить|Подтвердить|Отклонить|Добавить$|Прочит|Выпустить|Сбросить|Завершить|Запустить|Продолжить|Новый PIN|временный|Отключить|Подключить|Применить|Готово|Включить|Telegram|Выгрузить|Проверить|Копировать|PDF|Excel$|Сделать|Создать$|Провер|Имитац|Без связи|Нет связи|Повторить/i;
const isSet = (s) => /^Настройки/.test(s);
async function react(it, inDialog, screen, sect) {
  errs = [];
  const el = await find(it, inDialog); if (!el) return;
  const where = `${it.key}`;
  if (it.off) return put(sect, screen, where, "неактивно, пока нельзя", true, "неактивно");
  if (it.file) return;
  if (DANGER.test(it.name) && !/^Поделиться/.test(it.name) && !args.all) return put(sect, screen, where, "действие выполняется", null, "нажимается отдельным сценарием");
  if (MODE === "cdp" && isSet(screen) && (/переключатель|вариант/.test(it.kind) || await el.evaluate((e) => e.hasAttribute("aria-pressed")).catch(() => false))) return put(sect, screen, where, "меняется и сохраняется", null, "общий магазин: отдельным сценарием");
  const d0 = await dialogs(), s0 = await snap(), h0 = await page.evaluate(() => location.hash);
  const chosen = await el.evaluate((e) => e.getAttribute("aria-checked") === "true" && e.getAttribute("role") === "radio" || e.getAttribute("aria-current") || e.getAttribute("aria-selected") === "true" || e.getAttribute("aria-pressed") === "true" || (e.matches("a") && e.getAttribute("href") === location.hash)).catch(() => false);
  try { await el.scrollIntoViewIfNeeded(); if (it.kind === "переключатель") await el.click({ force: true, timeout: 3000 }); else await el.click({ timeout: 3000 }); }
  catch (e) { return put(sect, screen, where, "нажимается", false, "не нажимается: " + String(e.message).split("\n").filter((l) => /intercepts|visible|enabled|Timeout/.test(l)).slice(0, 2).join("; ")); }
  await sleep(450);
  const s1 = await snap(); const v = verdict(await look());
  const why = [...errs, ...v]; if (s0 === s1 && !chosen && it.kind !== "поле") why.push("ничего не изменилось");
  const opened = (await dialogs()) > d0; const h1 = await page.evaluate(() => location.hash);
  put(sect, screen, where, opened ? "открывает окно" : h1 !== h0 ? "открывает экран" : "срабатывает", why.length === 0, why.join("; "), it.noname ? { noname: true } : {});
  if (it.noname) put(sect, screen, where + " — подпись", "у кнопки есть название", false, "нет подписи");
  if (s1 === "" ) return;
  return { opened, moved: h1 !== h0, h1 };
}
const VALUES = [
  ["русские буквы", "Щётка «Ёлка» №5"], ["казахские буквы", "Аяқ киім әғқңөұүһі ӘҒҚҢӨҰҮҺІ"], ["латиница", "Shoe Müller & Söhne"], ["турецкие и польские буквы", "ığüşöç łżźćń"],
  ["китайские и арабские", "女鞋 حذاء"], ["эмодзи", "👠🥿 тест"], ["знаки и разметка", "<b>x</b> ' \" \\ %s {0} ; --"], ["длинный текст 300 знаков", "Очень длинное значение ".repeat(13).slice(0, 300)],
  ["только пробелы", "     "], ["отрицательное и дробное", "-12,5"], ["большое число", "99999999999999999999"], ["ноль", "0"],
];
async function field(it, inDialog, screen) {
  if (it.off) return put("Поля", screen, it.key, "неактивно", true, "неактивно");
  for (const [kind, val] of VALUES) {
    errs = [];
    const el = await find(it, inDialog); if (!el) return;
    if (await el.evaluate((e) => e.readOnly).catch(() => true)) return put("Поля", screen, it.key, "только выбор или просмотр", true, "ввода нет");
    let got = "";
    try { await el.fill("", { timeout: 2500 }); await el.pressSequentially(val.slice(0, kind.startsWith("длин") ? 0 : 60), { timeout: 4000 }); if (kind.startsWith("длин")) await el.fill(val); await sleep(120); got = await el.inputValue(); }
    catch (e) { put("Поля", screen, `${it.key}: ${kind}`, "поле принимает ввод или объясняет отказ", false, "ввод не удался: " + e.message.split("\n")[0]); continue; }
    if (kind === VALUES[0][0]) { await page.keyboard.press("Tab"); await sleep(100); }
    const v = verdict(await look()); const inj = await page.evaluate(() => [...document.querySelectorAll("b")].some((b) => b.innerText === "x"));
    const why = [...errs, ...v]; if (inj) why.push("разметка выполнилась"); if (/�/.test(got)) why.push("испорчены знаки");
    const lost = got !== val && !why.length;
    put("Поля", screen, `${it.key}: ${kind}`, "поле принимает ввод или объясняет отказ", why.length === 0, why.join("; ") || (lost ? `в поле осталось «${got.slice(0, 40)}»` : ""), { got: got.slice(0, 60) });
  }
  const el = await find(it, inDialog); if (el) await el.fill("").catch(() => {});
}
// ——— экраны
const S = [["Главная", "#/home"], ["Продажи › Чеки", "#/sales/checks"], ["Продажи › Заказы", "#/sales/orders"], ["Контрагенты › Покупатели", "#/partners/customers"], ["Продажи › Акции", "#/sales/promos"],
  ["Склад › Товары", "#/stock/products"], ["Склад › Приёмка", "#/stock/receipts"], ["Склад › Списание", "#/stock/writeoffs"], ["Склад › Инвентаризация", "#/stock/inventory"], ["Склад › Места хранения", "#/stock/places"], ["Склад › Переоценка", "#/stock/revaluations"], ["Контрагенты › Поставщики", "#/partners/suppliers"],
  ["Деньги › Касса", "#/money/cash"], ["Деньги › Расходы", "#/money/expenses"], ["Деньги › Прибыль", "#/money/profit"],
  ["Аналитика › Обзор", "#/analytics/overview"], ["Аналитика › Товары", "#/analytics/goods"], ["Аналитика › Размеры", "#/analytics/sizes"], ["Аналитика › Продавцы", "#/analytics/sellers"], ["Аналитика › Склад", "#/analytics/stock"],
  ["Персонал › Сотрудники", "#/staff/employees"], ["Персонал › Табель", "#/staff/timesheet"], ["Помощник › Вопросы", "#/assistant"], ["Помощник › Обращения", "#/assistant/tickets"], ["Помощник › База знаний", "#/assistant/knowledge"],
  ["Уведомления", "#/notifications"], ["Настройки › Профиль компании", "#/settings/company"], ["Настройки › Общие", "#/settings/general"], ["Настройки › Роли и права", "#/settings/roles"], ["Настройки › Конфиденциальность и безопасность", "#/settings/security"], ["Настройки › Устройства", "#/settings/security/devices"], ["Настройки › Уведомления", "#/settings/notify"], ["Настройки › Печать", "#/settings/print"], ["Настройки › Печать › Этикетки", "#/settings/print/labels"], ["Настройки › Печать › Документы", "#/settings/print/docs"], ["Настройки › Контрагенты", "#/settings/customers"], ["Настройки › Помощник", "#/settings/assist"], ["Настройки › Связь и копии", "#/settings/sync"], ["Настройки › Внешний вид", "#/settings/look"]];
await size(MODE === "cdp" ? 0 : 1440, 900);
await login();
if (args.shot) { await page.screenshot({ path: "login.png" }); }
// карточки и документы: первая строка каждого списка
const DOCS = [["Продажи › Чеки", "Чек"], ["Продажи › Заказы", "Заказ"], ["Контрагенты › Покупатели", "Карточка покупателя"], ["Продажи › Акции", "Акция"], ["Склад › Товары", "Карточка товара"], ["Склад › Приёмка", "Приёмка"], ["Склад › Списание", "Списание"], ["Склад › Инвентаризация", "Инвентаризация"], ["Склад › Переоценка", "Переоценка"], ["Деньги › Касса", "Смена"], ["Персонал › Сотрудники", "Карточка сотрудника"]];
const all = [...S];
for (const [src, name] of DOCS) {
  const h = S.find((x) => x[0] === src)[1]; await go(h);
  const hrefs = await page.locator("tbody a[href]").evaluateAll((a) => [...new Set(a.map((x) => x.getAttribute("href")))]).catch(() => []);
  if (hrefs[0]) all.push([`${src} › ${name}`, hrefs[0].replace(/^.*#/, "#")]);
}
const screens = all.filter(([n]) => !LIMIT || LIMIT.test(n));
for (const [name, hash] of screens) {
  errs = []; await size(MODE === "cdp" ? 0 : 1440, 900); await go(hash);
  const at = await page.evaluate(() => location.hash); const body = await page.evaluate(() => (document.querySelector("main") ?? document.body).innerText);
  const closed = /закрыт для вашей роли|нет доступа|недоступ/i.test(body) || (!at.startsWith(hash.split("/").slice(0, 3).join("/")) && hash !== "#/assistant");
  if (ONLY.includes("screens")) { const v = verdict(await look()); put("Экраны", name, "экран открывается", "есть данные или понятное пустое состояние, без ошибок", errs.length + v.length === 0 && body.trim().length > 10, closed ? `закрыт для роли (${at})` : [...errs, ...v].join("; "), { closed }); }
  if (closed) continue;
  if (ONLY.includes("width")) for (const [w, h] of [[1920, 1080], [1440, 900], [1366, 768], [1280, 800], [1100, 700], [960, 640], [800, 600], [640, 720]]) {
    errs = []; await size(w, h); await sleep(350); const v = [...verdict(await look()), ...errs]; put("Ширина окна", name, `${w}×${h}`, "всё влезает, кнопки видны и не закрыты", v.length === 0, v.slice(0, 4).join("; "));
  }
  if (ONLY.includes("themes")) {
    await size(MODE === "cdp" ? 0 : 1440, 900);
    const was = await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.scale]);
    for (const [t, tn] of [["classic", "Классика"], ["graphite", "Графит"], ["sea", "Море"], ["caramel", "Карамель"], ["dusk", "Сумерки"], ["lilac", "Сирень"], ["forest", "Лес"], ["rose", "Роза"], ["midnight", "Полночь"]]) {
      await page.evaluate((x) => { document.documentElement.dataset.theme = x; }, t); await sleep(320); const c = await contrast(); put("Темы", name, `тема «${tn}»`, "текст читается: контраст не ниже 4,5", c.length === 0, c.slice(0, 5).join("; "));
    }
    await page.evaluate((x) => { if (x[0]) document.documentElement.dataset.theme = x[0]; else delete document.documentElement.dataset.theme; }, was);
    for (const sc of ["90", "115"]) for (const w of [1366, 960]) { await size(w, 768); await page.evaluate((x) => { document.documentElement.dataset.scale = x; dispatchEvent(new Event("resize")); }, sc); await sleep(300); const v = verdict(await look()); put("Размер текста", name, `${sc} % при ширине ${w}`, "ничего не обрезано и не закрыто", v.length === 0, v.slice(0, 4).join("; ")); }
    await page.evaluate((x) => { if (x[1]) document.documentElement.dataset.scale = x[1]; else delete document.documentElement.dataset.scale; dispatchEvent(new Event("resize")); }, was); await size(MODE === "cdp" ? 0 : 1440, 900);
  }
  if (ONLY.includes("buttons") || ONLY.includes("fields")) {
    await go(hash); const items = await list(false);
    for (const it of items) {
      if (it.field) { if (ONLY.includes("fields") && !(MODE === "cdp" && isSet(name))) { await go(hash); await field(it, false, name); await dropDirty(); } continue; }
      if (!ONLY.includes("buttons")) continue;
      await go(hash);
      const r = await react(it, false, name, "Кнопки");
      if (r?.opened) {
        const inner = await list(true); const panel = `${name} › окно «${it.name}»`;
        const reopen = async () => { for (let i = 0; i < 3 && (await dialogs()); i++) await closeTop(); await go(hash); const e = await find(it, false); if (!e) return false; await e.click().catch(() => {}); await sleep(450); return (await dialogs()) > 0; };
        for (const s of inner) {
          if (!(await dialogs()) && !(await reopen())) break;
          if (s.field) { if (ONLY.includes("fields")) await field(s, true, panel); continue; }
          const rr = await react(s, true, panel, "Кнопки в окнах");
          if (rr && (rr.opened || rr.moved || !(await dialogs()))) await reopen(); else if (rr && /список|вариант/.test(s.kind)) { await page.keyboard.press("Escape"); await sleep(150); }
        }
        if (await dialogs()) { errs = []; const c = await closeTop(); put("Кнопки в окнах", panel, "закрыть клавишей Esc", "окно закрывается", c && !errs.length, errs.join("; ")); }
      } else if (r && (!r.moved || /^(Нов|Добавить|Изменить|Создать|\+)/.test(it.name))) {
        // раскрылось меню, список или форма на той же странице
        const pop = await page.locator("[role=menuitem],[role=option],[role=menuitemcheckbox],[role=menuitemradio]").evaluateAll((e) => e.filter((x) => x.getBoundingClientRect().width > 0).map((x) => x.innerText.trim().replace(/\s+/g, " ").replace(/\d+/g, "#").slice(0, 50))).catch(() => []);
        for (const p of [...new Set(pop)].slice(0, 25)) put("Меню и списки", `${name} › «${it.name}»`, `пункт «${p}»`, "виден и читается", true);
        await page.keyboard.press("Escape");
        const more = (await list(false)).filter((x) => !items.some((y) => y.key === x.key)); 
        for (const m of more.filter((x) => !(r.moved && x.kind === "ссылка"))) { const now = (await list(false)).some((x) => x.key === m.key); if (!now) { await go(hash); const e = await find(it, false); await e?.click().catch(() => {}); await sleep(350); }
          if (m.field) { if (ONLY.includes("fields") && !(MODE === "cdp" && isSet(name))) await field(m, false, `${name} › «${it.name}»`); } else await react(m, false, `${name} › «${it.name}»`, "Кнопки"); if (await dialogs()) await closeTop(); }
      }
    }
  }
  console.log(new Date().toISOString().slice(11, 19), name, done.size);
}
await size(MODE === "cdp" ? 0 : 1440, 900); await go("#/home").catch(() => {});
console.log("ГОТОВО", done.size);
if (MODE === "copy") await browser.close(); process.exit(0);
