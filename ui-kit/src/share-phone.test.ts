import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { labelPaper, outputSheet, printNoFile, printPage, shareBytes, shareOnPhone } from "./native";

const areaPdf = vi.hoisted(() => vi.fn(() => Promise.resolve(new Uint8Array([0x25, 0x50]))));
vi.mock("./pdf", () => ({ areaPdf }));

const paper = { widthMm: 80, heightMm: 200, marginsMm: [0, 0, 0, 0] as [number, number, number, number] };
const denied = () => Promise.reject(new DOMException("нет нажатия", "NotAllowedError"));

describe("«Поделиться» на телефоне — файлом в меню телефона (ADR-0134, замечание 1418)", () => {
  const share = vi.fn<(d: ShareData) => Promise<void>>();
  const ask = vi.fn((_name: string, open: () => Promise<boolean>) => open());
  const print = vi.fn();
  const active = (isActive: boolean) => Object.defineProperty(navigator, "userActivation", { value: { isActive }, configurable: true });
  beforeEach(() => {
    share.mockReset().mockResolvedValue();
    ask.mockClear();
    print.mockReset();
    areaPdf.mockClear();
    Object.defineProperty(navigator, "share", { value: share, configurable: true });
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    active(false);
    window.print = print;
    URL.createObjectURL = vi.fn(() => "blob:x");
    URL.revokeObjectURL = vi.fn();
    document.body.innerHTML = '<div class="uk-print-area uk-print-area--receipt"><div class="uk-rcpt__title">Возврат: № 1-1-В</div></div>';
    shareOnPhone(ask);
  });
  afterEach(() => {
    shareOnPhone(null);
    document.body.innerHTML = "";
  });
  const sent = () => share.mock.calls[0]?.[0].files?.[0];

  it("чек уходит PDF-файлом, окно печати браузера не вызывается", async () => {
    const done = vi.fn();
    await expect(printPage(done, paper, null, "Возврат_1-1-В")).resolves.toBe("printed");
    expect(sent()?.name).toBe("Возврат_1-1-В.pdf");
    expect(sent()?.type).toBe("application/pdf");
    expect(print).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledOnce();
  });

  it("имени нет — по заголовку чека, без знаков, которых в имени файла не бывает", async () => {
    await printPage(undefined, paper);
    expect(sent()?.name).toBe("Возврат № 1-1-В.pdf");
  });

  it("пока файл готовится, программа об этом знает — и когда не получилось, тоже", async () => {
    const busy = vi.fn();
    shareOnPhone(ask, busy);
    await printPage(undefined, paper);
    areaPdf.mockRejectedValueOnce(new Error("canvas"));
    await expect(printPage(undefined, paper)).rejects.toThrow();
    expect(busy.mock.calls.flat()).toEqual([true, false, true, false]);
  });

  it("меню закрыли — «отменено», файл не загружается", async () => {
    share.mockRejectedValue(new DOMException("закрыли", "AbortError"));
    await expect(printPage(undefined, paper)).resolves.toBe("cancelled");
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it("лист A4: блок печати остаётся на странице, пока файл не готов", async () => {
    const order: string[] = [];
    share.mockImplementation(() => Promise.resolve(void order.push("меню")));
    await new Promise<void>((ok) =>
      outputSheet({ output: "share", file: "pdf", fileName: "Приёмка" }, paper, () => {
        order.push("убрать");
        ok();
      }),
    );
    expect(order).toEqual(["меню", "убрать"]);
    expect(sent()?.name).toBe("Приёмка.pdf");
  });

  it("файл готовился дольше, чем действует нажатие, — окно «Файл готов» и меню со второго нажатия", async () => {
    share.mockImplementationOnce(denied);
    await expect(printPage(undefined, paper)).resolves.toBe("printed");
    expect(ask).toHaveBeenCalledOnce();
    expect(share).toHaveBeenCalledTimes(2);
  });

  it("телефон не принимает такой файл — файл загружается, второй раз не спрашивает", async () => {
    active(true);
    share.mockImplementation(denied);
    await expect(shareBytes("Приёмка.xlsx", new Uint8Array([1]), "application/x")).resolves.toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
  });

  it("не удалось собрать файл — ошибка с текстом, а не тишина", async () => {
    areaPdf.mockRejectedValueOnce(new Error("canvas"));
    await expect(printPage(undefined, paper)).rejects.toThrow("Не удалось поделиться");
  });

  it("бейдж — только окном печати; не открылось — ошибка, а не «напечатано»", async () => {
    vi.useFakeTimers();
    const silent = expect(printNoFile(labelPaper(58, 40))).rejects.toThrow("не открыл окно печати");
    await vi.advanceTimersByTimeAsync(2000);
    await silent;
    vi.useRealTimers();
    print.mockImplementation(() => {
      window.dispatchEvent(new Event("beforeprint"));
      window.setTimeout(() => window.dispatchEvent(new Event("afterprint")), 0);
    });
    await expect(printNoFile(labelPaper(58, 40))).resolves.toBe("printed");
    expect(share).not.toHaveBeenCalled();
  });
});
