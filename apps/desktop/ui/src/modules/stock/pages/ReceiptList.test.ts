import { periodOf } from "@retail/ui-kit";
import { printPeriod } from "./ReceiptList";

describe("период на печати — датами (замечание 120)", () => {
  it("без фильтра — за всё время", () => {
    expect(printPeriod("")).toBe("За всё время");
    expect(printPeriod(periodOf("2026-11-01", "2026-11-30"))).toBe("Период: 01.11.2026–30.11.2026");
  });
});
