import { afterEach, describe, expect, it, vi } from "vitest";
import { labelPaper, listPrinters, outputFile, outputSheet, printPage, sheetPaper } from "./native";

describe("бумага печати (macOS берёт размер только отсюда)", () => {
  it("лист «Поделиться»: A4 и A5, книжный и альбомный, поля", () => {
    expect(sheetPaper("A4", "portrait", "normal")).toEqual({ widthMm: 210, heightMm: 297, marginsMm: [20, 20, 20, 20] });
    expect(sheetPaper("A4", "landscape", "narrow")).toEqual({ widthMm: 297, heightMm: 210, marginsMm: [10, 10, 10, 10] });
    expect(sheetPaper("A5", "portrait", "binding")).toEqual({ widthMm: 148, heightMm: 210, marginsMm: [20, 10, 20, 30] });
  });
  it("этикетка: страница по размеру, без полей", () => {
    expect(labelPaper(58, 40)).toEqual({ widthMm: 58, heightMm: 40, marginsMm: [0, 0, 0, 0] });
    expect(labelPaper(40, 30)).toEqual({ widthMm: 40, heightMm: 30, marginsMm: [0, 0, 0, 0] });
  });
});

describe("печать и PDF в окне программы (ADR-0031 п. 1–2)", () => {
  const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
  const setApp = (reply: (cmd: string) => unknown) => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
      invoke: (cmd: string, args?: Record<string, unknown>) => {
        calls.push({ cmd, args });
        const r = reply(cmd);
        return r instanceof Error ? Promise.reject(r.message) : Promise.resolve(r);
      },
    };
  };
  afterEach(() => {
    calls.length = 0;
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("печать на выбранный принтер: ответ системы и бумага уходят как есть", async () => {
    setApp(() => "printed");
    const done = vi.fn();
    await expect(printPage(done, labelPaper(58, 40), "Xprinter XP-365B")).resolves.toBe("printed");
    expect(calls[0]).toEqual({ cmd: "print_page", args: { paper: labelPaper(58, 40), printer: "Xprinter XP-365B" } });
    expect(done).toHaveBeenCalledOnce();
  });

  it("отменили в окне печати — «cancelled», ошибка принтера — исключение с текстом", async () => {
    setApp(() => "cancelled");
    await expect(printPage(undefined, undefined, null)).resolves.toBe("cancelled");
    setApp(() => new Error("Принтер недоступен — проверьте, что он включён и подключён"));
    await expect(printPage()).rejects.toThrow("Принтер недоступен");
  });

  it("«Поделиться» → «Сохранить как» PDF — файл через save_pdf, «Печать» — окно печати", async () => {
    setApp((cmd) => (cmd === "save_pdf" ? true : "printed"));
    const done = vi.fn();
    outputSheet({ output: "save", file: "pdf", fileName: "Приёмки_17.12.2026" }, sheetPaper("A4", "portrait", "normal"), done);
    await vi.waitFor(() => expect(done).toHaveBeenCalled());
    expect(calls[0]).toEqual({ cmd: "save_pdf", args: { name: "Приёмки_17.12.2026.pdf", paper: sheetPaper("A4", "portrait", "normal") } });
    outputSheet({ output: "print", file: "pdf", fileName: "x" }, sheetPaper("A4", "portrait", "normal"), done);
    await vi.waitFor(() => expect(calls[1]?.cmd).toBe("print_page"));
  });

  it("329: «Поделиться» — PDF через share_pdf (меню системы), Excel — share_file", async () => {
    setApp(() => true);
    const done = vi.fn();
    outputSheet({ output: "share", file: "pdf", fileName: "Приёмки" }, sheetPaper("A4", "portrait", "normal"), done);
    await vi.waitFor(() => expect(done).toHaveBeenCalled());
    // 373: место кнопки «Поделиться» — для меню служб Mac; без нажатой кнопки — нет.
    expect(calls[0]).toEqual({ cmd: "share_pdf", args: { name: "Приёмки.pdf", paper: sheetPaper("A4", "portrait", "normal"), at: null } });
    outputFile({ output: "share" }, "Приёмки.xlsx", new Uint8Array([1, 2]), "application/x");
    await vi.waitFor(() => expect(calls[1]).toEqual({ cmd: "share_file", args: { name: "Приёмки.xlsx", data: [1, 2], at: null } }));
  });

  it("список принтеров: в браузере нет (null), в программе — от системы", async () => {
    await expect(listPrinters()).resolves.toBeNull();
    setApp(() => [{ name: "Xprinter XP-365B", isDefault: true }]);
    await expect(listPrinters()).resolves.toEqual([{ name: "Xprinter XP-365B", isDefault: true }]);
  });
});
