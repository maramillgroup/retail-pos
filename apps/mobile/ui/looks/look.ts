import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { audit, contrast, type Flaw } from "./audit";
import { DEVICES, THEMES, type Device } from "./devices";

const DIR = "looks-report";
/** Многоточие в строке списка — задумано: в отчёт для просмотра, слияние не останавливает. */
const NOTE = new Set(["многоточие"]);

export interface Found extends Flaw {
  screen: string;
  device: string;
}

/** Осмотр одного экрана на всём наборе телефонов и во всех темах. Находки копятся, тест падает в конце — списком. */
export class Looker {
  readonly found: Found[] = [];
  private readonly devices: Device[];
  private readonly own: { width: number; height: number };
  private count = 0;
  /** Что осматривалось последним — для разбора падения. */
  at = "";
  /** Поля, уже осмотренные с клавиатурой: окно и подпись. */
  private readonly typed = new Set<string>();

  readonly page: Page;
  private readonly group: string;
  private readonly engine: string;

  constructor(page: Page, group: string, engine: string) {
    this.page = page;
    this.group = group;
    this.engine = engine;
    const only = (process.env.LOOKS_FIXED || process.env.LOOKS_DEVICES)?.split(",");
    // Без WebKit (своя машина) размеры iPhone смотрит Chromium.
    this.devices = DEVICES.filter((d) => (!d.only || d.only === engine || process.env.PW_CHROMIUM) && (!only || only.includes(d.id)));
    this.own = page.viewportSize() ?? { width: 393, height: 852 };
  }

  async look(screen: string, keyboard = false) {
    const { page } = this;
    this.count++;
    this.at = `${screen}: открытие`;
    await settle(page);
    for (const d of this.devices) {
      const kb = keyboard && d.height > d.width ? Math.round(d.height * (d.only === "iphone" ? 0.41 : 0.38)) : 0;
      if (keyboard && !kb) continue;
      this.at = `${screen}: ${d.id}`;
      const [t, r, b, l] = d.safe ?? [0, 0, 0, 0];
      const ios = d.only === "iphone";
      // Android уменьшает страницу на клавиатуру, iPhone — только видимую часть (`followKeyboard`).
      await this.resize(d.width, d.height - (ios ? 0 : kb));
      await page.evaluate(
        ([safe, below]) => {
          const s = document.documentElement.style;
          (["top", "right", "bottom", "left"] as const).forEach((side, i) => s.setProperty(`--test-safe-${side}`, `${safe[i]}px`));
          // Правило, а не значение у корня: его программа перепишет — клавиатуры у браузера проверки нет.
          const rule = document.getElementById("test-keyboard") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "test-keyboard" }));
          rule.textContent = `:root{--view-bottom:${below}px !important}`;
          window.dispatchEvent(new Event("resize"));
        },
        [[t, r, kb && !ios ? 0 : b, l], ios ? kb : 0] as const,
      );
      if (d.font) await enlarge(page, d.font);
      // Выбранная вкладка — в середине ленты: программа ставит её при открытии, а не при смене ширины.
      await page.evaluate(() => document.querySelectorAll(".m-chips [aria-current], .m-chips [aria-selected=true]").forEach((e) => e.scrollIntoView({ block: "nearest", inline: "center" })));
      await frame(page);
      // Телефон сам прокручивает к полю, в которое набирают.
      if (kb) {
        await page.evaluate(() => document.activeElement?.matches("input, textarea") && document.activeElement.scrollIntoView({ block: "nearest" }));
        await frame(page); // список подсказок едет за полем
      }
      const flaws = await page.evaluate(audit, { top: t, bottom: kb && ios ? kb : kb ? 0 : b, keyboard: kb > 0 });
      if (flaws.some((f) => f.rule.startsWith("поле закрыто элементом"))) console.log(`закрыто: ${screen}, ${d.id}\n${await page.evaluate(layers)}`);
      this.add(flaws, screen + (kb ? " (клавиатура)" : ""), d.id);
      if (process.env.SHOTS) await this.shot(screen + (kb ? " клавиатура" : ""), d.id);
      if (d.font) await enlarge(page, null);
    }
    await this.resize(this.own.width, this.own.height);
    await page.evaluate(() => document.getElementById("test-keyboard")?.remove());
    if (keyboard) return;
    await this.themes(screen);
    await this.keyboards(screen);
  }

  /** Клавиатура: сама не открывается, кроме «Поиска» в шапке и окна с одним PIN-кодом (ADR-0101, п. 9); открытая у каждого поля — ничего не закрывает. */
  private async keyboards(screen: string) {
    const { page } = this;
    const { self, fields } = await page.evaluate(() => {
      const kind = 'input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]):not([type=color]), textarea';
      const label = (f: HTMLInputElement | HTMLTextAreaElement) => (f.labels?.[0]?.innerText ?? f.getAttribute("aria-label") ?? f.placeholder).trim().split("\n")[0] ?? "";
      const windows = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')];
      const top = windows.at(-1);
      const now = document.activeElement;
      const typing = (now instanceof HTMLInputElement || now instanceof HTMLTextAreaElement) && now.matches(kind) && now.inputMode !== "none" && !now.readOnly;
      const self = typing && now.dataset.self !== undefined && !now.closest(".m-search") && now.dataset.scan !== "badge" ? label(now) : null;
      document.querySelectorAll("[data-look-field]").forEach((e) => e.removeAttribute("data-look-field"));
      const fields = [...(top ?? document).querySelectorAll<HTMLInputElement>(kind)]
        .filter((f) => !f.disabled && !f.readOnly && f.inputMode !== "none" && f.getClientRects().length > 0 && !f.closest(".uk-a4, .uk-theme-sample"))
        .map((f, i) => {
          f.dataset.lookField = String(i);
          return { i, label: label(f), where: (top?.getAttribute("aria-label") ?? top?.querySelector("h1, h2")?.textContent ?? "").replace(/\d+/g, "") };
        });
      return { self, fields };
    });
    if (self !== null) this.found.push({ rule: "клавиатура открывается сама", what: `поле «${self}»`, by: 0, screen, device: "все" });
    const page0 = screen.replace(/:.*/, "");
    for (const f of fields) {
      const key = `${f.where || page0} ${f.label}`;
      if (this.typed.has(key)) continue;
      this.typed.add(key);
      const field = page.locator(`[data-look-field="${f.i}"]`);
      if (!(await field.count())) continue;
      await field.focus();
      await page.waitForTimeout(100);
      await this.look(`${screen}, поле «${f.label}»`, true);
    }
    if (fields.length) await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  }

  /** Старый WebKit падает от смены размера: с одним телефоном в наборе размер задан сразу (`LOOKS_FIXED`). */
  private async resize(width: number, height: number) {
    const now = this.page.viewportSize();
    if (now?.width !== width || now.height !== height) await this.page.setViewportSize({ width, height });
  }

  private async themes(screen: string) {
    const { page } = this;
    const was = await page.evaluate(() => document.documentElement.dataset.theme ?? "");
    for (const theme of THEMES) {
      this.at = `${screen}: тема ${theme}`;
      await page.evaluate((v) => (document.documentElement.dataset.theme = v), theme);
      this.add(await page.evaluate(contrast), screen, `тема ${theme}`);
      if (process.env.SHOTS === "themes") await this.shot(screen, theme);
    }
    await page.evaluate((v) => (v ? (document.documentElement.dataset.theme = v) : delete document.documentElement.dataset.theme), was);
  }

  private add(flaws: Flaw[], screen: string, device: string) {
    for (const f of flaws) this.found.push({ ...f, screen, device });
  }

  private async shot(screen: string, device: string) {
    const dir = `${DIR}/shots/${this.engine}/${device}`;
    mkdirSync(dir, { recursive: true });
    await this.page.screenshot({ path: `${dir}/${this.group}-${String(this.count).padStart(3, "0")}-${screen.replace(/[^\p{L}\d]+/gu, "_").slice(0, 60)}.jpg`, type: "jpeg", quality: 70, scale: process.env.SHOTS === "1" ? "css" : "device" });
  }

  save() {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(`${DIR}/${this.engine}-${this.group}.json`, JSON.stringify(this.found, null, 1));
  }

  /** Итог группы: файл с находками и падение, если они есть. */
  finish() {
    this.save();
    const bad = this.found.filter((f) => !NOTE.has(f.rule));
    const lines = new Map<string, Set<string>>();
    for (const f of bad) {
      const key = `${f.screen}: ${f.rule} — ${f.what} (${f.by})`;
      lines.set(key, (lines.get(key) ?? new Set()).add(f.device));
    }
    test.info().annotations.push({ type: "экранов", description: String(this.count) });
    expect([...lines].map(([k, v]) => `${k} [${[...v].join(", ")}]`), "недочёты вида").toEqual([]);
  }
}

const frame = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** Данные пришли, анимации закончились. */
async function settle(page: Page) {
  await expect(page.locator(".m-loading")).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    const soon = new Promise((r) => window.setTimeout(r, 600));
    await Promise.race([soon, Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined)))]);
  });
}

/** Крупный шрифт системы: WebView на Android увеличивает готовые размеры надписей. */
const enlarge = (page: Page, k: number | null) =>
  page.evaluate((k) => {
    const all = [...document.querySelectorAll<HTMLElement>("body *")];
    if (k === null) {
      for (const e of all) {
        if (e.dataset.was === undefined) continue;
        e.style.fontSize = e.dataset.was;
        delete e.dataset.was;
      }
      return;
    }
    const sizes = all.map((e) => parseFloat(getComputedStyle(e).fontSize));
    all.forEach((e, i) => {
      if (!(e instanceof HTMLElement)) return;
      e.dataset.was = e.style.fontSize;
      e.style.fontSize = `${(sizes[i] ?? 16) * k}px`;
    });
  }, k);

/** Помечает поля, курсор в которые ставит программа, а не палец: на телефоне это открывает клавиатуру. */
export async function watchFocus(page: Page) {
  await page.addInitScript(() => {
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "focus")?.value as (this: HTMLElement, o?: FocusOptions) => void;
    HTMLElement.prototype.focus = function (this: HTMLElement, o?: FocusOptions) {
      this.dataset.self = "";
      own.call(this, o);
    };
    document.addEventListener("focusout", (e) => e.target instanceof HTMLElement && delete e.target.dataset.self, true);
    document.addEventListener("pointerdown", (e) => e.target instanceof HTMLElement && delete e.target.dataset.self, true);
  });
}

/** Вырез и нижняя полоса: браузер без экрана их не знает, поэтому `env(…)` в стилях заменяется значением проверки. */
export async function fakeSafeArea(page: Page) {
  await page.route(/\.css(\?|$)/, async (route) => {
    // Без вопроса «не изменилось ли»: ответ 304 — без тела, старые браузеры таким не ответят.
    const headers = Object.fromEntries(Object.entries(route.request().headers()).filter(([k]) => !/^if-(none-match|modified-since)$/i.test(k)));
    const res = await route.fetch({ headers });
    const body = (await res.text()).replace(/env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^)]*)?\)/g, "var(--test-safe-$1,0px)");
    // Строка нового события поверх экрана появляется когда угодно — осматривается отдельно.
    await route.fulfill({ response: res, body: `${body}.m-toast:not([data-look]){visibility:hidden}` });
  });
}

/** Поле закрыто чужим элементом: слои в этой точке и рамки предков обоих — причину видно по журналу. */
function layers() {
  const f = document.activeElement;
  if (!f) return "";
  const box = (e: Element) => {
    const b = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return `${e.tagName.toLowerCase()}.${[...e.classList].join(".")} [${[b.left, b.top, b.right, b.bottom].map(Math.round).join(" ")}] прокрутка ${Math.round(e.scrollTop)}/${e.scrollHeight - e.clientHeight} ${s.position} ${s.overflowY} z${s.zIndex} ${s.transform === "none" ? "" : "transform"} ${s.pointerEvents} ${s.visibility}`;
  };
  const up = (e: Element | null): string[] => (e ? [box(e), ...up(e.parentElement)] : []);
  const b = f.getBoundingClientRect();
  const at = [b.left + b.width / 2, b.top + b.height / 2] as const;
  const stack = document.elementsFromPoint(...at);
  return [`окно ${innerWidth}x${innerHeight}, страница ${scrollX} ${scrollY}, точка ${at.map(Math.round).join(" ")}`, "сверху вниз:", ...stack.slice(0, 8).map(box), "поле и предки:", ...up(f), "закрывает и предки:", ...up(stack[0] ?? null)].join("\n");
}
