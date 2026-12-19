// Проверка стилей экранов (ТЗ §3.8, §8, §12.2; решение заказчика к b1.7): экраны описывают только содержание —
// оформление только из ui-kit. Запрещено в apps/desktop/ui/src: свои файлы стилей, цвета (#1a7f5a, rgb()), размеры
// в px в коде, `style={{…}}`, свои классы оформления (не `uk-…`), свои <button> и <table> — только детали ui-kit (Press, PanelTable…).
// Нарушения останавливают CI (решение заказчика: строгая проверка до сборки установщиков b1.7).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("../src/", import.meta.url).pathname;
const strict = process.env.STYLE_LINT !== "report";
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
  [/<button\b/, "своя кнопка — только кнопки ui-kit (Button, IconButton, ToolButton, Press)"],
  [/<table\b/, "своя таблица — только таблицы ui-kit (DataTable, PanelTable)"],
  // Набор кнопок согласован (ADR-0036 п. 1): Button (главная, вторичная, опасная, текстовая), IconButton / ToolButton
  // (значок), Segmented, Pill, ChoiceTile. Новый вид — только после согласования с заказчиком.
  [/\b(Press|PinInput|PinPad|PinDots)\b/, "деталь вне согласованного набора — см. ADR-0036"],
  [/variant="ghost"/, "вида «ghost» нет — главная, вторичная, опасная или текстовая (ADR-0036)"],
];

// Имена классов в className: строки в кавычках и шаблонах (без вставок ${…}) — каждое имя должно быть из ui-kit (uk-…).
function ownClasses(code) {
  const out = [];
  const at = code.indexOf("className=");
  if (at < 0) return out;
  // Значение атрибута: "…" или {…} с учётом вложенных скобок.
  let expr = "";
  const start = at + "className=".length;
  if (code[start] === '"') expr = code.slice(start, code.indexOf('"', start + 1) + 1);
  else if (code[start] === "{") {
    let depth = 0;
    for (let i = start; i < code.length; i++) {
      if (code[i] === "{") depth++;
      else if (code[i] === "}" && --depth === 0) {
        expr = code.slice(start, i + 1);
        break;
      }
    }
  }
  // Строки-классы; ключи и сравнения (errs[`attr:${i}`], kind === "big") — не классы.
  for (const lit of expr.matchAll(/(\[|===\s*|!==\s*)?("([^"]*)"|'([^']*)'|`([^`]*)`)/g)) {
    if (lit[1]) continue;
    const text = (lit[3] ?? lit[4] ?? lit[5] ?? "").replace(/\$\{[^}]*\}/g, " ");
    for (const name of text.split(/\s+/)) if (name && !name.startsWith("uk-") && /^[a-z]/.test(name)) out.push(name);
  }
  return out;
}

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
    for (const name of ownClasses(code)) found.push(`${rel}:${i + 1}: свой класс оформления «${name}» — только компоненты ui-kit`);
  });
}

walk(root);
const byRule = {};
for (const f of found) {
  const why = f.slice(f.lastIndexOf(": ") + 2).replace(/«[^»]*» /, "");
  byRule[why] = (byRule[why] ?? 0) + 1;
}
console.log(`Проверка стилей экранов: нарушений ${found.length}${strict ? "" : " (пока только список)"}`);
for (const [why, n] of Object.entries(byRule)) console.log(`  ${n} — ${why}`);
if (strict) {
  for (const f of found) console.log(f);
  process.exit(found.length ? 1 : 0);
}
