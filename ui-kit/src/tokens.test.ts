import { describe, expect, it } from "vitest";

// Файл токенов читается как есть (тесты идут в папке ui-kit); типов Node в ui-kit нет — импорт по имени.
const fs = (await import(/* @vite-ignore */ ["node", "fs"].join(":"))) as { readFileSync(path: string, enc: string): string };
const proc = (globalThis as unknown as { process: { cwd(): string } }).process;
const css = fs.readFileSync(`${proc.cwd()}/src/tokens.css`, "utf8");

/**
 * Контраст текста не ниже 4,5:1 в обеих темах (§8.2, WCAG AA) — по значениям из `tokens.css`, а не на глаз.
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

const light = block(":root {");
const dark = { ...light, ...block(':root[data-theme="dark"] {') };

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
  ["tooltip-ink", "tooltip-bg"],
  ["paper-ink", "paper"],
  ["paper-muted", "paper"],
];

describe("контраст токенов ≥ 4,5:1 (§8.2)", () => {
  for (const [theme, t] of [
    ["светлая", light],
    ["тёмная", dark],
  ] as const) {
    for (const [fg, bg] of PAIRS) {
      it(`${theme}: --${fg} на --${bg}`, () => {
        expect(t[fg], `нет токена --${fg}`).toMatch(/^#[0-9a-fA-F]{3,6}$/);
        expect(t[bg], `нет токена --${bg}`).toMatch(/^#[0-9a-fA-F]{3,6}$/);
        expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
  it("тёмная тема по настройке системы — те же значения, что выбранная вручную", () => {
    const sys = css.slice(css.indexOf("@media (prefers-color-scheme: dark)"));
    const body = sys.slice(sys.indexOf("{", sys.indexOf(":root:not")) + 1, sys.indexOf("}", sys.indexOf(":root:not")));
    const vals: Record<string, string> = {};
    for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) vals[m[1]] = m[2].trim();
    expect(vals).toEqual(block(':root[data-theme="dark"] {'));
  });
});

describe("шрифты экрана и печати — только из токенов (§8.2)", () => {
  for (const file of ["ui-kit.css", "screens.css", "variants.css"]) {
    const text = fs.readFileSync(`${proc.cwd()}/src/${file}`, "utf8");
    it(`${file}: размеры шрифта и семейства — токены`, () => {
      expect(text.match(/font-size:\s*[\d.]+(px|pt|mm|rem)/g) ?? []).toEqual([]);
      expect(text.match(/font-family:(?!\s*(var\(--font|inherit))[^;]+/g) ?? []).toEqual([]);
    });
    it(`${file}: цвета, тени и затемнения — токены обеих тем`, () => {
      const code = text.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(code.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g) ?? []).toEqual([]);
    });
  }
  it("лист, PDF, этикетки и метки мест — цифры одной ширины", () => {
    const v = fs.readFileSync(`${proc.cwd()}/src/variants.css`, "utf8");
    const s = fs.readFileSync(`${proc.cwd()}/src/screens.css`, "utf8");
    expect(v).toMatch(/\.uk-lbl \{[^}]*font-variant-numeric: var\(--print-digits\)/);
    expect(v).toMatch(/\.uk-scr-place-label__code \{[^}]*font-variant-numeric: var\(--print-digits\)/);
    expect(s).toMatch(/\.uk-a4 \{[^}]*font-variant-numeric: var\(--print-digits\)/);
  });
});
