// Русский текст в коде интерфейса запрещён (ТЗ §12.2, ADR-0037 п. 5): строки — в файлах i18n (ru и kk).
// Разбирает исходники программы и ui-kit настоящим парсером TypeScript: комментарии не считаются.
// Запуск: node scripts/strings.mjs — список нарушений и код 1.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import ts from "typescript";

const UI = resolve(import.meta.dirname, "..");
const REPO = resolve(UI, "../../..");
const ROOTS = [join(UI, "src"), join(REPO, "ui-kit/src"), join(REPO, "apps/mobile/ui/src")];
// Файлы строк, типы сервера, тесты и витрина ui-kit (в программу не входит).
const SKIP = [/\/i18n\//, /\/api\/generated\//, /\.test\.tsx?$/, /\/test-setup\.ts$/, /\/kit-showcase\.tsx$/];
const RU = /[А-Яа-яЁё]/;

export function files() {
  return ROOTS.flatMap((root) => readdirSync(root, { recursive: true }).map((f) => join(root, String(f))))
    .filter((f) => /\.tsx?$/.test(f) && !SKIP.some((re) => re.test(f)))
    .sort();
}

/** Места с русским текстом: строки, шаблоны, текст JSX, регулярные выражения, имена свойств. */
export function scan(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    const own = ts.isTemplateExpression(node)
      ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join()
      : ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node) || ts.isRegularExpressionLiteral(node) || ts.isIdentifier(node)
        ? node.text
        : "";
    if (RU.test(own)) found.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text: node.getText(sf) });
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const all = files().flatMap((f) => scan(f, readFileSync(f, "utf8")).map((s) => ({ file: relative(REPO, f), ...s })));
for (const s of all) console.error(`${s.file}:${s.line}: ${s.text.trim().replace(/\s+/g, " ").slice(0, 120)}`);
if (all.length) {
  console.error(`Русский текст в коде: ${all.length}. Строки — в i18n/ru.ts и i18n/kk.ts, в коде — tr("ключ").`);
  process.exitCode = 1;
}
