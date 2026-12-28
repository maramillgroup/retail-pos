import { expect, test } from "vitest";
import { readLink } from "./connectCode";

test("код и магазин читаются только из ссылки подключения", () => {
  expect(readLink("https://shop.test/phone/?s=abc#c=482915")).toEqual({ shop: "abc", code: "482915" });
  for (const other of ["482915", "4870001234567", "https://shop.test/phone/?s=abc", "https://shop.test/phone/#c=482915", "https://shop.test/phone/?s=abc#c=48291"]) expect(readLink(other)).toBeNull();
});
