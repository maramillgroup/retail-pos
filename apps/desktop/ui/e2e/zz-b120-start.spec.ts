import { expect, test } from "@playwright/test";

/** Замечания к b1.19 на Mac: анимации запуска — в полной чёткости экрана. Проверки действиями (ADR-0030). */
test.use({ deviceScaleFactor: 2 });

interface Scene {
  draw: (time: number, gap?: number) => void;
}
interface Scenes {
  make: (cv: HTMLCanvasElement, kind: string, o: object, length: number) => Scene;
}

test("на чётком экране холст — точка в точку, задержки загрузки его не размывают; медленному компьютеру — мельче", async ({ page }) => {
  await page.setViewportSize({ width: 1368, height: 870 });
  await page.goto("/");
  for (const kind of ["particles", "liquid", "ribbon", "flight", "flower", "neon", "curtain", "box", "pulse", "medal"]) {
    const got = await page.evaluate((k) => {
      const scenes = (window as unknown as { retailScenes: Scenes }).retailScenes;
      const run = (gap: (i: number) => number) => {
        const box = document.createElement("div");
        box.className = "boot";
        const cv = document.createElement("canvas");
        cv.className = "boot__scene";
        box.append(cv);
        document.body.append(box);
        const scene = scenes.make(cv, k, { name: "Демо-магазин", logo: null, font: { family: "Inter", weight: 800 } }, 3);
        for (let i = 0; i < 14; i++) scene.draw(i * 0.22, gap(i));
        const width = cv.width;
        box.remove();
        return width;
      };
      // Программа загружается: два кадра из семи задержались, остальные вовремя.
      return { loading: run((i) => (i % 7 < 2 ? 400 : 16)), slow: run(() => 60) };
    }, kind);
    expect(got.loading, kind).toBe(1368 * 2);
    expect(got.slow, kind).toBeLessThan(1368);
  }
});
