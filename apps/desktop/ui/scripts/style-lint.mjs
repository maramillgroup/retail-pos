// Проверка стилей экранов (ТЗ §3.8, §8, §12.2; решение заказчика к b1.7): экраны описывают только содержание —
// оформление только из ui-kit. Запрещено в apps/desktop/ui/src: свои файлы стилей, цвета (#1a7f5a, rgb()), размеры
// в px в коде, `style={{…}}`, свои классы оформления (не `uk-…`), свои <button>/<table> с классами вне ui-kit.
// STYLE_LINT=strict — нарушения останавливают CI; без него — только список (на время перехода экранов на шаблоны).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("../src/", import.meta.url).pathname;
const strict = process.env.STYLE_LINT === "strict";
const found = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "generated") continue;
      walk(p);
    } else check(p);
  }
}

const RULES = [
  [/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])/, "цвет в коде — только токены ui-kit"],
  [/\brgba?\(/, "цвет в коде — только токены ui-kit"],
  [/["'`][^"'`\n]*\b\d+(\.\d+)?px\b/, "размер в px в коде — только токены и компоненты ui-kit"],
  [/style=\{\{/, "style={{…}} — оформление только из ui-kit"],
  [/className=["'`{][^"'`}\n]*\b(?!uk-)[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*\b/, "свой класс оформления — только компоненты ui-kit"],
];

function check(p) {
  const rel = relative(root, p);
  if (p.endsWith(".css")) {
    found.push(`${rel}: свой файл стилей — стили только в ui-kit`);
    return;
  }
  if (!/\.(tsx?|jsx?)$/.test(p) || /\.test\./.test(p)) return;
  const lines = readFileSync(p, "utf8").split("\n");
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, "").replace(/\{\/\*.*?\*\/\}/g, "");
    if (/^\s*(\*|\/\*)/.test(code)) return;
    for (const [re, why] of RULES) if (re.test(code)) found.push(`${rel}:${i + 1}: ${why}`);
  });
}

walk(root);
const byRule = {};
for (const f of found) {
  const why = f.slice(f.lastIndexOf(": ") + 2);
  byRule[why] = (byRule[why] ?? 0) + 1;
}
console.log(`Проверка стилей экранов: нарушений ${found.length}${strict ? "" : " (пока только список)"}`);
for (const [why, n] of Object.entries(byRule)) console.log(`  ${n} — ${why}`);
if (strict) {
  for (const f of found) console.log(f);
  process.exit(found.length ? 1 : 0);
}
