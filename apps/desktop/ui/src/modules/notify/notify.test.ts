import { describe, expect, it } from "vitest";
import { objectHref, toItem } from "./notify";

const base = {
  id: "1",
  event: "pos.shift_diff",
  section: "pos",
  level: "error",
  title: "Смена № 4 закрыта с недостачей 12 000 ₸",
  sub: "",
  read: false,
  object_kind: "shift",
  object_id: "0193",
  desktop: false,
  store: "Демо",
};

describe("строка уведомления (ADR-0046)", () => {
  const now = new Date(2026, 11, 20, 19, 0);
  it("сегодня — время, вчера и раньше — дата и время", () => {
    expect(toItem({ ...base, at: new Date(2026, 11, 20, 18, 42).toISOString() }, false, now)).toMatchObject({ group: "Сегодня", time: "18:42", unread: true });
    expect(toItem({ ...base, at: new Date(2026, 11, 19, 10, 14).toISOString() }, false, now)).toMatchObject({ group: "Вчера", time: "19.12, 10:14" });
    expect(toItem({ ...base, at: new Date(2026, 11, 17, 23, 0).toISOString() }, false, now)).toMatchObject({ group: "Ранее", time: "17.12, 23:00" });
  });
  it("магазин — только если магазинов больше одного", () => {
    const at = now.toISOString();
    expect(toItem({ ...base, at }, false, now).store).toBeUndefined();
    expect(toItem({ ...base, at }, true, now).store).toBe("Демо");
  });
  it("смена открывается по своему адресу", () => {
    expect(objectHref(base)).toBe("#/money/shifts/0193");
    expect(objectHref({ object_kind: "product", object_id: "0194" })).toBe("#/stock/products/0194");
    expect(objectHref({ object_kind: "", object_id: null })).toBeNull();
    expect(objectHref({ object_kind: "shift", object_id: null })).toBeNull();
  });
});
