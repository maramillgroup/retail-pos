import { localDay, signedPercentBp } from "./format";

describe("даты и проценты в столбцах списков", () => {
  it("день — по часам компьютера, а не по UTC", () => {
    const d = new Date(2026, 11, 23, 0, 30);
    expect(localDay(d.toISOString())).toBe("2026-12-23");
  });

  it("изменение цены — со знаком", () => {
    expect(signedPercentBp(500)).toBe("+5\u00a0%");
    expect(signedPercentBp(-2050)).toBe("−20,5\u00a0%");
    expect(signedPercentBp(0)).toBe("0\u00a0%");
  });
});
