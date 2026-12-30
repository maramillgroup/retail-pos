import { tr, type Lang } from "./i18n";
import { areaPdf } from "./pdf";

/**
 * Печать и сохранение файлов: в окне программы (Tauri) — средствами системы, в браузере — как раньше.
 * В WKWebView (macOS) `window.print()` из страницы окно печати не открывает, а ссылка `blob:` с `download`
 * файл не сохраняет — поэтому программа зовёт свои команды `print_page` и `save_file` (src-tauri/src/main.rs).
 */
type Internals = { invoke: (cmd: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }) => Promise<unknown> };

function app(): Internals | null {
  return (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__ ?? null;
}

/** Бумага печати, мм: размер листа и поля (сверху, справа, снизу, слева). */
export interface PrintPaper {
  widthMm: number;
  heightMm: number;
  marginsMm: [number, number, number, number];
}

const SHEET_MARGINS: Record<"normal" | "narrow" | "binding", [number, number, number, number]> = {
  normal: [20, 20, 20, 20],
  narrow: [10, 10, 10, 10],
  binding: [20, 10, 20, 30],
};

/** Лист «Поделиться»: A4 или A5, книжный или альбомный, поля «Обычные», «Узкие», «Под переплёт». */
export function sheetPaper(format: "A4" | "A5", orientation: "portrait" | "landscape", margins: "normal" | "narrow" | "binding"): PrintPaper {
  const [w, h] = format === "A4" ? [210, 297] : [148, 210];
  return orientation === "landscape" ? { widthMm: h, heightMm: w, marginsMm: SHEET_MARGINS[margins] } : { widthMm: w, heightMm: h, marginsMm: SHEET_MARGINS[margins] };
}

/** Этикетка или метка на принтере этикеток: страница по её размеру, без полей. */
export function labelPaper(widthMm: number, heightMm: number): PrintPaper {
  return { widthMm, heightMm, marginsMm: [0, 0, 0, 0] };
}

/** Принтер системы (Mac, Windows). */
export interface SystemPrinter {
  name: string;
  isDefault: boolean;
}

/** Итог печати: задание принято системой, печать отменили, система не сообщила (окно печати Windows). */
export type PrintResult = "printed" | "cancelled" | "unknown";

/** Настоящие принтеры системы, принтер по умолчанию — первым (ADR-0031 п. 1). В браузере — `null`: списка нет. */
export async function listPrinters(): Promise<SystemPrinter[] | null> {
  const t = app();
  if (!t) return null;
  try {
    return (await t.invoke("printers")) as SystemPrinter[];
  } catch {
    return [];
  }
}

/**
 * Печать того, что сейчас в блоке печати. `printer` — сразу на этот принтер, без окна; не указан — окно печати
 * системы («Другой принтер…»). Ответ — когда система приняла задание или печать отменили; ошибка — исключением с
 * понятным текстом. `done` — убрать блок печати после ответа. `paper` — размер листа и поля: в окне программы печать
 * системы берёт их только отсюда (`@page` из CSS в macOS она не видит и печатает на бумаге по умолчанию, например
 * Letter); в браузере действует `@page`, поэтому он остаётся на странице тем же. В браузере окно печати о результате
 * не сообщает — «printed».
 */
/** Сбой печати — программа сообщает серверу «Принтер не отвечает» (ADR-0046, реестр событий). */
let printFailed: ((printer: string | null, message: string) => void) | null = null;
export function onPrintFailure(cb: ((printer: string | null, message: string) => void) | null): void {
  printFailed = cb;
}

export async function printPage(done?: () => void, paper?: PrintPaper, printer?: string | null, name?: string): Promise<PrintResult> {
  const t = app();
  if (!t) {
    if (askShare && paper) {
      try {
        return (await shareArea(name, paper)) ? "printed" : "cancelled";
      } finally {
        done?.();
      }
    }
    window.print();
    done?.();
    return "printed";
  }
  try {
    return (await t.invoke("print_page", { paper: paper ?? null, printer: printer ?? null })) as PrintResult;
  } catch (e) {
    const message = typeof e === "string" ? e : tr("kit.print_failed");
    printFailed?.(printer ?? null, message);
    throw new Error(message);
  } finally {
    done?.();
  }
}

/** Сколько ждать, что телефон открыл печать: не открыл — он об этом не сообщает. */
const PRINT_OPENS_MS = 1500;

/**
 * Печать того, что нельзя сохранить файлом, — бейджей (ADR-0050): на телефоне только окно печати, без «Поделиться».
 * Программа со значка iPhone на прежних iOS его не открывает и молчит — тогда ошибка, а не «напечатано».
 */
export async function printNoFile(paper: PrintPaper, printer?: string | null): Promise<PrintResult> {
  if (app() || !askShare) return printPage(undefined, paper, printer);
  let opened = false;
  const before = () => (opened = true);
  window.addEventListener("beforeprint", before, { once: true });
  try {
    const closed = new Promise((ok) => window.addEventListener("afterprint", ok, { once: true }));
    window.print();
    if (!opened) await new Promise((ok) => window.setTimeout(ok, PRINT_OPENS_MS));
    if (!opened) throw new Error(tr("kit.print_not_opened"));
    await closed;
    return "printed";
  } finally {
    window.removeEventListener("beforeprint", before);
  }
}

/**
 * «Сохранить PDF» (ADR-0031 п. 2): в программе — окно «Сохранить как» и PDF-файл с листом печати; `false` —
 * сохранение отменили. В браузере — окно печати (в нём «Сохранить как PDF»).
 */
export async function savePdf(name: string, paper?: PrintPaper): Promise<boolean> {
  const t = app();
  if (!t) {
    if (askShare && paper) return shareArea(name, paper);
    window.print();
    return true;
  }
  try {
    return (await t.invoke("save_pdf", { name, paper: paper ?? null })) as boolean;
  } catch (e) {
    throw new Error(typeof e === "string" ? e : tr("kit.pdf_failed"));
  }
}

/** Где нажали «Поделиться» (CSS px окна): меню служб Mac открывается у этой кнопки, а не в углу окна (замечание 373). */
let shareAnchor: [number, number, number, number] | null = null;
export function rememberShareAnchor(el: Element | null) {
  const r = el?.getBoundingClientRect();
  shareAnchor = r ? [r.left, r.top, r.width, r.height] : null;
}

/**
 * «Поделиться» листом PDF (ADR-0044 п. 3): файл без окна и системное меню «Поделиться» (Mac — меню служб, Windows —
 * окно «Поделиться»). В браузере — окно печати (в нём «Сохранить как PDF»).
 */
export async function sharePdf(name: string, paper?: PrintPaper): Promise<boolean> {
  const t = app();
  if (!t) {
    if (askShare && paper) return shareArea(name, paper);
    window.print();
    return true;
  }
  try {
    return (await t.invoke("share_pdf", { name, paper: paper ?? null, at: shareAnchor })) as boolean;
  } catch (e) {
    throw new Error(typeof e === "string" ? e : tr("kit.share_failed"));
  }
}

/** Меню телефона ещё раз — из нажатия на кнопку: `true` — отправили, `false` — закрыли. */
export type AskShare = (name: string, open: () => Promise<boolean>) => Promise<boolean>;
let askShare: AskShare | null = null;
let sharing: ((busy: boolean) => void) | null = null;
/**
 * Программа телефона (ADR-0134): печатные формы уходят PDF-файлом в меню «Поделиться» самого телефона — там печать,
 * сохранение и отправка. `ask` — окно «Файл готов»: телефон открывает меню только сразу после нажатия, и если файл
 * готовился дольше, нужно нажать ещё раз. `busy` — файл готовится: у документа на десятки страниц это секунды.
 */
export function shareOnPhone(ask: AskShare | null, busy?: (busy: boolean) => void): void {
  askShare = ask;
  sharing = busy ?? null;
}

/** Блок печати, который сейчас на странице, — PDF-файлом в меню телефона. Имя не дали — по заголовку чека. */
async function shareArea(name: string | undefined, paper: PrintPaper): Promise<boolean> {
  const area = [...document.querySelectorAll("body > .uk-print-area")].pop();
  if (!area) throw new Error(tr("kit.share_failed"));
  const file = (name ?? area.querySelector(".uk-rcpt__title")?.textContent ?? tr("kit.check")).replace(/[\\/:*?"<>|]/g, "").replace(/\.pdf$/i, "");
  let bytes: Uint8Array;
  sharing?.(true);
  try {
    bytes = await areaPdf(area, paper);
  } catch {
    throw new Error(tr("kit.share_failed"));
  } finally {
    sharing?.(false);
  }
  return shareBytes(`${file}.pdf`, bytes, "application/pdf");
}

/** «Поделиться» готовым файлом: системное меню; в браузере — меню телефона, а где его нет — загрузка. */
export async function shareBytes(name: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  const t = app();
  if (!t) {
    // Телефон открывает своё меню «Поделиться»; не умеет или отказал — файл загружается.
    const file = new File([bytes as BlobPart], name, { type: mime });
    const load = () => {
      browserDownload(name, bytes, mime);
      return true;
    };
    if (!navigator.canShare?.({ files: [file] })) return load();
    const open = async (again: boolean): Promise<boolean> => {
      // Нажатие ещё действует, а меню не открылось — телефон не принимает такой файл, второе нажатие не поможет.
      const live = navigator.userActivation?.isActive === true;
      try {
        await navigator.share({ files: [file] });
        return true;
      } catch (e) {
        const why = e instanceof DOMException ? e.name : "";
        if (why === "AbortError") return false;
        if (why === "NotAllowedError" && again && !live && askShare) return askShare(name, () => open(false));
        return load();
      }
    };
    return open(true);
  }
  try {
    return (await t.invoke("share_file", { name, data: Array.from(bytes), at: shareAnchor })) as boolean;
  } catch (e) {
    throw new Error(typeof e === "string" ? e : tr("kit.share_failed"));
  }
}

/** Лист: «Печать» — окно печати системы, «Поделиться» — меню системы, «Сохранить» PDF — файл. `done` — убрать лист. */
export function outputSheet(s: { output: string; file: string; fileName: string }, paper: PrintPaper, done: () => void, onError?: (message: string) => void): void {
  const job =
    s.output === "share" ? sharePdf(`${s.fileName}.pdf`, paper) : s.output === "save" && s.file === "pdf" ? savePdf(`${s.fileName}.pdf`, paper) : printPage(undefined, paper);
  job.catch((e: unknown) => onError?.(e instanceof Error ? e.message : String(e))).finally(done);
}

/** Excel из окна: «Поделиться» — меню системы, «Сохранить» — окно «Сохранить как». */
export function outputFile(s: { output: string }, name: string, bytes: Uint8Array, mime: string, onError?: (message: string) => void): void {
  if (s.output === "share") void shareBytes(name, bytes, mime).catch((e: unknown) => onError?.(e instanceof Error ? e.message : String(e)));
  else saveBytes(name, bytes, mime);
}

/** Сохранить файл: в программе — окно «Сохранить как» системы, в браузере — загрузка. */
export function saveBytes(name: string, bytes: Uint8Array, mime: string): void {
  const t = app();
  if (t) {
    void t.invoke("save_file", { name, data: Array.from(bytes) }).catch(() => browserDownload(name, bytes, mime));
    return;
  }
  browserDownload(name, bytes, mime);
}

/** Сохранить файл и узнать, сохранили ли: `false` — окно сохранения закрыли (замечание 57 к b1.2). */
export async function saveFile(name: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  const t = app();
  if (!t) {
    browserDownload(name, bytes, mime);
    return true;
  }
  try {
    // Файл — как есть, а не списком чисел: резервная копия занимает десятки мегабайт (ADR-0068).
    return (await t.invoke("save_bytes", bytes, { headers: { "x-file-name": encodeURIComponent(name) } })) as boolean;
  } catch {
    browserDownload(name, bytes, mime);
    return true;
  }
}

function browserDownload(name: string, bytes: Uint8Array, mime: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Строка в журнал на компьютере (src-tauri/src/journal.rs); в браузере — ничего. */
export async function logWrite(line: string): Promise<void> {
  const t = app();
  if (t) await t.invoke("log_write", { line });
}

/** Журнал с компьютера для поддержки; в браузере — `null`. */
export async function logRead(): Promise<string | null> {
  const t = app();
  return t ? ((await t.invoke("log_read")) as string) : null;
}

/** Чат WhatsApp поддержки: в программе — браузер системы, в браузере — новая вкладка. */
export async function openSupportChat(phone: string): Promise<void> {
  const t = app();
  if (t) await t.invoke("open_support_chat", { phone });
  else window.open(`https://wa.me/${phone}`, "_blank", "noopener");
}

/** Чек покупателю в WhatsApp: номер — только цифры с кодом страны, текст чека готовый (ADR-0038 п. 7). */
export async function openWhatsApp(phone: string, text: string): Promise<void> {
  const t = app();
  if (t) await t.invoke("open_whatsapp", { phone, text });
  else window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank", "noopener");
}

/** Скопировать текст: `false` — система не дала, текст остаётся выделить и скопировать вручную. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Токен компьютера в хранилище ОС (Связка ключей macOS, Диспетчер учётных данных Windows; замечания 7, 38 к b1.3).
 * В браузере и на системе без хранилища — `undefined`: окно хранит токен у себя.
 */
export async function osSecretGet(): Promise<string | null | undefined> {
  const t = app();
  if (!t) return undefined;
  try {
    return ((await t.invoke("device_token_get")) as string | null) ?? null;
  } catch {
    return undefined;
  }
}

/** Записать токен в хранилище ОС (`null` — удалить); `false` — хранилища нет или запись не удалась. */
export async function osSecretSet(token: string | null): Promise<boolean> {
  const t = app();
  if (!t) return false;
  try {
    await t.invoke("device_token_set", { token });
    return true;
  } catch {
    return false;
  }
}

/** «Написать в поддержку» в меню macOS — только когда номер поддержки задан на сервере (замечание 36 к b1.3). */
export async function setSupportMenu(show: boolean): Promise<void> {
  const t = app();
  if (t) await t.invoke("support_menu", { show }).catch(() => undefined);
}

/** Строка заголовка окна — название магазина (ADR-0089); `null` — компьютер не подключён, название программы. */
export async function setWindowTitle(title: string | null): Promise<void> {
  const t = app();
  if (t) await t.invoke("window_title", { title }).catch(() => undefined);
}

/** Готовый файл значка программы (PNG на Mac, ICO на Windows); пустой — вернуть общий. В браузере значка нет. */
export async function saveAppIcon(file: Uint8Array): Promise<boolean> {
  const t = app();
  if (!t) return false;
  return t.invoke("app_icon", file).then(
    () => true,
    () => false,
  );
}

/**
 * Адрес сервера на ПК (ADR-0044 п. 1): программа запускает его рядом с собой. `null` — в этой сборке его нет (или
 * интерфейс открыт в браузере) — работа напрямую с сервером учёта. Не запустился — тоже, причина — в `failed`.
 */
export async function localApi(failed: (e: unknown) => void): Promise<string | null> {
  const t = app();
  if (!t) return null;
  try {
    return ((await t.invoke("local_api")) as string | null) ?? null;
  } catch (e) {
    failed(e);
    return null;
  }
}

/** «Попробовать снова» (ADR-0074): не запустившийся сервер на ПК запускается ещё раз, окно открывается заново. */
export async function localRetry(): Promise<void> {
  await app()?.invoke("local_retry");
  window.location.reload();
}

/** Итог показа: система приняла, работают в этой программе (о событии говорит строка в ней), уведомления запрещены. */
export type OsNotified = "shown" | "window_open" | "denied";

/**
 * Системное уведомление Windows / macOS (ADR-0046 п. 7): программа показывает его, когда сотрудник не в ней: окно
 * свёрнуто, скрыто или закрыто другой программой (src-tauri/src/os_notify.rs). Отказ системы — исключением с причиной. В браузере — ничего.
 */
export async function osNotify(title: string, body: string): Promise<OsNotified> {
  const t = app();
  return t ? ((await t.invoke("os_notify", { title, body })) as OsNotified) : "window_open";
}

/** Разрешает ли система уведомления программы: `false` — запрещены, `null` — неизвестно (Windows, браузер). */
export async function osNotifyAllowed(): Promise<boolean | null> {
  const t = app();
  return t ? ((await t.invoke("os_notify_allowed")) as boolean | null) : null;
}

/** Новая версия программы (ADR-0105): `percent` — идёт загрузка, `ready` — файл проверен, можно ставить. */
export interface AppUpdate {
  version: string;
  ready: boolean;
  percent: number | null;
  failed: boolean;
  /** Что изменилось, названия на каждом языке (ADR-0140); прежний сервер их не присылает. */
  changes?: Record<Lang, string[]> | null;
  /** Есть страница с подробностями. */
  page?: boolean;
}

/** Страница изменений найденной версии — в браузере системы. */
export async function openUpdatePage(lang: Lang): Promise<void> {
  await app()?.invoke("update_page", { lang });
}

/** Спросить сервер о новой версии; в браузере, в сборке для проверки и без связи — `null`. */
export async function checkUpdate(endpoint: string): Promise<AppUpdate | null> {
  try {
    return ((await app()?.invoke("update_check", { endpoint })) as AppUpdate | null | undefined) ?? null;
  } catch {
    return updateState();
  }
}

/** Что известно о новой версии сейчас, без запроса к серверу. */
export async function updateState(): Promise<AppUpdate | null> {
  return ((await app()?.invoke("update_state").catch(() => null)) as AppUpdate | null | undefined) ?? null;
}

export async function downloadUpdate(): Promise<void> {
  await app()?.invoke("update_download");
}

/** Программа закрывается и открывается уже новой; вернулось с ошибкой — работает прежняя. */
export async function installUpdate(): Promise<void> {
  await app()?.invoke("update_install");
}
