import { pinField, validateNewPin } from "./ChangePin";
import { defaultMenuMode, detectPlatform, effectiveMenuMode, nextMenuMode } from "./prefs";
import { isPlaceLabel, isPlaceQuery, placeOfLabel, scanOpensCard } from "./scan";
import { defaultSection, sectionFromHash } from "./sections";

describe("меню (8.1, 8.5)", () => {
  it("режимы по кругу: полное → значки → скрытое → полное", () => {
    expect(nextMenuMode("full")).toBe("icons");
    expect(nextMenuMode("icons")).toBe("hidden");
    expect(nextMenuMode("hidden")).toBe("full");
  });
  it("на окне уже 1100 px по умолчанию — значки", () => {
    expect(defaultMenuMode(1440)).toBe("full");
    expect(defaultMenuMode(960)).toBe("icons");
  });
});

describe("разделы", () => {
  it("недоступный роли раздел не открывается по адресу", () => {
    expect(sectionFromHash("#/money", ["home", "stock"])).toBeNull();
    expect(sectionFromHash("#/stock", ["home", "stock"])).toBe("stock");
    expect(sectionFromHash("#/pos?order=1", ["home", "pos"])).toBe("pos");
  });
  it("после входа — Главная, иначе первый раздел кроме кассы", () => {
    expect(defaultSection(["pos", "home", "sales"])).toBe("home");
    expect(defaultSection(["pos", "sales"])).toBe("sales");
    expect(defaultSection([])).toBeNull();
  });
});

describe("смена PIN", () => {
  it("проверки до отправки", () => {
    expect(validateNewPin("12", "4821", "4821")).toMatch(/текущий/);
    expect(validateNewPin("5937", "482", "482")).toMatch(/ровно 4/);
    expect(validateNewPin("5937", "4821", "4822")).toMatch(/не совпадают/);
    expect(validateNewPin("4821", "4821", "4821")).toMatch(/совпадает с текущим/);
    expect(validateNewPin("5937", "4821", "4821")).toBeNull();
    expect([pinField("12", "4821", "4821"), pinField("5937", "482", "482"), pinField("5937", "4821", "4822"), pinField("4821", "4821", "4821")]).toEqual([
      "current",
      "next",
      "repeat",
      "next",
    ]);
  });
});

it("платформа компьютера", () => {
  expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macos");
  expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
});

describe("скан штрихкода открывает карточку товара (ADR-0027 п. 6)", () => {
  it("везде, кроме кассы и документов склада; бейдж — не товар", () => {
    expect(scanOpensCard("#/stock", "2000000000015")).toBe(true);
    expect(scanOpensCard("#/stock/products", "2000000000015")).toBe(true);
    expect(scanOpensCard("#/stock/places", "2000000000015")).toBe(true);
    expect(scanOpensCard("#/home", "2000000000015")).toBe(true);
    expect(scanOpensCard("#/stock/receipts", "2000000000015")).toBe(true);
    expect(scanOpensCard("#/stock/receipts/abc", "2000000000015")).toBe(false);
    expect(scanOpensCard("#/stock/writeoffs/abc", "2000000000015")).toBe(false);
    expect(scanOpensCard("#/stock/revaluations/abc", "2000000000015")).toBe(false);
    expect(scanOpensCard("#/stock/inventory/abc", "2000000000015")).toBe(false);
    // Заказ собирают сканом (замечание 811); список заказов — как все.
    expect(scanOpensCard("#/sales/orders/abc", "2000000000015")).toBe(false);
    expect(scanOpensCard("#/sales/orders", "2000000000015")).toBe(true);
    expect(scanOpensCard("#/pos", "2000000000015")).toBe(false);
    expect(scanOpensCard("#/stock/products", "B1234567890A")).toBe(false);
    expect(["LA2", "LA1-1", "ДФ1-1", "2000000000015", "LAB-1", "A1-1"].map(isPlaceLabel)).toEqual([true, true, true, false, false, false]);
    // 515: в поле поиска мест — код места, а не «ДФ1-1»; чужой код — как есть.
    expect(["LA1-1", "ДФ1-1", "la2", "A1-1"].map(placeOfLabel)).toEqual(["A1-1", "A1-1", "A2", "A1-1"]);
    // 821: место в поиске товара — кодом или меткой.
    expect(["A1-1", "А2", "ДФ1-1", "BT-001", "туфли", "37"].map(isPlaceQuery)).toEqual([true, true, true, false, false, false]);
  });
});

describe("меню на узком окне (ТЗ 8.5, замечание 12)", () => {
  it("уже 1100 px — не шире значков, уже 760 px — скрыто, даже если выбрано «полное»", () => {
    expect(defaultMenuMode(700)).toBe("hidden");
    expect(effectiveMenuMode("full", 1440)).toBe("full");
    expect(effectiveMenuMode("full", 890)).toBe("icons");
    expect(effectiveMenuMode("hidden", 890)).toBe("hidden");
    expect(effectiveMenuMode("full", 640)).toBe("hidden");
  });
});
