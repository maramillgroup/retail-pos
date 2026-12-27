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

  readonly page: Page;
  private readonly group: string;
  private readonly engine: string;

  constructor(page: Page, group: string, engine: string) {
    this.page = page;
    this.group = group;
    this.engine = engine;
    const only = process.env.LOOKS_DEVICES?.split(",");
    // Без WebKit (своя машина) размеры iPhone смотрит Chromium.
    this.devices = DEVICES.filter((d) => (!d.only || d.only === engine || process.env.PW_CHROMIUM) && (!only || only.includes(d.id)));
    this.own = page.viewportSize() ?? { width: 393, height: 852 };
  }

  async look(screen: string, keyboard = false) {
    const { page } = this;
    this.count++;
    await settle(page);
    for (const d of this.devices) {
      const kb = keyboard && d.height > d.width ? Math.round(d.height * (d.only === "iphone" ? 0.41 : 0.38)) : 0;
      if (keyboard && !kb) continue;
      const [t, r, b, l] = d.safe ?? [0, 0, 0, 0];
      const ios = d.only === "iphone";
      // Android уменьшает страницу на клавиатуру, iPhone — только видимую часть (`followKeyboard`).
      await page.setViewportSize({ width: d.width, height: d.height - (ios ? 0 : kb) });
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
      if (kb) await page.evaluate(() => document.activeElement?.matches("input, textarea") && document.activeElement.scrollIntoView({ block: "nearest" }));
      const flaws = await page.evaluate(audit, { top: t, bottom: kb && ios ? kb : kb ? 0 : b, keyboard: kb > 0 });
      this.add(flaws, screen + (kb ? " (клавиатура)" : ""), d.id);
      if (process.env.SHOTS) await this.shot(screen + (kb ? " клавиатура" : ""), d.id);
      if (d.font) await enlarge(page, null);
    }
    await page.setViewportSize(this.own);
    await page.evaluate(() => document.getElementById("test-keyboard")?.remove());
    if (!keyboard) await this.themes(screen);
  }

  private async themes(screen: string) {
    const { page } = this;
    const was = await page.evaluate(() => document.documentElement.dataset.theme ?? "");
    for (const theme of THEMES) {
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

/** Вырез и нижняя полоса: браузер без экрана их не знает, поэтому `env(…)` в стилях заменяется значением проверки. */
export async function fakeSafeArea(page: Page) {
  await page.route(/\.css(\?|$)/, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^)]*)?\)/g, "var(--test-safe-$1,0px)");
    // Строка нового события поверх экрана появляется когда угодно — осматривается отдельно.
    await route.fulfill({ response: res, body: `${body}.m-toast:not([data-look]){visibility:hidden}` });
  });
}
