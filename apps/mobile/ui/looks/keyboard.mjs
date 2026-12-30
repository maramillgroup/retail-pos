// Настоящая встроенная клавиатура (эмулятор Android): что открывает её само и что она закрывает.
// `phone` — { run(тело функции, ...аргументы), tap(css) — нажатие пальцем, shown() — открыта ли, shot(имя) }.
import { audit } from "./audit.ts";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Экран и кнопки, которыми до окна доходят. */
const PLACES = [
  ["home"],
  ["stock/products", "Поиск"],
  ["stock/products", "Фильтры"],
  ["stock/receipts", "Добавить", "Новая приёмка"],
  ["stock/receipts", "Добавить", "Новая приёмка", "Товары", "Добавить товар"],
  ["stock/writeoffs", "Новое списание", "Товары", "Добавить товар"],
  ["partners/suppliers?new=1"],
  ["stock/places?new=place"],
  ["sales/promos?new=1"],
  ["sales/orders?new=1"],
  ["partners/customers", "Фильтры"],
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
  const b = all.findLast((b) => b.getAttribute("aria-label") === arguments[0] || b.innerText.trim().split("\\n").at(-1) === arguments[0]);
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
  /** Клавиатура выезжает и прячется не сразу: ждём нужного до `ms`. */
  const until = async (want, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(250)) if ((await want()) === true) return true;
    return false;
  };
  const hide = async () => {
    await phone.run("document.activeElement?.blur()");
    if (!(await until(async () => !(await phone.shown()), 5000))) await phone.back?.();
    await wait(300);
  };
  for (const [hash, ...buttons] of PLACES) {
    const screen = [hash, ...buttons].join(" › ");
    try {
      await hide();
      await phone.run("location.hash = '#/home'");
      await wait(1000);
      await phone.run("location.hash = '#/' + arguments[0]", hash);
      if (await until(phone.shown, 3000)) note(screen, "клавиатура открылась сама", "при открытии экрана");
      for (const b of buttons) {
        if (!(await until(() => phone.run(BUTTON, b), 8000))) throw new Error(`нет кнопки «${b}»: ${await phone.run("return location.hash + ' ' + [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.innerText.trim()).join(', ').slice(0, 300)")}`);
        await phone.tap("[data-kbtn]");
        if (await until(phone.shown, 3000)) note(screen, "клавиатура открылась сама", `после «${b}»`);
      }
      const names = await phone.run(FIELDS);
      for (const [i, name] of names.entries()) {
        await hide();
        if (!(await phone.run("const f = document.querySelector(`[data-kb='${arguments[0]}']`); f?.scrollIntoView({ block: 'center' }); return Boolean(f)", i))) continue;
        await wait(150);
        await phone.tap(`[data-kb="${i}"]`);
        const open = await until(phone.shown, 4000);
        // Окно успевает подвинуться за клавиатурой.
        await wait(700);
        const v = await phone.run("const v = visualViewport; const a = document.activeElement; return { inner: innerHeight, height: v.height, top: v.offsetTop, scroll: scrollY, focus: a?.dataset.kb ?? `${a?.tagName}.${a?.className}`, mode: a?.inputMode }");
        if (!open) {
          note(screen, "клавиатура не открылась", `поле «${name}», курсор: ${v.focus}, ${v.mode}`);
          continue;
        }
        // Нажатие попало не в то поле — выводы о поле были бы чужими.
        if (v.focus !== String(i)) {
          note(screen, "курсор не в том поле", `«${name}»: ${v.focus}`);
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
