/**
 * Набор телефонов для проверки вида (ADR-0099). Размеры — в точках CSS на весь экран: программа открыта со значка,
 * без полос браузера. `safe` — вырез и нижняя полоса: сверху, справа, снизу, слева.
 */
export interface Device {
  id: string;
  /** Какие телефоны это представляет. */
  name: string;
  width: number;
  height: number;
  safe?: [number, number, number, number];
  /** Системный размер шрифта Android: WebView увеличивает надписи, а не экран. */
  font?: number;
  /** Открыта клавиатура: столько точек снизу она закрывает. */
  keyboard?: number;
  only?: "android" | "iphone";
}

export const DEVICES: Device[] = [
  { id: "iphone-320", name: "iPhone SE 2–3, 12–13 mini с «Увеличенным» экраном", width: 320, height: 568, only: "iphone" },
  { id: "iphone-375", name: "iPhone 8, SE 2–3", width: 375, height: 667, safe: [20, 0, 0, 0], only: "iphone" },
  { id: "iphone-mini", name: "iPhone X, 12–13 mini", width: 375, height: 812, safe: [50, 0, 34, 0], only: "iphone" },
  { id: "iphone-393", name: "iPhone 14 Pro – 16", width: 393, height: 852, safe: [59, 0, 34, 0], only: "iphone" },
  { id: "iphone-max", name: "iPhone 16–17 Pro Max", width: 440, height: 956, safe: [62, 0, 34, 0], only: "iphone" },
  { id: "iphone-land", name: "iPhone 14 Pro – 16, на боку", width: 852, height: 393, safe: [0, 59, 21, 59], only: "iphone" },
  { id: "android-320", name: "Android с крупным масштабом экрана", width: 320, height: 640, only: "android" },
  { id: "oppo-a17", name: "OPPO A17 (телефон владельца)", width: 360, height: 780, only: "android" },
  { id: "oppo-a17-font", name: "OPPO A17, шрифт системы 130 %", width: 360, height: 780, font: 1.3, only: "android" },
  { id: "android-412", name: "Pixel 7–9, Galaxy S Ultra, Android 15 от края до края", width: 412, height: 915, safe: [36, 0, 24, 0], only: "android" },
  { id: "android-land", name: "OPPO A17, на боку", width: 780, height: 360, only: "android" },
  { id: "android-fold", name: "Раскладной, открыт", width: 674, height: 841, only: "android" },
];

export const THEMES = ["classic", "sea", "caramel", "lilac", "forest", "rose", "graphite", "dusk", "midnight"];
