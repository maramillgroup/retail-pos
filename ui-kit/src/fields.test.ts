import { describe, expect, it } from "vitest";
import { scrollToFirstError } from "./fields";
import { QTY_RULES, moneyRules, numberError, numberField, numberText, parseMoneyField, parseNumber, percentRules, DEFAULT_NUMBERS } from "./number";

const money = moneyRules(DEFAULT_NUMBERS);
const whole = moneyRules({ ...DEFAULT_NUMBERS, tiyn: false });
const pct = percentRules(DEFAULT_NUMBERS);

describe("общее числовое поле (замечание 1 к b1.3)", () => {
  it("подорожание «+8,33 %» — верное число, «+» у цены — нет (замечание 1015)", () => {
    expect([numberError("+8,33", pct), numberError("+10", pct), parseNumber("+10", pct)]).toEqual([null, null, 10]);
    expect([numberError("+", pct), numberError("1+0", pct), numberError("+10", money)]).not.toContain(null);
    expect([numberField(8.33, 0), numberField(10.4, 0), numberField(8.35, 1), numberField(7.5)]).toEqual(["8", "10", "8,3", "7,5"]);
  });

  it("пробелы разрядов при наборе, запятая и точка", () => {
    expect(numberText("12000")).toBe("12 000");
    expect(numberText("7500.5")).toBe("7 500,5");
    expect(numberText("15000,75")).toBe("15 000,75");
    expect(parseMoneyField("7 500,5", money)).toBe(750_050);
    expect(parseMoneyField("15 000.75", money)).toBe(1_500_075);
  });
  it("ничего не исправляется молча — ошибка", () => {
    expect(numberError("абв-12.5,7", money)).toBe("Только цифры и одна запятая или точка");
    expect(numberError("4 999,999", money)).toBe("Не больше 2 знаков после запятой");
    expect(numberError("1,2,3", money)).toBe("Один разделитель: запятая или точка");
    expect(numberError("7500,5", whole)).toBe("Только целое число");
    expect(numberError("−3", money)).toBe("Без минуса");
    expect(numberError("100 000 001", money)).toBe("Не больше 100\u00a0000\u00a0000\u00a0₸");
    expect(parseMoneyField("абв", money)).toBeNull();
  });
  it("количество — целое от 1 до 999", () => {
    expect(numberError("2,5", QTY_RULES)).toBe("Только целое число");
    expect(numberError("−3", QTY_RULES)).toBe("Без минуса");
    expect(numberError("1 000", QTY_RULES)).toBe("Не больше 999");
    expect(numberError("0", QTY_RULES)).toBe("Не меньше 1");
    expect(parseNumber("25", QTY_RULES)).toBe(25);
  });
  it("процент — с минусом, знаков из настроек", () => {
    expect(parseNumber("-12,5", pct)).toBe(-12.5);
    expect(numberError("-12,555", pct)).toBe("Не больше 2 знаков после запятой");
  });
});

describe("курсор к первой ошибке", () => {
  it("ошибка нарисована позже первого кадра (форма ждала ответ сервера) — курсор всё равно в поле", async () => {
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const root = document.createElement("div");
    root.innerHTML = "<input>";
    document.body.append(root);
    const input = root.querySelector("input") as HTMLInputElement;
    input.scrollIntoView = () => {};
    scrollToFirstError(root);
    await frame();
    await frame();
    expect(document.activeElement).not.toBe(input);
    input.setAttribute("aria-invalid", "true");
    await frame();
    await frame();
    expect(document.activeElement).toBe(input);
    root.remove();
  });
});
