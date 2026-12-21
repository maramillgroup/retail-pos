import { describe, expect, it } from "vitest";
import { allEventText } from "./ProductCard";

const base = { kind: "writeoff", title: "Списание · Брак", document: "Списание № 1", old_price: null, new_price: null, comment: null };

describe("история товара (замечание 22)", () => {
  it("документ с причиной — «Списание № 1 · Брак»", () => {
    expect(allEventText(base)).toBe("Списание № 1 · Брак");
    expect(allEventText({ ...base, kind: "receipt", title: "Приход", document: "Приход № 4" })).toBe("Приход № 4");
  });
});
