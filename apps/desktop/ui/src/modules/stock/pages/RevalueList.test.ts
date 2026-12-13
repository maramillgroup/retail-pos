import { signed } from "./RevalueList";

describe("список переоценок (ADR-0021)", () => {
  it("изменение в ценах продажи — со знаком", () => {
    expect(signed(800_000)).toBe("+8\u00a0000\u00a0₸");
    expect(signed(-1_840_000)).toBe("−18\u00a0400\u00a0₸");
    expect(signed(0)).toBe("0\u00a0₸");
  });
});
