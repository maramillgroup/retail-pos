import { logRead, logWrite } from "@retail/ui-kit";
import { tr } from "../i18n";

/**
 * Журнал ошибок приложения (замечание 74 к b1.2): ошибки окна и ответы сервера с ошибкой — в файл на компьютере
 * (src-tauri/src/journal.rs). Без ПДн, PIN-кодов, токенов и паролей (ADR-0002): тела запросов не пишутся, номера,
 * e-mail и длинные токены заменяются. Последние строки держатся и в памяти — для отправки из браузера.
 */
const memory: string[] = [];
const KEEP = 500;

/** Скрыть похожее на ПДн и секреты (как на сервере): числа из 7+ цифр, e-mail, токены из 24+ знаков. Коды ошибок Windows
 * («0xC0000005») остаются: без них причину не разобрать (ADR-0074). */
export function maskLog(text: string): string {
  return text
    .replace(/\b0x[0-9A-Fa-f]{1,8}\b|\+?\d[\d ()-]{5,}\d/g, (m) => (!m.startsWith("0x") && m.replace(/\D/g, "").length >= 7 ? tr("app.journal_number") : m))
    .replace(/[^\s"',;=<>]+@[^\s"',;=<>]+\.[^\s"',;=<>]+/g, "[e-mail]")
    .replace(/[A-Za-z0-9_\-./+]{24,}/g, (m) => (m.includes("://") ? m : tr("app.journal_token")));
}

/** Адрес запроса без идентификаторов и параметров: «/stock/receipts/:id». */
export function pathOf(url: string): string {
  return url.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id");
}

/** «17.12.2026 14:05:09» — с точками и двоеточиями, чтобы маскировка чисел не съела время. */
function stamp(d: Date): string {
  const p = (x: number) => String(x).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function journal(kind: string, text: string): void {
  const line = `${stamp(new Date())} ${kind} ${maskLog(text).slice(0, 1000)}`;
  memory.push(line);
  if (memory.length > KEEP) memory.shift();
  void logWrite(line).catch(() => undefined);
}

/** Журнал для «Отправить журнал в поддержку»: файл на компьютере, в браузере — строки из памяти. */
export async function journalText(): Promise<string> {
  const file = await logRead().catch(() => null);
  return maskLog(file ?? memory.join("\n"));
}

let installed = false;

/** Ошибки окна — в журнал. Вызывается один раз при запуске. */
export function installJournal(version: string): void {
  if (installed) return;
  installed = true;
  journal("start", tr("app.journal_version", { version, platform: navigator.platform }));
  window.addEventListener("error", (e) => journal("error", `${e.message} ${e.filename ? pathOf(e.filename) : ""}:${e.lineno ?? ""}`));
  window.addEventListener("unhandledrejection", (e) => journal("error", tr("app.journal_unhandled", { reason: String((e.reason as Error | undefined)?.message ?? e.reason) })));
}
