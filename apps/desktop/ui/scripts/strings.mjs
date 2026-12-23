// Русский текст в коде интерфейса запрещён (ТЗ §12.2, ADR-0037 п. 5): строки — в файлах i18n (ru и kk).
// Разбирает исходники программы и ui-kit настоящим парсером TypeScript: комментарии не считаются.
// Запуск: node scripts/strings.mjs — список нарушений и код 1; с --json <файл> — то же с местами в файле.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

const UI = resolve(import.meta.dirname, "..");
const REPO = resolve(UI, "../../..");
const ROOTS = [join(UI, "src"), join(REPO, "ui-kit/src")];
// Файлы строк, типы сервера, тесты и витрина ui-kit (в программу не входит).
const SKIP = [/\/i18n\//, /\/api\/generated\//, /\.test\.tsx?$/, /\/test-setup\.ts$/, /\/kit-showcase\.tsx$/];
const RU = /[А-Яа-яЁё]/;

export function files() {
  return ROOTS.flatMap((root) => readdirSync(root, { recursive: true }).map((f) => join(root, String(f))))
    .filter((f) => /\.tsx?$/.test(f) && !SKIP.some((re) => re.test(f)))
    .sort();
}

/** Места с русским текстом: строки, шаблоны, текст JSX, регулярные выражения. */
export function scan(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found = [];
  const add = (node, kind, extra = {}) => {
    const start = node.getStart(sf, false);
    found.push({ line: sf.getLineAndCharacterOfPosition(start).line + 1, start, end: node.end, kind, parent: ts.SyntaxKind[node.parent.kind], text: text.slice(start, node.end), ...extra });
  };
  const visit = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (RU.test(node.text)) add(node, "string", { value: node.text });
    } else if (ts.isTemplateExpression(node)) {
      const parts = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)];
      if (parts.some((p) => RU.test(p)))
        add(node, "template", { parts, exprs: node.templateSpans.map((s) => [s.expression.getStart(sf), s.expression.end]) });
    } else if (ts.isJsxText(node)) {
      if (RU.test(node.text)) found.push({ line: sf.getLineAndCharacterOfPosition(node.pos).line + 1, start: node.pos, end: node.end, kind: "jsx", parent: "", text: text.slice(node.pos, node.end) });
    } else if (ts.isRegularExpressionLiteral(node)) {
      if (RU.test(node.text)) add(node, "regexp");
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const jsonAt = process.argv.indexOf("--json");
const all = files().flatMap((f) => scan(f, readFileSync(f, "utf8")).map((s) => ({ file: relative(REPO, f), ...s })));
if (jsonAt > 0) writeFileSync(process.argv[jsonAt + 1], JSON.stringify(all));
else for (const s of all) console.error(`${s.file}:${s.line}: ${s.text.trim().replace(/\s+/g, " ").slice(0, 120)}`);
if (all.length) {
  console.error(`Русский текст в коде: ${all.length}. Строки — в i18n/ru.ts и i18n/kk.ts, в коде — t("ключ").`);
  process.exitCode = 1;
}
