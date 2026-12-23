import { describe, expect, it } from "vitest";
import { hhmm } from "./time";

describe("время в кассе", () => {
  it("361: сегодня — «22:13», вчера и раньше — с датой", () => {
    const now = new Date(2026, 11, 21, 8, 40);
    expect(hhmm(new Date(2026, 11, 21, 8, 32).toISOString(), now)).toBe("08:32");
    expect(hhmm(new Date(2026, 11, 20, 22, 13).toISOString(), now)).toBe("20.12 22:13");
  });

  it("418: смена закрыта на другой день, чем открыта, — с датой", () => {
    const opened = new Date(2026, 11, 22, 10, 0);
    expect(hhmm(new Date(2026, 11, 22, 21, 5).toISOString(), opened)).toBe("21:05");
    expect(hhmm(new Date(2026, 11, 23, 9, 10).toISOString(), opened)).toBe("23.12 09:10");
  });
});
