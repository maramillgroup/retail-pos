import { describe, expect, it } from "vitest";
import { eventSummary, parseThreshold, parseTime, thresholdInput, thresholdText, thresholdUnit, timeText } from "./settings";

describe("порог события в настройках уведомлений (ADR-0046 п. 7)", () => {
  it("деньги — тенге в поле, тиыны на сервере", () => {
    expect(thresholdText("tiyn", 2_000_000)).toBe("20 000");
    expect(parseThreshold("tiyn", "30 000")).toBe(3_000_000);
    expect(parseThreshold("tiyn", "abc")).toBe("Введите целое число");
    // 333: минус — «Не меньше 0»; 334: «20000» → «20 000» при наборе.
    expect(parseThreshold("tiyn", "-5")).toBe("Не меньше 0");
    expect(parseThreshold("qty", "−2")).toBe("Не меньше 1");
    expect(thresholdInput("tiyn", "20000")).toBe("20 000");
    expect(thresholdInput("tiyn", "20 0001")).toBe("200 001");
    expect(thresholdInput("minute_of_day", "2300")).toBe("2300");
  });
  it("время суток — «23:00»", () => {
    expect(thresholdText("minute_of_day", 23 * 60)).toBe("23:00");
    expect(parseThreshold("minute_of_day", "21:30")).toBe(21 * 60 + 30);
    expect(parseThreshold("minute_of_day", "25:00")).toBe("Время — от 00:00 до 23:59");
  });
  it("нет связи — часы в поле, минуты на сервере", () => {
    expect(thresholdText("minutes", 60)).toBe("1");
    expect(thresholdText("minutes", 90)).toBe("1,5");
    expect(parseThreshold("minutes", "2")).toBe(120);
    expect(parseThreshold("minutes", "0")).toBe("Не меньше 1 минуты");
  });
  it("пары и разы — целые от 1", () => {
    expect(parseThreshold("qty", "0")).toBe("Не меньше 1");
    expect(parseThreshold("times", "5")).toBe(5);
    expect(thresholdUnit("qty", 2, "₸")).toBe("шт");
    expect(thresholdUnit("qty", 5, "₸")).toBe("шт");
    expect(thresholdUnit("tiyn", 0, "₸")).toBe("₸");
  });
  it("тихие часы", () => {
    expect(timeText(22 * 60)).toBe("22:00");
    expect(parseTime("08:00")).toBe(480);
    expect(parseTime("8")).toBeNull();
  });
});

describe("итог настройки события (ADR-0084, 0102)", () => {
  const e = { unit: "tiyn", threshold: 2_000_000, text: "20 000", freq: "now", freqs: ["now", "day", "week"] };
  it("кому, порог и когда", () => {
    expect(eventSummary(e, "Все", "₸")).toBe("Все · от 20 000 ₸ · сразу");
    expect(eventSummary({ ...e, unit: "minute_of_day", text: "21:30", threshold: 1290 }, "Владелец", "₸")).toBe("Владелец · в 21:30 · сразу");
    expect(eventSummary({ ...e, unit: "", text: "", threshold: null, freq: "day" }, "Все", "₸")).toBe("Все · раз в день");
  });
  it("день рождения и выключенное", () => {
    const b = { ...e, unit: "", text: "", threshold: null, freqs: ["lead", "now"] };
    expect(eventSummary(b, "Все", "₸")).toBe("Все · в сам день");
    expect(eventSummary({ ...b, freq: "lead" }, "Все", "₸")).toBe("Все · за 3 дня и в сам день");
    expect(eventSummary({ ...e, freq: "off" }, "Все", "₸")).toBe("Выключено");
  });
});
