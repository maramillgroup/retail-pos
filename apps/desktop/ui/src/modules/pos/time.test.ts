import { describe, expect, it } from "vitest";
import { hhmm } from "./time";

describe("время в кассе", () => {
  it("361: сегодня — «22:13», вчера и раньше — с датой", () => {
    const now = new Date(2026, 11, 21, 8, 40);
    expect(hhmm(new Date(2026, 11, 21, 8, 32).toISOString(), now)).toBe("08:32");
    expect(hhmm(new Date(2026, 11, 20, 22, 13).toISOString(), now)).toBe("20.12 22:13");
  });
});
