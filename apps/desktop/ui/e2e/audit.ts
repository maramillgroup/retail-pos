import { mkdirSync, appendFileSync } from "node:fs";
import type { Page } from "@playwright/test";

/**
 * Проверка «руками» каждого экрана (аудит перед приёмкой): то, что заметит продавец, а снимки не покажут.
 * - перекрытие: каждый видимый элемент управления (кнопка, ссылка, поле, вкладка, ячейка строки-ссылки) проверяется
 *   `elementFromPoint` в своей видимой середине — сверху должен быть он сам, а не шапка таблицы, меню или панель;
 * - строка-ссылка таблицы нажимается не только по названию: щелчок по последней ячейке открывает строку;
 * - каждое меню (⚙, «+», магазин) открывается, его пункты не перекрыты, закрывается по Esc и щелчком мимо;
 * - окна и панели закрываются по Esc; «назад / вперёд» возвращают экран.
 * Найденное пишется в e2e/screenshots/audit/issues.jsonl, снимок каждого состояния — рядом.
 */
export type Issue = { where: string; kind: string; what: string; by?: string; shot?: string };

const OUT = "e2e/screenshots/audit";
let counter = 0;

export function engine(page: Page): string {
  return page.context().browser()?.browserType().name() ?? "browser";
}

export async function shot(page: Page, name: string): Promise<string> {
  mkdirSync(OUT, { recursive: true });
  counter += 1;
  const vw = page.viewportSize()?.width ?? 0;
  const file = `${OUT}/${engine(page)}-${String(counter).padStart(4, "0")}-${vw}-${name.replace(/[^\p{L}\p{N}]+/gu, "_").slice(0, 80)}.png`;
  await page.screenshot({ path: file, animations: "disabled" });
  return file;
}

export function report(page: Page, i: Issue) {
  mkdirSync(OUT, { recursive: true });
  appendFileSync(`${OUT}/issues.jsonl`, `${JSON.stringify({ engine: engine(page), width: page.viewportSize()?.width, ...i })}\n`);
}

export function note(page: Page, where: string, what: string) {
  mkdirSync(OUT, { recursive: true });
  appendFileSync(`${OUT}/checked.jsonl`, `${JSON.stringify({ engine: engine(page), width: page.viewportSize()?.width, where, what })}\n`);
}

/** Перекрытые элементы управления на экране (в открытом окне — только внутри окна). */
export async function overlaps(page: Page): Promise<{ el: string; by: string }[]> {
  return page.evaluate(() => {
    const desc = (e: Element | null): string => {
      if (!e) return "—";
      const label = e.getAttribute("aria-label") || (e as HTMLElement).innerText?.trim().split("\n")[0]?.slice(0, 40) || "";
      const cls = typeof e.className === "string" ? e.className.split(" ").filter(Boolean).slice(0, 2).join(".") : "";
      return `${e.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${label ? ` «${label}»` : ""}`;
    };
    const modal = [...document.querySelectorAll('[aria-modal="true"]')].pop() ?? null;
    const root: ParentNode = modal ?? document;
    const sel =
      'a[href], button, [role="button"], [role="radio"], [role="tab"], [role="menuitem"], [role="checkbox"], [role="switch"], input:not([type="hidden"]), select, textarea, tr.uk-row > td';
    const out: { el: string; by: string }[] = [];
    for (const el of root.querySelectorAll(sel)) {
      if (el.closest('[aria-hidden="true"]') || el.closest(".uk-print-area")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.pointerEvents === "none" || cs.display === "none") continue;
      let clip = { l: 0, t: 0, r: window.innerWidth, b: window.innerHeight };
      for (let p = el.parentElement; p; p = p.parentElement) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(`${s.overflowX} ${s.overflowY}`)) {
          const q = p.getBoundingClientRect();
          clip = { l: Math.max(clip.l, q.left), t: Math.max(clip.t, q.top), r: Math.min(clip.r, q.right), b: Math.min(clip.b, q.bottom) };
        }
      }
      const l = Math.max(r.left, clip.l);
      const rr = Math.min(r.right, clip.r);
      const t = Math.max(r.top, clip.t);
      const b = Math.min(r.bottom, clip.b);
      if (rr - l < 4 || b - t < 4) continue;
      const x = (l + rr) / 2;
      const y = (t + b) / 2;
      const hit = document.elementFromPoint(x, y);
      if (!hit || el === hit || el.contains(hit)) continue;
      // Ячейка строки-ссылки: попали в ссылку той же строки — так и задумано.
      if (el.tagName === "TD" && hit.closest("tr") === el.closest("tr")) continue;
      // Подпись поля, поле внутри подписи.
      if ((el as HTMLInputElement).labels && [...((el as HTMLInputElement).labels ?? [])].some((lb) => lb.contains(hit))) continue;
      // Закреплённая шапка таблицы над прокрученными строками той же таблицы — так и задумано.
      if (hit.closest("thead") && hit.closest("table") === el.closest("table") && el.closest("tbody")) continue;
      // Открытое меню поверх элементов страницы — так и задумано.
      if (hit.closest(".uk-pop, [role='menu'], [role='listbox']") && !el.closest(".uk-pop, [role='menu'], [role='listbox']")) continue;
      out.push({ el: desc(el), by: desc(hit) });
    }
    return out;
  });
}

/** Аудит состояния: снимок, перекрытия. */
export async function check(page: Page, where: string): Promise<void> {
  await page.waitForTimeout(250);
  const file = await shot(page, where);
  for (const o of await overlaps(page)) report(page, { where, kind: "перекрыт", what: o.el, by: o.by, shot: file });
  // На широком окне (от 1280) таблица не должна прокручиваться вбок: в макетах все столбцы видны.
  if ((page.viewportSize()?.width ?? 0) >= 1280) {
    const wide = await page.locator(".uk-table-wrap").evaluateAll((ws) =>
      ws.filter((w) => w.scrollWidth > w.clientWidth + 1).map((w) => `«${w.querySelector("caption")?.textContent ?? "таблица"}»: шире на ${w.scrollWidth - w.clientWidth} px`),
    );
    for (const w of wide) report(page, { where, kind: "таблица шире экрана", what: w, shot: file });
  }
  note(page, where, "снимок и перекрытия");
}

/** Строки-ссылки: щелчок по последней ячейке первой строки каждой таблицы должен открыть строку. */
export async function rowClicks(page: Page, where: string): Promise<void> {
  const tables = page.locator("table.uk-table");
  const n = await tables.count();
  for (let i = 0; i < n; i++) {
    const row = tables.nth(i).locator("tbody tr.uk-row").first();
    if ((await row.count()) === 0 || !(await row.isVisible())) continue;
    const caption = (await tables.nth(i).locator("caption").innerText().catch(() => "")) || `таблица ${i + 1}`;
    const cells = row.locator("td:not(.uk-table__sel):not(.uk-table__chev)");
    const cellCount = await cells.count();
    if (cellCount < 2) continue;
    const before = await page.evaluate(() => window.location.hash);
    const dialogs = await page.locator('[role="dialog"]').count();
    const target = cells.nth(cellCount - 1);
    await target.scrollIntoViewIfNeeded();
    await target.click({ position: { x: 6, y: 6 }, force: true, timeout: 4000 }).catch(() => undefined);
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => window.location.hash);
    const opened = (await page.locator('[role="dialog"]').count()) > dialogs;
    note(page, where, `строка «${caption}»: щелчок по последней ячейке`);
    if (after === before && !opened) {
      report(page, { where, kind: "строка не нажимается", what: `«${caption}»: щелчок по последней ячейке первой строки ничего не открыл`, shot: await shot(page, `${where}-строка-${caption}`) });
      continue;
    }
    if (after !== before) {
      await check(page, `${where} → строка «${caption}»`);
      // Назад / вперёд — кнопками верхней полосы (в приложении нет кнопок браузера).
      await page.getByRole("button", { name: "Назад", exact: true }).first().click();
      await page.waitForTimeout(400);
      if ((await page.evaluate(() => window.location.hash)) !== before) report(page, { where, kind: "назад", what: `после строки «${caption}» «Назад» не вернул ${before}` });
      // В узком окне «Вперёд» в полосе нет (как в макете) — там вперёд только браузером.
      const fwd = page.getByRole("button", { name: "Вперёд", exact: true }).first();
      if (await fwd.isVisible()) await fwd.click();
      else await page.goForward();
      await page.waitForTimeout(400);
      if ((await page.evaluate(() => window.location.hash)) !== after) report(page, { where, kind: "вперёд", what: `«Вперёд» не вернул ${after}` });
      await page.getByRole("button", { name: "Назад", exact: true }).first().click();
      await page.waitForTimeout(400);
    } else {
      await check(page, `${where} → окно строки «${caption}»`);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
      if ((await page.locator('[role="dialog"]').count()) > dialogs) {
        report(page, { where, kind: "Esc", what: `окно строки «${caption}» не закрылось по Esc`, shot: await shot(page, `${where}-esc`) });
        const close = page.locator('[role="dialog"]').last().getByRole("button", { name: /Закрыть|Отмена/ }).first();
        if (await close.count()) await close.click();
      }
    }
  }
}

/** Меню и окна по кнопкам: открыть, проверить, закрыть Esc и щелчком мимо. */
export async function popups(page: Page, where: string): Promise<void> {
  // Открыто окно или панель — проверяем только кнопки внутри него (остальное закрыто затемнением).
  const modal = page.locator('[aria-modal="true"]').last();
  const scope = (await modal.count()) ? modal : page.locator("main");
  const triggers = scope.locator("button[aria-haspopup], button[aria-expanded]");
  const n = await triggers.count();
  const seen = new Set<string>();
  for (let i = 0; i < n; i++) {
    const t = triggers.nth(i);
    if (!(await t.isVisible()) || !(await t.isEnabled())) continue;
    const name = (await t.getAttribute("aria-label")) || (await t.innerText()).trim().slice(0, 30) || `кнопка ${i}`;
    if (seen.has(name)) continue;
    seen.add(name);
    const dialogs = await page.locator('[role="dialog"]').count();
    if (!(await t.click({ timeout: 4000 }).then(() => true).catch(() => false))) {
      report(page, { where, kind: "не нажимается", what: `«${name}»: кнопку закрывает другой элемент`, shot: await shot(page, `${where}-${name}-закрыта`) });
      continue;
    }
    await page.waitForTimeout(300);
    const expanded = await t.getAttribute("aria-expanded", { timeout: 1000 }).catch(() => null);
    const opened = expanded === "true" || (await page.locator('[role="dialog"]').count()) > dialogs || (await page.locator(".uk-pop").count()) > 0;
    note(page, where, `меню «${name}»`);
    if (!opened) {
      report(page, { where, kind: "не открылось", what: `«${name}»`, shot: await shot(page, `${where}-${name}`) });
      continue;
    }
    await check(page, `${where} · ${name}`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const still = (await t.getAttribute("aria-expanded", { timeout: 1000 }).catch(() => null)) === "true" || (await page.locator('[role="dialog"]').count()) > dialogs || (await page.locator(".uk-pop").count()) > 0;
    if (still) {
      report(page, { where, kind: "Esc", what: `«${name}» не закрылось по Esc`, shot: await shot(page, `${where}-${name}-esc`) });
      await page.keyboard.press("Escape");
      const close = page.locator('[role="dialog"]').last().getByRole("button", { name: /Закрыть|Отмена/ }).first();
      if (await close.count()) await close.click().catch(() => undefined);
      continue;
    }
    // Щелчок мимо закрывает меню (окна с затемнением закрываются кнопкой — их не проверяем).
    if (expanded === "true" && (await t.getAttribute("aria-haspopup").catch(() => null))) {
      await t.click({ timeout: 3000 }).catch(() => undefined);
      await page.waitForTimeout(200);
      // Пустой угол рабочей области (отступ 28 px) — не строка и не кнопка.
      const box = await page.locator(".uk-frame__main, main").first().boundingBox();
      await page.mouse.click((box?.x ?? 300) + 6, (box?.y ?? 60) + 6);
      await page.waitForTimeout(300);
      if ((await t.getAttribute("aria-expanded", { timeout: 1000 }).catch(() => null)) === "true") {
        report(page, { where, kind: "щелчок мимо", what: `«${name}» не закрылось щелчком мимо`, shot: await shot(page, `${where}-${name}-мимо`) });
        await page.keyboard.press("Escape");
      }
    }
  }
}

/** Сортировка: каждая кнопка заголовка меняет порядок строк. */
export async function sorting(page: Page, where: string): Promise<void> {
  const tables = page.locator("table.uk-table");
  for (let i = 0; i < (await tables.count()); i++) {
    const table = tables.nth(i);
    const rows = table.locator("tbody tr");
    if ((await rows.count()) < 2) continue;
    const sorts = table.locator("thead .uk-sort");
    for (let k = 0; k < (await sorts.count()); k++) {
      const btn = sorts.nth(k);
      const title = (await btn.innerText()).trim();
      const read = () => rows.evaluateAll((rs) => rs.map((r) => (r as HTMLElement).innerText).join("|"));
      const before = await read();
      if (!(await btn.click({ timeout: 4000 }).then(() => true).catch(() => false))) continue;
      await page.waitForTimeout(250);
      const once = await read();
      await btn.click();
      await page.waitForTimeout(250);
      const twice = await read();
      note(page, where, `сортировка «${title}»`);
      if (before === once && once === twice) report(page, { where, kind: "сортировка", what: `«${title}»: порядок строк не меняется (может быть, значения одинаковые)` });
      await btn.click();
      await page.waitForTimeout(200);
    }
  }
}

/** Полный аудит экрана. */
export async function screen(page: Page, where: string, opts: { rows?: boolean; sort?: boolean } = {}): Promise<void> {
  await check(page, where);
  await popups(page, where);
  if (opts.sort !== false) await sorting(page, where);
  if (opts.rows !== false) await rowClicks(page, where);
}

/** Ошибки скриптов и консоли — в находки (продавец увидит «ничего не происходит»). */
export function watchErrors(page: Page, where: () => string): void {
  page.on("pageerror", (e) => report(page, { where: where(), kind: "ошибка скрипта", what: String(e.message).slice(0, 200) }));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // Ответы сервера с отказом (403 продавцу и т. п.) браузер пишет в консоль — это не ошибка экрана.
    if (/status of (401|403|404|409|412|422|428)/.test(text)) return;
    report(page, { where: where(), kind: "ошибка в консоли", what: text.slice(0, 200) });
  });
}

/** Страницы списка: «следующая» меняет строки, «предыдущая» возвращает. */
export async function paging(page: Page, where: string): Promise<void> {
  const next = page.locator('.uk-pager button[aria-label="Следующие"]:not([disabled])').first();
  if (!(await next.count())) return;
  const first = () => page.locator("table.uk-table tbody tr").first().innerText().catch(() => "");
  const before = await first();
  await next.click({ timeout: 4000 }).catch(() => undefined);
  await page.waitForTimeout(500);
  note(page, where, "страницы списка");
  if ((await first()) === before) report(page, { where, kind: "страницы", what: "«Следующие» не поменяли строки", shot: await shot(page, `${where}-страницы`) });
  else await check(page, `${where} · страница 2`);
  await page.locator('.uk-pager button[aria-label="Предыдущие"]').first().click({ timeout: 4000 }).catch(() => undefined);
}

/** Главное меню слева: каждый пункт открывает свой раздел. */
export async function sidebar(page: Page, where: string): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Главное меню" });
  const links = nav.locator("a, button").filter({ hasNotText: /^$/ });
  const n = await links.count();
  for (let i = 0; i < n; i++) {
    const l = links.nth(i);
    if (!(await l.isVisible())) continue;
    const name = ((await l.getAttribute("aria-label")) || (await l.innerText())).trim().split("\n")[0];
    if (!name || name === "Касса") continue;
    const before = await page.evaluate(() => window.location.hash);
    if (!(await l.click({ timeout: 4000 }).then(() => true).catch(() => false))) {
      report(page, { where, kind: "не нажимается", what: `пункт меню «${name}»`, shot: await shot(page, `${where}-меню-${name}`) });
      continue;
    }
    await page.waitForTimeout(500);
    const after = await page.evaluate(() => window.location.hash);
    note(page, where, `меню «${name}»`);
    if (after === before && i > 0) report(page, { where, kind: "меню", what: `пункт «${name}» не открыл раздел` });
    await check(page, `${where} · раздел «${name}»`);
  }
}
