import { describe, expect, it } from "vitest";
import { NEWS_LIMIT, keepRead, newNews, objectHref, tillQueue, toItem } from "./notify";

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
  in_app: true,
  till: true,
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
  it("раздел закрыт для роли — нажатие никуда не ведёт", () => {
    expect(objectHref(base, ["pos", "stock"])).toBeNull();
    expect(objectHref(base, ["pos", "money"])).toBe("#/money/shifts/0193");
    expect(objectHref({ object_kind: "digest", object_id: null }, ["pos"])).toBe("#/notifications");
    expect(objectHref({ object_kind: "inventory", object_id: "0195" })).toBe("#/stock/inventory/0195");
  });
});

describe("очередь уведомлений кассы (ADR-0084)", () => {
  const n = (id: string, p: object = {}) => ({ ...base, at: "2026-12-25T10:00:00Z", id, ...p });
  const ids = (q: { id: string }[]) => q.map((x) => x.id);
  it("заказ — после тех, что гаснут сами; не для кассы — не показывается", () => {
    const order = n("o", { section: "orders" });
    const added = [order, n("a"), n("b", { till: false })];
    expect(ids(tillQueue([], added, added, false))).toEqual(["a", "o"]);
  });
  it("прочитанное в другом месте уходит; неполный список сервера ничего не убирает", () => {
    const queue = [n("a"), n("o", { section: "orders" })];
    expect(ids(tillQueue(queue, [], [queue[1]], false))).toEqual(["o"]);
    expect(ids(tillQueue(queue, [], [], true))).toEqual(["a", "o"]);
  });
});

describe("новые уведомления (замечание 560)", () => {
  const at = (minute: number) => ({ ...base, id: String(minute), at: new Date(2026, 11, 23, 10, minute).toISOString() });
  /** Свежие сверху: минуты от `from` вниз, полный список. */
  const full = (from: number) => Array.from({ length: NEWS_LIMIT }, (_, i) => at(from - i));
  const ids = (list: { id: string }[]) => list.map((n) => n.id);

  it("прочитали одно — старое, вставшее на его место, новым не становится", () => {
    const last = full(50);
    const now = [...last.slice(1), at(30)];
    expect(newNews(now, last, new Set(ids(last)))).toEqual([]);
  });
  it("пришедшее после прошлой проверки — новое; при входе нового нет", () => {
    const last = full(50);
    expect(ids(newNews([at(51), ...last.slice(0, -1)], last, new Set(ids(last))))).toEqual(["51"]);
    expect(newNews(last, null, new Set())).toEqual([]);
  });
  it("список был неполным — всё незнакомое новое, даже с прежним временем (пришло обменом)", () => {
    expect(ids(newNews([at(50), at(10)], [at(50)], new Set(["50"])))).toEqual(["10"]);
  });
});
