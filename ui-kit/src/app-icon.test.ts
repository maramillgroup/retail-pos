import { expect, test } from "vitest";
import { icoFile } from "./app-icon";

test("файл ICO: число картинок, размеры, длина и место каждой", () => {
  const f = icoFile([
    { side: 16, png: new Uint8Array([1, 2, 3]) },
    { side: 256, png: new Uint8Array([4, 5]) },
  ]);
  const v = new DataView(f.buffer);
  expect([v.getUint16(0, true), v.getUint16(2, true), v.getUint16(4, true)]).toEqual([0, 1, 2]);
  expect([f[6], f[7], f[22], f[23]]).toEqual([16, 16, 0, 0]);
  expect([v.getUint32(14, true), v.getUint32(18, true)]).toEqual([3, 38]);
  expect([v.getUint32(30, true), v.getUint32(34, true)]).toEqual([2, 41]);
  expect([...f.slice(38)]).toEqual([1, 2, 3, 4, 5]);
});
