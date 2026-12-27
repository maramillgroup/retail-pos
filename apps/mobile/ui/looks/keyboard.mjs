// Настоящая встроенная клавиатура (симулятор iPhone, эмулятор Android): что открывает её само и что она закрывает.
// `phone` — { run(тело функции, ...аргументы), tap(css) — нажатие пальцем, shown() — открыта ли, shot(имя) }.
import { audit } from "./audit.ts";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Экран и кнопки, которыми до окна доходят. */
const PLACES = [
  ["home"],
  ["stock/products", "Поиск"],
  ["stock/products", "Фильтры"],
  ["stock/receipts", "Новая приёмка"],
  ["stock/receipts", "Новая приёмка", "Товары", "Добавить товар"],
  ["stock/writeoffs", "Новое списание", "Товары", "Добавить товар"],
  ["stock/suppliers?new=1"],
  ["stock/places?new=place"],
  ["sales/promos?new=1"],
  ["sales/orders?new=1"],
  ["sales/customers", "Фильтры"],
  ["money/expenses?new=1"],
  ["staff/employees?new=1"],
  ["assistant/tickets", "Новое обращение"],
  ["settings/company"],
  ["pos"],
];

const FIELDS = `
  const kind = 'input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]):not([type=color]), textarea';
  const top = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].at(-1) ?? document;
  document.querySelectorAll("[data-kb]").forEach((e) => e.removeAttribute("data-kb"));
  return [...top.querySelectorAll(kind)].filter((f) => !f.disabled && !f.readOnly && f.getClientRects().length).map((f, i) => {
    f.dataset.kb = i;
    return (f.labels?.[0]?.innerText ?? f.getAttribute("aria-label") ?? f.placeholder).trim().split("\\n")[0];
  });`;
const BUTTON = `
  const all = [...document.querySelectorAll("button")].filter((b) => b.getClientRects().length && !b.disabled);
  const b = all.findLast((b) => b.getAttribute("aria-label") === arguments[0] || b.innerText.trim() === arguments[0]);
  document.querySelectorAll("[data-kbtn]").forEach((e) => e.removeAttribute("data-kbtn"));
  if (b) b.dataset.kbtn = "";
  return Boolean(b);`;

export async function keyboardWalk(phone) {
  const out = [];
  const note = (screen, rule, what, by = 0) => {
    out.push({ screen, rule, what, by });
    console.log("  +", [screen, rule, what, by].join(" | "));
  };
  const heights = new Set();
  let n = 0;
  for (const [hash, ...buttons] of PLACES) {
    const screen = [hash, ...buttons].join(" › ");
    try {
      await phone.run("document.activeElement?.blur(); location.hash = '#/home'");
      await wait(500);
      await phone.run("location.hash = '#/' + arguments[0]", hash);
      await wait(1500);
      if (await phone.shown()) note(screen, "клавиатура открылась сама", "при открытии экрана");
      for (const b of buttons) {
        if (!(await phone.run(BUTTON, b))) throw new Error(`нет кнопки «${b}»`);
        await phone.tap("[data-kbtn]");
        await wait(1200);
        if (await phone.shown()) note(screen, "клавиатура открылась сама", `после «${b}»`);
      }
      const names = await phone.run(FIELDS);
      for (const [i, name] of names.entries()) {
        await phone.run("document.activeElement?.blur()");
        await wait(600);
        if (!(await phone.run("const f = document.querySelector(`[data-kb='${arguments[0]}']`); f?.scrollIntoView({ block: 'center' }); return Boolean(f)", i))) continue;
        await wait(150);
        await phone.tap(`[data-kb="${i}"]`);
        await wait(1100);
        const v = await phone.run("const v = visualViewport; return { inner: innerHeight, height: v.height, top: v.offsetTop, scroll: scrollY, focus: document.activeElement?.dataset.kb }");
        if (!(await phone.shown())) {
          note(screen, "клавиатура не открылась", `поле «${name}», курсор: ${v.focus ?? "нет"}`);
          continue;
        }
        heights.add(`${v.inner}/${Math.round(v.height)}/${Math.round(v.top)}/${Math.round(v.scroll)}`);
        const bottom = Math.max(0, v.inner - v.height - v.top);
        const flaws = await phone.run(`return (${audit.toString()})({ top: arguments[0], bottom: arguments[1], keyboard: true })`, v.top, bottom);
        for (const f of flaws) if (/клавиатурой|закрыт|нижней|ниже экрана|вырезом|закреплён/.test(f.rule)) note(`${screen}, поле «${name}»`, f.rule, f.what, f.by);
        await phone.shot(`kb-${String(n++).padStart(3, "0")}`);
      }
    } catch (e) {
      note(screen, "не пройдено", String(e.message ?? e).slice(0, 200));
    }
  }
  console.log("окно / видимая часть / сдвиг / прокрутка:", [...heights].join("  "));
  return out;
}
