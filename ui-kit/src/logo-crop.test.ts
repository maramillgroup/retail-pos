import { describe, expect, it } from "vitest";
import { firstCrop, fitCrop, packCrop, unpackCrop, zoomCrop, zoomLevel, zoomTo } from "./logo-crop";

const square = { width: 500, height: 500 };
const wide = { width: 1200, height: 300 };

describe("кадр логотипа", () => {
  it("квадратная картинка закрывает круг, вытянутая входит в него целиком", () => {
    expect(firstCrop(square, "#ffffff").scale).toBe(1);
    const c = firstCrop(wide, "#ffffff");
    // Угол картинки — на границе круга: половина диагонали равна половине стороны кадра.
    expect(Math.hypot(c.scale, c.scale / 4)).toBeCloseTo(1);
  });

  it("край большой картинки не заходит в круг", () => {
    const c = fitCrop({ scale: 2, x: 3, y: -3, background: "#ffffff" }, square);
    expect([c.x, c.y]).toEqual([0.5, -0.5]);
  });

  it("масштаб — вокруг середины круга и в пределах", () => {
    const c = zoomCrop({ scale: 2, x: 0.2, y: 0, background: "#ffffff" }, 1.5, square);
    expect(c.scale).toBeCloseTo(3);
    expect(c.x).toBeCloseTo(0.3);
    expect(zoomCrop(c, 1000, square).scale).toBe(5);
    expect(zoomLevel(zoomTo(c, 40, square), square)).toBe(40);
  });

  it("на сервер и обратно — тот же кадр", () => {
    const c = { scale: 1.25, x: -0.0312, y: 0.5, background: "#2f6b5e" };
    expect(packCrop(c)).toEqual({ scale: 12_500, x: -312, y: 5000, background: "#2f6b5e" });
    expect(unpackCrop(packCrop(c))).toEqual(c);
  });
});
