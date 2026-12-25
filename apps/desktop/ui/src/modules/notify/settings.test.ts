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
    expect(thresholdUnit("qty", 2, "₸")).toBe("пары");
    expect(thresholdUnit("qty", 5, "₸")).toBe("пар");
    expect(thresholdUnit("tiyn", 0, "₸")).toBe("₸");
  });
  it("тихие часы", () => {
    expect(timeText(22 * 60)).toBe("22:00");
    expect(parseTime("08:00")).toBe(480);
    expect(parseTime("8")).toBeNull();
  });
});

describe("итог настройки события (ADR-0084)", () => {
  const e = { unit: "tiyn", threshold: 2_000_000, text: "20 000", freq: "now", freqs: ["now", "day", "week"], in_app: true, till: true, desktop: false, telegram: false };
  it("порог, периодичность и места", () => {
    expect(eventSummary(e, "₸")).toBe("От 20 000 ₸ · сразу · программа, касса");
    expect(eventSummary({ ...e, unit: "minute_of_day", text: "21:30", threshold: 1290, till: false, telegram: true }, "₸")).toBe("В 21:30 · сразу · программа, Telegram");
    expect(eventSummary({ ...e, unit: "", text: "", threshold: null, freq: "day", till: false }, "₸")).toBe("Раз в день · программа");
  });
  it("день рождения и выключенное", () => {
    const b = { ...e, unit: "", text: "", threshold: null, freqs: ["lead", "now"], till: false };
    expect(eventSummary(b, "₸")).toBe("В сам день · программа");
    expect(eventSummary({ ...b, freq: "lead" }, "₸")).toBe("За 3 дня и в сам день · программа");
    expect(eventSummary({ ...e, freq: "off" }, "₸")).toBe("Выключено");
  });
});
