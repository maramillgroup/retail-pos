import { describe, expect, it } from "vitest";
import { moneyText, percentText } from "./fields";

describe("поля денег и процентов (замечания 3, 17 к b1.2)", () => {
  it("деньги — только цифры, разряды пробелами", () => {
    expect(moneyText("12000")).toBe("12 000");
    expect(moneyText("12a0b00 ₸")).toBe("12 000");
    expect(moneyText("007")).toBe("7");
    expect(moneyText("1234567890123")).toBe("123 456 789");
    expect(moneyText("")).toBe("");
  });
  it("процент — цифры, минус в начале и одна запятая", () => {
    expect(percentText("-12.5")).toBe("−12,5");
    expect(percentText("12-5")).toBe("125");
    expect(percentText("−58,3:%")).toBe("−58,3");
    expect(percentText("1,2,3")).toBe("1,23");
    expect(percentText("abc")).toBe("");
  });
});
