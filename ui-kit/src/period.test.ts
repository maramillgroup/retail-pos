import { describe, expect, it } from "vitest";
import { dateError, maskDate, normalizeDate, parseDmy, periodError, quickPeriods } from "./period";

describe("период в фильтрах (замечание 17, ADR-0031 п. 8)", () => {
  it("неверная дата и «с» позже «по» — ошибка", () => {
    expect(periodError("35.13.2026", "17.12.2026")).toBe("Такой даты нет");
    expect(periodError("1.2", "17.12.2026")).toMatch(/дд\.мм\.гггг/);
    expect(periodError("17.12.2026", "01.12.2026")).toBe("Дата «с» позже даты «по»");
    expect(periodError("01.12.2026", "17.12.2026")).toBeNull();
    expect(periodError("", "")).toBeNull();
  });
  it("дата набирается как удобно (замечание 27 к b1.2)", () => {
    expect(parseDmy("1.12.26")).toBe("2026-12-01");
    expect(parseDmy("01/12/2026")).toBe("2026-12-01");
    expect(parseDmy("17122026")).toBe("2026-12-17");
    expect(parseDmy("171226")).toBe("2026-12-17");
    expect(parseDmy("31.02.2026")).toBeNull();
    expect(dateError("31.02.2026")).toBe("Такой даты нет");
    expect(dateError("01.01.1999")).toBe("Год вне диапазона: от 2000 до 2100");
    // Дата рождения — свой нижний год (ADR-0050).
    expect(dateError("01.01.1999", 1900)).toBeNull();
    expect(parseDmy("14.05.1992", 1900)).toBe("1992-05-14");
    expect(normalizeDate("14051992", 1900)).toBe("14.05.1992");
    expect(dateError("01.01.1899", 1900)).toBe("Год вне диапазона: от 1900 до 2100");
    expect(dateError("abc")).toMatch(/дд\.мм\.гггг/);
    expect(normalizeDate("1.12.26")).toBe("01.12.2026");
  });
  it("быстрые периоды от сегодняшней даты", () => {
    expect(quickPeriods("2026-03-01")).toEqual([
      ["Сегодня", "2026-03-01", "2026-03-01"],
      ["Вчера", "2026-02-28", "2026-02-28"],
      ["Неделя", "2026-02-23", "2026-03-01"],
      ["Месяц", "2026-03-01", "2026-03-01"],
      ["Прошлый месяц", "2026-02-01", "2026-02-28"],
    ]);
  });
});

describe("маска даты (замечание 365)", () => {
  it("цифры раскладываются в дд.мм.гггг, точки сотрудника не трогаются", () => {
    expect(maskDate("32132026")).toBe("32.13.2026");
    expect(maskDate("1712")).toBe("17.12");
    expect(maskDate("17.122")).toBe("17.12.2");
    expect(maskDate("1.12.26")).toBe("1.12.26");
    expect(dateError(maskDate("32132026"))).not.toBeNull();
  });
});
