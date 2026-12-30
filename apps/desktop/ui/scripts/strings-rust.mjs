// Русский текст в коде сервера и оболочки ПК запрещён (ADR-0048): тексты — в crates/i18n/locales/{ru,kk}/main.ftl.
// Комментарии, тесты, журнал и внутренние ошибки (сотрудник их не видит) не считаются. Проверяются и ключи: те же
// ключи и подстановки в двух языках, каждый ключ из кода есть в файлах, лишних нет.
// Запуск: node scripts/strings-rust.mjs — список нарушений и код 1.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "../../../..");
const ROOTS = ["crates", "apps/server/src", "apps/desktop/src-tauri/src"];
const RU = /[А-Яа-яЁё]/;

/** Русский текст, который остаётся в коде: данные, а не интерфейс. `true` — весь файл, иначе — разрешённые строки. */
const ALLOW = {
  "apps/server/src/demo_goods.rs": true, // товары демо-магазина
  "apps/server/src/seed.rs": true,
  "apps/server/src/mail.rs": true, // причины сбоя почты — в журнал сервера
  "apps/server/src/main.rs": ["Демо-магазин обуви"],
  "apps/server/src/pg_install.rs": [/^отпечаток |^нет отпечатка|^программ нет$|^нет файла |^не читается файл /], // журнал сервера
  "apps/desktop/src-tauri/src/main.rs": [/Самопроверка/], // сборка для проверки в Actions
  "crates/modules/core/src/support.rs": true, // файл журнала для поддержки — всегда по-русски
  "crates/modules/assistant/src/chat.rs": true, // указания модели: сотрудник их не видит
  "crates/modules/assistant/src/claude.rs": ["ответ не по схеме инструмента"], // причины сбоя — в журнал сервера
  "crates/modules/assistant/src/llm.rs": [/^служба /],
  "crates/modules/assistant/src/links/tables.rs": ["Проверить", "Тексеру"], // заголовок столбца в таблице от ИИ, как в import.rs
  "crates/modules/assistant/src/tools.rs": [/^неверный вход инструмента/], // ответ модели
  "crates/modules/assistant/src/yandex.rs": ["в ответе нет номера операции", "текст не готов вовремя"],
  "crates/modules/assistant/src/whisper.rs": ["не задан адрес сервера Whisper"],
  "crates/modules/core/src/desktop.rs": [/^нет (version|platforms)$/, /^\{name\}: /], // ошибка команды desktop-release на сервере
  "crates/modules/auth/src/services/login.rs": ["нет такого владельца"],
  "crates/modules/auth/src/services/roles.rs": ["Владелец", "Управляющий", "Продавец"], // названия ролей в базе
  "crates/modules/catalog/src/repo/references.rs": [/^INSERT INTO reasons /], // справочник причин в базе
  "crates/modules/catalog/src/services/products.rs": ["другое"],
  "crates/modules/catalog/src/services/suppliers.rs": ["тоо", "ип", "ао", "ооо"], // поиск двойников без формы
  "crates/modules/notify/src/services.rs": [/^Демо/, /^Пример для проверки/],
  "crates/modules/notify/src/telegram.rs": ["ответ {status}"], // журнал сервера
  "crates/modules/pos/src/services/expenses.rs": [/^SELECT id FROM reasons /], // причина изъятия из справочника
  "crates/modules/pos/src/services/mod.rs": ["другое"],
  "crates/modules/sales/src/customers/settings.rs": ["[магазин]", "[ссылка]"], // места подстановки в сообщении владельца
  "crates/modules/stock/src/services/import.rs": [/^[а-яёәғқңөұүһі.\-/ ]+$/], // заголовки и слова в файлах Excel
  "crates/modules/stock/src/services/inventory/posting.rs": ["недостача по инвентаризации"], // причина списания из справочника
  "crates/modules/stock/src/services/lookup.rs": ["ошибка в цене"],
  "crates/platform/src/error.rs": [/^ошибка |^внутренняя ошибка/], // подробности — в журнал, сотруднику — общий текст
  "crates/platform/src/text.rs": [/^йцукенг/, /^асеоркмтхвн$/], // буквы клавиш раскладки и похожие на латинские, а не текст
};
/** Ключи, которые код собирает сам: раздел, право, событие; книги и столбцы выгрузки (их проверяет тест crate backup). */
const COMPUTED = [/^section-/, /^perm-/, /^event-.*-(name|label)$/, /^export-/, /^ai-(source|card)-/, /^kb-section-/, /^ticket-(kind|status)-/, /^reg-/, /^hist-/, /^audit-line-/];
const LOG = /(tracing::\w+!|\b(e?println|debug|info|warn|error)!|AppError::(Internal|Config)\()[^;]*$/;

/** Строковые литералы Rust и код, где комментарии заменены пробелами. */
export function scan(s) {
  const literals = [];
  const code = s.split("");
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (code[k] !== "\n") code[k] = " ";
  };
  const raw = /b?r(#*)"/y;
  const char = /'(\\.[^']*|[^\\'])'/y;
  let i = 0;
  while (i < s.length) {
    raw.lastIndex = char.lastIndex = i;
    let m;
    if (s.startsWith("//", i)) {
      const end = s.indexOf("\n", i);
      const j = end < 0 ? s.length : end;
      blank(i, j);
      i = j;
    } else if (s.startsWith("/*", i)) {
      const j = s.indexOf("*/", i) + 2;
      blank(i, j);
      i = j;
    } else if (!/\w/.test(s[i - 1] ?? "") && (m = raw.exec(s))) {
      const from = i + m[0].length;
      const j = s.indexOf(`"${m[1]}`, from);
      literals.push({ at: i, text: s.slice(from, j) });
      i = j + 1 + m[1].length;
    } else if (s[i] === '"') {
      let j = i + 1;
      while (s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
      literals.push({ at: i, text: s.slice(i + 1, j) });
      i = j + 1;
    } else if ((m = char.exec(s))) {
      i += m[0].length;
    } else i++;
  }
  return { literals, code: code.join("") };
}

/** Тексты языка: ключ → имена подстановок. */
export function texts(source) {
  const out = new Map();
  let key = "";
  for (const line of source.split("\n")) {
    if (line.startsWith("#")) continue;
    const m = /^([a-z][\w-]*) = /.exec(line);
    if (m) out.set((key = m[1]), new Set());
    for (const v of line.matchAll(/\$(\w+)/g)) out.get(key)?.add(v[1]);
  }
  return out;
}

const list = (set) => [...set].sort().join(", ");
const problems = [];
const locale = (l) => texts(readFileSync(join(REPO, `crates/i18n/locales/${l}/main.ftl`), "utf8"));
const [ru, kk] = [locale("ru"), locale("kk")];
for (const k of new Set([...ru.keys(), ...kk.keys()])) {
  if (!ru.has(k) || !kk.has(k)) problems.push(`ключ ${k} есть только в ${ru.has(k) ? "ru" : "kk"}`);
  else if (list(ru.get(k)) !== list(kk.get(k))) problems.push(`ключ ${k}: разные подстановки в ru и kk`);
}

const used = new Set();
const sources = ROOTS.flatMap((root) => readdirSync(join(REPO, root), { recursive: true }).map((f) => join(REPO, root, String(f))))
  .filter((f) => f.endsWith(".rs") && !/\/(tests|target)\//.test(f) && !f.includes("/crates/i18n/"))
  .sort();
for (const f of sources) {
  const file = relative(REPO, f);
  const s = readFileSync(f, "utf8");
  const { literals, code } = scan(s);
  const cut = code.indexOf("#[cfg(test)]\nmod ");
  const end = cut < 0 ? s.length : cut;
  const at = (pos) => `${file}:${s.slice(0, pos).split("\n").length}`;
  for (const m of code.slice(0, end).matchAll(/i18n::(tr\(|t!\()\s*"([\w-]+)"/g)) {
    const [, kind, key] = m;
    used.add(key);
    if (!ru.has(key)) problems.push(`${at(m.index)}: нет ключа ${key}`);
    else if (kind === "tr(" && ru.get(key).size) problems.push(`${at(m.index)}: ${key} — с подстановками, нужен t!`);
    else if (kind === "t!(") {
      // Имена подстановок — на первом уровне скобок вызова.
      let depth = 1;
      let args = "";
      for (let i = m.index + m[0].length; depth > 0 && i < code.length; i++) {
        const lit = literals.find((l) => l.at === i);
        if (lit) i = code.indexOf('"', i + lit.text.length + 1);
        else if ("([{".includes(code[i])) depth++;
        else if (")]}".includes(code[i])) depth--;
        else if (depth === 1) args += code[i];
      }
      const names = new Set([...args.matchAll(/,\s*(\w+)\s*=/g)].map((a) => a[1]));
      if (list(names) !== list(ru.get(key))) problems.push(`${at(m.index)}: ${key} — подстановки «${list(names)}», в тексте «${list(ru.get(key))}»`);
    }
  }
  const allow = ALLOW[file];
  if (allow === true) continue;
  for (const { at: pos, text } of literals) {
    // Пояснения внутри запроса SQL — не текст программы.
    const own = text.replace(/--.*$/gm, "");
    if (pos > end || !RU.test(own)) continue;
    const statement = code.slice(Math.max(0, pos - 400), pos).split(/[;{}]\s*\n/).pop();
    if (LOG.test(statement)) continue;
    if (allow?.some((a) => (typeof a === "string" ? a === text : a.test(text)))) continue;
    problems.push(`${at(pos)}: ${text.trim().replace(/\s+/g, " ").slice(0, 120)}`);
  }
}
for (const k of ru.keys()) if (!used.has(k) && !COMPUTED.some((re) => re.test(k))) problems.push(`ключ ${k} нигде не используется`);

for (const p of problems) console.error(p);
if (problems.length) {
  console.error(`Тексты сервера: ${problems.length}. Текст — в crates/i18n/locales, в коде — i18n::tr("ключ") или i18n::t!("ключ", имя = …).`);
  process.exitCode = 1;
}
