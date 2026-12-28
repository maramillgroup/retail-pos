import { expect, test } from "vitest";
import { freeTop } from "./toasts";

// Замечание 1114: сообщение высотой 40 на экране 0–800.
const screen = { top: 0, bottom: 800 };

test("свободный низ — сообщение внизу", () => {
  expect(freeTop(40, screen, [{ top: 0, bottom: 60 }])).toBe(752);
});
test("кнопка внизу — сообщение над ней", () => {
  expect(freeTop(40, screen, [{ top: 730, bottom: 780 }])).toBe(682);
});
test("между полем и кнопкой мало места — выше поля", () => {
  expect(freeTop(40, screen, [{ top: 730, bottom: 780 }, { top: 640, bottom: 690 }])).toBe(592);
});
test("места нет — у верхнего края", () => {
  expect(freeTop(40, screen, [{ top: 0, bottom: 800 }])).toBe(8);
});
