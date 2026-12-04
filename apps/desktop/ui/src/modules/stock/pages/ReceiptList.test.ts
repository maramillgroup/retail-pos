import { defaultFilters, dmy, parseDmy, periodLabel } from "./ReceiptList";

describe("список приходов: период", () => {
  it("по умолчанию — текущий месяц: с 1-го по сегодня", () => {
    const f = defaultFilters("2026-12-04");
    expect([f.from, f.to]).toEqual(["2026-12-01", "2026-12-04"]);
    expect(periodLabel(f.from, f.to, "2026-12-04")).toBe("Декабрь 2026");
  });

  it("целый прошлый месяц — названием, иначе датами", () => {
    expect(periodLabel("2026-11-01", "2026-11-30", "2026-12-04")).toBe("Ноябрь 2026");
    expect(periodLabel("2026-11-01", "2026-11-24", "2026-12-04")).toBe("01.11.2026 – 24.11.2026");
    expect(periodLabel("2026-11-05", "", "2026-12-04")).toBe("с 05.11.2026");
  });

  it("дата дд.мм.гггг: верная, пустая, неверная", () => {
    expect(parseDmy("1.11.2026")).toBe("2026-11-01");
    expect(parseDmy(" ")).toBe("");
    expect(parseDmy("31.11.2026")).toBeNull();
    expect(parseDmy("2026-11-01")).toBeNull();
    expect(dmy("2026-11-01")).toBe("01.11.2026");
  });
});
