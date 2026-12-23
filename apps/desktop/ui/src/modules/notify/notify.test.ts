import { describe, expect, it } from "vitest";
import { keepRead, objectHref, toItem } from "./notify";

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
  it("398: без объекта — без «›»", () => {
    const at = now.toISOString();
    expect(toItem({ ...base, at }, false, now).opens).toBe(true);
    expect(toItem({ ...base, at, object_kind: "", object_id: null }, false, now).opens).toBe(false);
  });
  it("398: нажатое остаётся в списке прочитанным на своём месте, остальное прочитанное уходит", () => {
    const n = (id: string, at: string) => ({ ...base, id, at });
    const shown = [n("4", "2026-12-20T10:00:00Z"), n("3", "2026-12-20T09:00:00Z"), n("2", "2026-12-20T09:00:00Z"), n("1", "2026-12-20T08:00:00Z")];
    const fresh = [shown[0], shown[2]];
    expect(keepRead(fresh, shown, new Set(["3"])).map((x) => [x.id, x.read])).toEqual([["4", false], ["3", true], ["2", false]]);
    expect(keepRead(fresh, shown, new Set())).toBe(fresh);
  });
});
