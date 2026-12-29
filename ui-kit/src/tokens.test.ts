import { describe, expect, it } from "vitest";

// Файл токенов читается как есть (тесты идут в папке ui-kit); типов Node в ui-kit нет — импорт по имени.
const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync(path: string, enc: string): string };
const proc = (globalThis as unknown as { process: { cwd(): string } }).process;
const css = fs.readFileSync(`${proc.cwd()}/src/tokens.css`, "utf8");

/**
 * Контраст текста не ниже 4,5:1 во всех семи темах (§8.2, WCAG AA; ADR-0045) — по значениям из `themes.css`, а не на глаз.
 * Пары «текст / фон» — те, что компоненты ui-kit действительно ставят рядом.
 */

function block(selector: string): Record<string, string> {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`нет блока ${selector}`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const base = block(":root {");
const themesCss = fs.readFileSync(`${proc.cwd()}/src/themes.css`, "utf8");

/** Тема — токены :root (общие) плюс её блок из themes.css (ADR-0045). */
function theme(id: string): Record<string, string> {
  const at = themesCss.indexOf(`[data-theme="${id}"]`);
  if (at < 0) throw new Error(`нет темы ${id}`);
  const body = themesCss.slice(themesCss.indexOf("{", at) + 1, themesCss.indexOf("}", at));
  const out: Record<string, string> = { ...base };
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

/** Таблица тем ТЗ §8.2 (ревизия 247): фон, поверхность, текст, второстепенный, основной, текст на основном, касса (цвет темы, ADR-0078), граница, выделение. */
const TABLE: [string, string, string][] = [
  ["classic", "Классика", "#F4F2ED #FFFFFF #1F2421 #676C68 #2F6B5E #FFFFFF #2F6B5E #E3E0D8 #E4EEEA"],
  ["graphite", "Графит", "#2B2F33 #363B40 #ECEAE4 #AFB5B9 #6DB39E #10211C #3B4A45 #474D53 #3B4A45"],
  ["sea", "Морская", "#F1F5F8 #FFFFFF #1C2733 #5D6B79 #2D6A9F #FFFFFF #2D6A9F #DCE4EB #E3EDF6"],
  ["caramel", "Карамель", "#F8F3EA #FFFDF8 #2A2118 #746656 #8C5A2E #FFFFFF #8C5A2E #E8DFD0 #F1E6D6"],
  ["dusk", "Сумерки", "#252C38 #303947 #E7EBF0 #A9B3BF #7FB2E5 #0F1B28 #34465C #404A5A #34465C"],
  ["lilac", "Сирень", "#F5F3F9 #FFFFFF #231F2B #6C6577 #6A4C9C #FFFFFF #6A4C9C #E2DDEC #ECE6F5"],
  ["forest", "Лес", "#EEF4EF #FFFFFF #17251C #5B6B60 #1F6B3A #FFFFFF #1F6B3A #D6E3D9 #DCEBE0"],
  // Решение владельца 23.12.2026: девять тем — светлая «Роза» и тёмная «Полночь».
  ["rose", "Роза", "#F8F3F4 #FFFFFF #2B1F23 #74636A #A23B5E #FFFFFF #A23B5E #ECDFE3 #F5E4EA"],
  ["midnight", "Полночь", "#1E1B29 #2A2638 #ECE8F4 #B0A8C4 #B9A2F2 #1A1030 #3C3257 #433E55 #3C3257"],
];
const KEYS = ["ground", "surface", "ink", "muted", "accent", "on-accent", "rmk", "line", "row-selected"];
const THEMES = TABLE.map(([id, name]) => [name, theme(id)] as const);
const light = theme("classic");

describe("девять тем — значения таблицы ТЗ (ADR-0045)", () => {
  for (const [id, name, vals] of TABLE) {
    it(`${name}: девять цветов темы`, () => {
      const t = theme(id);
      expect(KEYS.map((k) => t[k].toLowerCase())).toEqual(vals.toLowerCase().split(" "));
    });
  }
  it("«Классика» — тема по умолчанию (без атрибута)", () => {
    expect(themesCss).toMatch(/:root,\s*:root\[data-theme="classic"\],/);
  });
});

function rgb(v: string): [number, number, number] {
  const hex = v.replace("#", "").toLowerCase();
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(v: string): number {
  const [r, g, b] = rgb(v).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

const PAIRS: [string, string][] = [
  ["ink", "surface"],
  ["ink", "ground"],
  ["ink", "surface-2"],
  ["ink", "row-hover"],
  ["ink", "row-selected"],
  ["ink-2", "surface"],
  ["muted", "surface"],
  ["muted", "ground"],
  ["muted", "surface-2"],
  ["accent-ink", "surface"],
  ["accent-ink", "ground"],
  // Текстовая кнопка под мышью (замечание 162).
  ["accent-ink", "hover"],
  ["on-accent", "accent"],
  ["accent-soft-ink", "accent-soft"],
  ["danger", "surface"],
  ["danger", "danger-soft"],
  ["on-danger", "danger-strong"],
  ["warn", "surface"],
  ["warn", "warn-soft"],
  ["info", "surface"],
  ["info", "info-soft"],
  ["on-rmk", "rmk"],
  ["on-rmk-return", "rmk-return"],
  ["ink", "field"],
  ["muted", "field"],
  ["ink", "fill"],
  ["ink-2", "fill"],
  // «Ctrl K» и варианты переключателя (замечание 1004).
  ["ink-2", "seg"],
  ["accent-soft-ink", "accent-soft"],
  ["tooltip-ink", "tooltip-bg"],
  // Кнопка в сообщении под мышью (замечание 1357).
  ["accent-soft-ink", "surface"],
  ["paper-ink", "paper"],
  ["paper-muted", "paper"],
  // Второстепенный текст на выделенной строке, смысловые цвета (ТЗ ревизии 247).
  ["muted", "row-selected"],
  ["ok", "ok-soft"],
  ["ok", "surface"],
  ["draft", "draft-soft"],
  ["draft", "surface"],
  ["danger", "danger-soft"],
  ["warn", "warn-soft"],
];

/** Не текст, а элементы управления — флажок, рамка выбранной плитки, главная кнопка на фоне окна: ≥ 3:1 (WCAG 1.4.11). */
const UI_PAIRS: [string, string][] = [
  ["accent-ink", "surface"],
  ["accent-ink", "ground"],
  ["accent", "ground"],
  // Рамки полей ввода и элементов выбора, точка «Нет связи» (ТЗ ревизии 247).
  ["line-strong", "surface"],
  ["line-strong", "ground"],
  ["offline", "surface"],
  ["offline", "ground"],
  // Выбранный вариант переключателя: рамка на фоне переключателя (замечание 372).
  ["accent-ink", "seg"],
  ["accent-ink", "accent-soft"],
];

describe("контраст элементов управления ≥ 3:1 (замечание 162)", () => {
  for (const [name, t] of THEMES) {
    for (const [fg, bg] of UI_PAIRS) {
      it(`${name}: --${fg} на --${bg}`, () => {
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(3);
      });
    }
  }
});

describe("контраст токенов ≥ 4,5:1 (§8.2)", () => {
  for (const [name, t] of THEMES) {
    for (const [fg, bg] of PAIRS) {
      it(`${name}: --${fg} на --${bg}`, () => {
        expect(t[fg], `нет токена --${fg}`).toMatch(/^#[0-9a-fA-F]{3,6}$/);
        expect(t[bg], `нет токена --${bg}`).toMatch(/^#[0-9a-fA-F]{3,6}$/);
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("шрифты экрана и печати — только из токенов (§8.2)", () => {
  for (const file of ["ui-kit.css", "screens.css", "variants.css", "look.css"]) {
    const text = fs.readFileSync(`${proc.cwd()}/src/${file}`, "utf8");
    it(`${file}: размеры шрифта и семейства — токены`, () => {
      expect(text.match(/font-size:\s*[\d.]+(px|pt|mm|rem)/g) ?? []).toEqual([]);
      expect(text.match(/font-family:(?!\s*(var\(--font|inherit))[^;]+/g) ?? []).toEqual([]);
    });
    it(`${file}: красный текст — --danger, а --danger-strong — только фон (замечание 393)`, () => {
      expect(text.match(/(?<![a-z-])color:\s*var\(--danger-strong\)/g) ?? []).toEqual([]);
    });
    it(`${file}: цвета, тени и затемнения — токены тем`, () => {
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(code.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
    });
  }
  it("отступы — по шкале 4 px, скругления — токены 14, 22 и 28 (§8.2, ADR-0078)", () => {
    // Скругления — только токены: поля и строки, карточки, окна, таблетки (ADR-0078).
    expect(Object.keys(light).filter((k) => k.startsWith("radius")).sort()).toEqual(["radius", "radius-lg", "radius-pill", "radius-xl"]);
    expect(light["radius"]).toBe("14px");
    expect(light["radius-lg"]).toBe("22px");
    expect(light["radius-xl"]).toBe("28px");
    for (let i = 1; i <= 12; i++) expect(light[`space-${i}`]).toBe(`${i * 4}px`);
    const bad: string[] = [];
    for (const file of ["ui-kit.css", "screens.css", "variants.css", "look.css"]) {
      const code = fs.readFileSync(`${proc.cwd()}/src/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of code.matchAll(/(?<![\w-])(padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|gap|row-gap|column-gap|border-radius)\s*:\s*([^;}]+)/g)) {
        const [, prop, value] = m;
        // Этикетки и метки мест — в мм по размеру бумаги (ADR-0025); 1 px — толщина линии (стык рамок).
        for (const px of value.matchAll(/(-?[\d.]+)px/g)) {
          const n = Math.abs(Number(px[1]));
          const ok = prop === "border-radius" ? n === 999 : n === 0 || n === 1 || n % 4 === 0;
          if (!ok) bad.push(`${file}: ${prop}: ${value.trim()}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
  it("каждый var(--…) в стилях ui-kit есть в токенах (кроме размеров бумаги, их задаёт PaperBox)", () => {
    const known = new Set([...Object.keys(light), ...Object.keys(base)]);
    const missing: string[] = [];
    for (const file of ["ui-kit.css", "screens.css", "variants.css", "look.css"]) {
      const code = fs.readFileSync(`${proc.cwd()}/src/${file}`, "utf8");
      for (const m of code.matchAll(/--([a-z0-9-]+)\s*:/g)) known.add(m[1]);
      for (const m of code.matchAll(/var\(--([a-z0-9-]+)/g)) if (!known.has(m[1]) && !m[1].startsWith("lbl-")) missing.push(`${file}: --${m[1]}`);
    }
    expect(missing).toEqual([]);
  });
  it("лист, PDF, этикетки и метки мест — цифры одной ширины", () => {
    const v = fs.readFileSync(`${proc.cwd()}/src/variants.css`, "utf8");
    const s = fs.readFileSync(`${proc.cwd()}/src/screens.css`, "utf8");
    expect(v).toMatch(/\.uk-lbl \{[^}]*font-variant-numeric: var\(--print-digits\)/);
    expect(v).toMatch(/\.uk-place-lbl__code \{[^}]*font-variant-numeric: var\(--print-digits\)/);
    expect(s).toMatch(/\.uk-a4 \{[^}]*font-variant-numeric: var\(--print-digits\)/);
  });
});

/** Насыщенность 1–3 в тепловой карте и плитках размеров — слой основного цвета поверх карточки (variants.css, ADR-0071). */
describe("контраст текста на насыщенных клетках ≥ 4,5:1", () => {
  const variants = fs.readFileSync(`${proc.cwd()}/src/variants.css`, "utf8");
  const opacity = (level: number) => Number(new RegExp(`uk-heat__cell\\[data-level="${level}"\\]::before,[^{]*\\{ opacity: ([\\d.]+)`).exec(variants)?.[1]);
  const mix = (top: string, under: string, a: number) =>
    `#${rgb(top)
      .map((c, i) => Math.round(c * a + rgb(under)[i] * (1 - a)).toString(16).padStart(2, "0"))
      .join("")}`;
  for (const [name, t] of THEMES) {
    for (const level of [1, 2, 3]) {
      it(`${name}: насыщенность ${level}`, () => {
        expect(contrast(t.ink, mix(t.accent, t.surface, opacity(level)))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("бумага не зависит от темы (замечание 534 к b1.17)", () => {
  const src = ["screens.css", "variants.css"].map((f) => fs.readFileSync(`${proc.cwd()}/src/${f}`, "utf8")).join("\n");

  it("на бумаге цвета темы заменены цветами бумаги", () => {
    const at = src.indexOf(".uk-a4, .uk-xl, .uk-rcpt, .uk-lbl, .uk-place-lbl");
    expect(at).toBeGreaterThan(0);
    const body = src.slice(at, src.indexOf("}", at));
    for (const t of ["ink", "ink-2", "muted", "faint", "line", "accent", "accent-ink"]) expect(body, t).toMatch(new RegExp(`--${t}: var\\(--paper`));
  });

  it("термопринтер: чек, этикетка, метка места и бейдж — только чистый чёрный", () => {
    const at = src.indexOf(".uk-rcpt, .uk-lbl, .uk-place-lbl, .uk-badge-lbl {");
    expect(at).toBeGreaterThan(0);
    const body = src.slice(at, src.indexOf("}", at));
    for (const t of ["paper-ink", "paper-muted", "paper-line"]) expect(body, t).toContain(`--${t}: var(--paper-ink-print)`);
    const tokens = fs.readFileSync(`${proc.cwd()}/src/tokens.css`, "utf8");
    expect(tokens.match(/--paper-ink-print:[^;]*/g)).toEqual(["--paper-ink-print: #000000"]);
    // Полупрозрачное на бумаге — тот же серый.
    for (const [rule] of src.matchAll(/^\.uk-(?:rcpt|lbl|place-lbl|badge-lbl)(?![a-z])[^{]*\{[^}]*\}/gm)) expect(rule).not.toMatch(/opacity|#[0-9a-f]{3}|rgb/i);
  });

  it("штрихкод и строки этикетки — цветом бумаги", () => {
    const rules = [...src.matchAll(/^\.(uk-code128|uk-lbl__[a-z]+)[^{]*\{([^}]*)\}/gm)];
    expect(rules.length).toBeGreaterThan(5);
    for (const [, name, body] of rules) expect(body, name).not.toMatch(/(^|[\s;])color: var\(--(?!paper)/);
  });
});
