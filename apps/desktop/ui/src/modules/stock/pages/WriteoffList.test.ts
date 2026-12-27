import { reasonTitle } from "../kinds";
import { itemsCell, reasonCell } from "./WriteoffList";

describe("список списаний (ADR-0018)", () => {
  it("причина — из справочника с заглавной; разные причины — «Разные»", () => {
    expect(reasonTitle("утеря или кража")).toBe("Утеря или кража");
    expect(reasonCell({ reasons: "брак", reason_count: 1 })).toBe("Брак");
    expect(reasonCell({ reasons: "брак, порча", reason_count: 2 })).toBe("Разные");
    expect(reasonCell({ reasons: "", reason_count: 0 })).toBe("—");
  });

  it("товары — первые три и «и ещё N»", () => {
    expect(itemsCell(["a", "b", "c"])).toEqual(["a", "b", "c"]);
    expect(itemsCell(["a", "b", "c", "d", "e"])).toEqual(["a", "b", "c", "и ещё 2"]);
  });
});
