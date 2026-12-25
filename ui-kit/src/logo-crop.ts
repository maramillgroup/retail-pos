/** Кадр логотипа (ADR-0089): размеры и сдвиг — в долях стороны кадра, середина круга — (0; 0). */
export interface LogoCrop {
  /** Ширина картинки. */
  scale: number;
  x: number;
  y: number;
  /** Фон круга, `#rrggbb`. */
  background: string;
}

export interface ImageSize {
  width: number;
  height: number;
}

const ratio = (i: ImageSize) => i.height / i.width;

/** Картинка закрывает весь круг. */
export const fillScale = (i: ImageSize) => Math.max(1, 1 / ratio(i));
/** Картинка вся внутри круга вместе с углами. */
export const wholeScale = (i: ImageSize) => 1 / Math.hypot(1, ratio(i));
const minScale = (i: ImageSize) => wholeScale(i) * 0.8;
const maxScale = (i: ImageSize) => fillScale(i) * 5;

const within = (v: number, max: number) => Math.min(max, Math.max(-max, v));

/** Масштаб — в пределах; картинка не уходит из круга: край большой не заходит внутрь, маленькая остаётся в кадре. */
export function fitCrop(c: LogoCrop, i: ImageSize): LogoCrop {
  const scale = Math.min(maxScale(i), Math.max(minScale(i), c.scale));
  return { ...c, scale, x: within(c.x, Math.abs(scale - 1) / 2), y: within(c.y, Math.abs(scale * ratio(i) - 1) / 2) };
}

/** Увеличить или уменьшить относительно середины круга. */
export function zoomCrop(c: LogoCrop, by: number, i: ImageSize): LogoCrop {
  const { scale } = fitCrop({ ...c, scale: c.scale * by }, i);
  const k = scale / c.scale;
  return fitCrop({ ...c, scale, x: c.x * k, y: c.y * k }, i);
}

/** Положение бегунка масштаба, 0–100. */
export const zoomLevel = (c: LogoCrop, i: ImageSize) => Math.round((100 * Math.log(c.scale / minScale(i))) / Math.log(maxScale(i) / minScale(i)));
export const zoomTo = (c: LogoCrop, level: number, i: ImageSize) => zoomCrop(c, (minScale(i) * (maxScale(i) / minScale(i)) ** (level / 100)) / c.scale, i);

/** Первый кадр: почти квадратная картинка закрывает круг, вытянутая видна целиком. */
export function firstCrop(i: ImageSize, background: string): LogoCrop {
  const long = Math.max(ratio(i), 1 / ratio(i)) > 1.2;
  return { scale: long ? wholeScale(i) : fillScale(i), x: 0, y: 0, background };
}

const E4 = 10_000;
/** Сервер хранит кадр в целых десятитысячных. */
export const packCrop = (c: LogoCrop) => ({ scale: Math.round(c.scale * E4), x: Math.round(c.x * E4), y: Math.round(c.y * E4), background: c.background });
export const unpackCrop = (c: LogoCrop): LogoCrop => ({ scale: c.scale / E4, x: c.x / E4, y: c.y / E4, background: c.background });
