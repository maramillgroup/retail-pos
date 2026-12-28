import { loadImage } from "./logo";
import { saveAppIcon } from "./native";

/**
 * Значок программы — логотип магазина (ADR-0089, п. 8). Логотип — квадрат с фоном до углов, поэтому занимает значок
 * целиком. Mac: скруглённый квадрат с полями, как у других программ, PNG. Windows: на всю площадь, ICO со всеми
 * размерами — каждый уменьшен отдельно, иначе на панели задач он мутный.
 */
const MAC = { side: 1024, inset: 100, radius: 185 };
const WINDOWS = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const WINDOWS_RADIUS = 0.22;

function draw(img: HTMLImageElement, side: number, inset: number, radius: number): Promise<Uint8Array> {
  const c = document.createElement("canvas");
  c.width = c.height = side;
  const g = c.getContext("2d");
  if (!g) throw new Error("canvas");
  const box = side - inset * 2;
  g.beginPath();
  g.roundRect(inset, inset, box, box, radius);
  g.clip();
  g.imageSmoothingQuality = "high";
  g.drawImage(img, inset, inset, box, box);
  return new Promise((ok, fail) => {
    c.toBlob((b) => (b ? void b.arrayBuffer().then((a) => ok(new Uint8Array(a)), fail) : fail(new Error("canvas"))), "image/png");
  });
}

/** Файл ICO из готовых PNG: заголовок, по 16 байт на картинку, затем сами картинки. */
export function icoFile(images: { side: number; png: Uint8Array }[]): Uint8Array {
  let at = 6 + images.length * 16;
  const file = new Uint8Array(at + images.reduce((n, i) => n + i.png.length, 0));
  const v = new DataView(file.buffer);
  v.setUint16(2, 1, true);
  v.setUint16(4, images.length, true);
  images.forEach(({ side, png }, i) => {
    const e = 6 + i * 16;
    // 256 записывается нулём.
    v.setUint8(e, side % 256);
    v.setUint8(e + 1, side % 256);
    v.setUint16(e + 4, 1, true);
    v.setUint16(e + 6, 32, true);
    v.setUint32(e + 8, png.length, true);
    v.setUint32(e + 12, at, true);
    file.set(png, at);
    at += png.length;
  });
  return file;
}

/** Поставить значком программы логотип магазина; `null` — вернуть общий значок. `false` — не получилось. */
export async function setAppIcon(logo: string | null): Promise<boolean> {
  if (!logo) return saveAppIcon(new Uint8Array());
  try {
    const img = await loadImage(logo);
    if (navigator.platform.startsWith("Mac")) return await saveAppIcon(await draw(img, MAC.side, MAC.inset, MAC.radius));
    const images = await Promise.all(WINDOWS.map(async (side) => ({ side, png: await draw(img, side, 0, side * WINDOWS_RADIUS) })));
    return await saveAppIcon(icoFile(images));
  } catch {
    return false;
  }
}
