/**
 * Печать и сохранение файлов: в окне программы (Tauri) — средствами системы, в браузере — как раньше.
 * В WKWebView (macOS) `window.print()` из страницы окно печати не открывает, а ссылка `blob:` с `download`
 * файл не сохраняет — поэтому программа зовёт свои команды `print_page` и `save_file` (src-tauri/src/main.rs).
 */
type Internals = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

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

/**
 * Печать того, что сейчас в блоке печати. `done` — убрать блок печати: в браузере — сразу (окно печати ждёт),
 * в программе — после следующего действия в окне (окно печати системы открывается листом и не ждёт; лист печати
 * должен остаться на месте, пока система его не отрисует). `paper` — размер листа и поля: в окне программы на macOS
 * печать системы берёт их только отсюда (`@page` из CSS она не видит и печатает на бумаге по умолчанию, например
 * Letter); в браузере и в Windows действует `@page`, поэтому он остаётся на странице тем же.
 */
export function printPage(done?: () => void, paper?: PrintPaper): void {
  const t = app();
  if (!t) {
    window.print();
    done?.();
    return;
  }
  t.invoke("print_page", { paper: paper ?? null })
    .then(() => {
      if (!done) return;
      const once = () => {
        document.removeEventListener("pointerdown", once, true);
        document.removeEventListener("keydown", once, true);
        done();
      };
      document.addEventListener("pointerdown", once, true);
      document.addEventListener("keydown", once, true);
    })
    .catch(() => {
      window.print();
      done?.();
    });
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
