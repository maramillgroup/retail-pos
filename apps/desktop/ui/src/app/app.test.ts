import { validateNewPin } from "./ChangePin";
import { defaultMenuMode, detectPlatform, nextMenuMode } from "./prefs";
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
  });
  it("после входа — Главная, иначе первый раздел кроме РМК", () => {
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
  });
});

it("платформа компьютера", () => {
  expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("macos");
  expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
});
