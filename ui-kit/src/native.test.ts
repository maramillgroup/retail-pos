import { describe, expect, it } from "vitest";
import { labelPaper, sheetPaper } from "./native";

describe("бумага печати (macOS берёт размер только отсюда)", () => {
  it("лист «Поделиться»: A4 и A5, книжный и альбомный, поля", () => {
    expect(sheetPaper("A4", "portrait", "normal")).toEqual({ widthMm: 210, heightMm: 297, marginsMm: [20, 20, 20, 20] });
    expect(sheetPaper("A4", "landscape", "narrow")).toEqual({ widthMm: 297, heightMm: 210, marginsMm: [10, 10, 10, 10] });
    expect(sheetPaper("A5", "portrait", "binding")).toEqual({ widthMm: 148, heightMm: 210, marginsMm: [20, 10, 20, 30] });
  });
  it("этикетка: страница по размеру, без полей", () => {
    expect(labelPaper(58, 40)).toEqual({ widthMm: 58, heightMm: 40, marginsMm: [0, 0, 0, 0] });
    expect(labelPaper(40, 30)).toEqual({ widthMm: 40, heightMm: 30, marginsMm: [0, 0, 0, 0] });
  });
});
