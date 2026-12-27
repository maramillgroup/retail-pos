import { bpText, parseBp } from "./RevaluePanel";

describe("черновик переоценки (ADR-0022)", () => {
  it("процент изменения — со знаком, дробный — через запятую", () => {
    expect(bpText(-2000)).toBe("−20");
    expect(bpText(1250)).toBe("+12,5");
    expect(bpText(0)).toBe("0");
    expect([bpText(833, 0), bpText(1040, 0), bpText(-417, 1)]).toEqual(["+8", "+10", "−4,2"]);
  });

  it("ввод процента — в сотых долях; не число — null", () => {
    expect(parseBp("−20")).toBe(-2000);
    expect(parseBp("-20 %")).toBe(-2000);
    expect(parseBp("12,5")).toBe(1250);
    expect(parseBp("+10")).toBe(1000);
    expect(parseBp("")).toBeNull();
    expect(parseBp("abc")).toBeNull();
    expect(parseBp("1,234")).toBeNull();
  });
});
