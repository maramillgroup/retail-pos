import { prefs } from "../../../app/prefs";
import { LABEL_KINDS, fieldsOf, fitsKind, fitsPaper, kindOf, onlyBarcode, priceMode, printedOn, sheetFor, shiftTitle, type LabelShift } from "./kinds";

describe("виды этикеток (ADR-0025, ADR-0049)", () => {
  it("лист A4: 58×40 и мельче — 21 наклейка 70 × 42,3, 58×60 — 12 наклеек 70 × 67,7", () => {
    expect(sheetFor(kindOf("classic"))).toMatchObject({ cols: 3, rows: 7, w: 70, h: 42.3 });
    expect(sheetFor(kindOf("mini"))).toMatchObject({ cols: 3, rows: 7 });
    expect(sheetFor(kindOf("showcase"))).toMatchObject({ cols: 3, rows: 4, w: 70, h: 67.7, top: 13.1 });
  });

  it("поля: свои для каждого вида, штрихкод всегда, «Название магазина» — одной галочкой для всех", () => {
    expect(fieldsOf(kindOf("classic"), {}, false)).toEqual(["name", "sku", "size", "price", "code"]);
    expect(fieldsOf(kindOf("classic"), { classic: ["name"] }, false)).toEqual(["name", "code"]);
    expect(fieldsOf(kindOf("classic"), { box: ["name"] }, false)).toContain("price");
    expect(fieldsOf(kindOf("classic"), { classic: ["name"] }, true)).toEqual(["shop", "name", "code"]);
  });

  it("поле, которое не помещается, на этикетку не попадает", () => {
    for (const k of LABEL_KINDS) {
      const all = fieldsOf(k, { [k.key]: ["shop", "name", "sku", "factory", "color", "mat", "maker", "season", "size", "price", "range", "place", "code"] }, true);
      expect(all.every((f) => fitsKind(k, f))).toBe(true);
      expect(all).toContain("code");
    }
  });

  it("цена: без поля «Цена» — нет, с акцией — по настройке, у вида «Акция» — всегда с акцией", () => {
    expect(priceMode(kindOf("classic"), ["name", "code"], "sale")).toBe("none");
    expect(priceMode(kindOf("classic"), ["price", "code"], "sale")).toBe("sale");
    expect(priceMode(kindOf("classic"), ["price", "code"], "normal")).toBe("normal");
    expect(priceMode(kindOf("promo"), ["price", "code"], "normal")).toBe("sale");
  });

  it("размер задаёт бумага: на ленту 58 × 40 — только виды 58 × 40", () => {
    expect(fitsPaper(kindOf("classic"), "58x40")).toBe(true);
    expect(fitsPaper(kindOf("showcase"), "58x40")).toBe(false);
    expect(fitsPaper(kindOf("classic"), "a4-21")).toBe(true);
    expect(fitsPaper(kindOf("showcase"), "a4-21")).toBe(false);
    expect(fitsPaper(kindOf("showcase"), "a4-12")).toBe(true);
    // 584: «Мини» на ленте 58 × 40 — «Классика»; ни один вид не подходит — остаётся выбранный.
    expect(printedOn(kindOf("mini"), LABEL_KINDS, "58x40").key).toBe("classic");
    expect(printedOn(kindOf("mini"), LABEL_KINDS, "40x25").key).toBe("mini");
    expect(printedOn(kindOf("mini"), LABEL_KINDS, "100x70").key).toBe("mini");
    // 587
    expect(onlyBarcode(["code"])).toBe(true);
    expect(onlyBarcode(["size", "code"])).toBe(false);
    expect(fitsPaper({ w: 100, h: 70 }, "a4-12")).toBe(false);
  });
});

describe("сдвиг этикетки (замечание 604)", () => {
  it("название — в сторону и с запятой; по умолчанию без сдвига", () => {
    expect([1.5, -1, 0].map((v) => shiftTitle(v as LabelShift))).toEqual(["Вправо на 1,5 мм", "Влево на 1 мм", "Без сдвига"]);
    localStorage.removeItem("retail.label_shift");
    expect(prefs.labelShift()).toBe(0);
    prefs.saveLabelShift(1.5);
    expect(prefs.labelShift()).toBe(1.5);
    localStorage.setItem("retail.label_shift", "9");
    expect(prefs.labelShift()).toBe(0);
    localStorage.removeItem("retail.label_shift");
  });
});
