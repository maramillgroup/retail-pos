import { printPage } from "@retail/ui-kit";
import { vi } from "vitest";
import { prefs } from "../../app/prefs";
import { printReceipt } from "./receiptPrint";

vi.mock("@retail/ui-kit", async (load) => ({ ...(await load<object>()), printPage: vi.fn(async () => "printed") }));

describe("касса печатает чек без окна (ADR-0044 п. 3, ADR-0049)", () => {
  it("сразу на чековый принтер из настроек, лентой нужной ширины", async () => {
    prefs.saveReceiptPrinter("Чековый");
    const done = vi.fn();
    expect(await printReceipt(done)).toBeNull();
    expect(printPage).toHaveBeenCalledWith(done, { widthMm: prefs.receiptTape(), heightMm: 200, marginsMm: [0, 0, 0, 0] }, "Чековый");
  });

  it("принтер не ответил — текст для «Повторить», без исключения", async () => {
    vi.mocked(printPage).mockRejectedValueOnce(new Error("нет бумаги"));
    expect(await printReceipt(() => undefined)).toContain("нет бумаги");
  });
});
