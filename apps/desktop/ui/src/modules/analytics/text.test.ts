import { describe, expect, it } from "vitest";
import type { Span } from "../../api/client";
import { bars, change, comparedText, eventRow, grossText, homeTitle } from "./text";

const plain = (t: string | undefined) => t?.replace(/\u00a0/g, " ");
const span = (o: Partial<Span>): Span => ({ from: "2026-11-20", to: "2026-11-20", before_from: "2026-11-13", before_to: "2026-11-13", until: "15:30", ...o });

describe("«Главная» и «Аналитика» — тексты (макеты Main, Analytics)", () => {
  it("изменение: проценты, а без прошлых продаж — сумма; рост возвратов — к худшему", () => {
    const m = (value: number, delta: number | null, change_bp: number | null = null) => ({ value, delta, change_bp });
    expect(change(m(18_450_000, 1_980_000, 1_202), "percent")).toMatchObject({ tone: "good" });
    expect(plain(change(m(18_450_000, 1_980_000, 1_200), "percent")?.text)).toBe("▲ 12 %");
    expect(plain(change(m(500_000, 500_000), "percent")?.text)).toBe("▲ 5 000 ₸");
    expect(change(m(300, 80), "points", true)).toEqual({ text: "▲ 0,8 п. п.", tone: "bad" });
    expect(change(m(8, 0), "count")).toEqual({ text: "без изменений" });
    expect(change(m(8, null), "count")).toBeUndefined();
  });

  it("заголовок «Главной»: день недели, неделя и месяц", () => {
    expect(homeTitle(span({}), "day")).toBe("Пятница, 20 ноября · сравнение с прошлой пятницей до 15:30");
    expect(homeTitle(span({ from: "2026-11-16" }), "week")).toBe("16 ноября – 20 ноября · сравнение с прошлой неделей до 15:30");
    expect(homeTitle(span({ from: "2026-11-01", until: null }), "month")).toBe("1 ноября – 20 ноября · сравнение с теми же днями прошлого месяца");
  });

  it("период отчёта — с датами сравнения и без него", () => {
    expect(comparedText(span({}))).toBe("20.11.2026 · сравнение с 13.11.2026 до 15:30");
    expect(comparedText(span({ from: "2026-11-01", before_from: null, before_to: null }))).toBe("01.11.2026 – 20.11.2026");
  });

  it("столбики: в длинном месяце подписан каждый седьмой день, текущий выделен", () => {
    const points = Array.from({ length: 20 }, (_, i) => ({ key: `2026-11-${String(i + 1).padStart(2, "0")}`, value: 100, before: 50, current: i === 19 }));
    const b = bars("day", points, true);
    expect(b.map((x) => x.label).filter(Boolean)).toEqual(["1", "8", "15"]);
    expect(b.filter((x) => x.strong).map((x) => x.key)).toEqual(["2026-11-20"]);
    expect(plain(b[0].text)).toBe("01.11.2026 — 1 ₸, в прошлом периоде 0,50 ₸");
  });

  it("событие ведёт в свой документ", () => {
    const e = { at: "2026-11-20T10:00:00Z", id: "x", number: 415, who: "Дана", amount: -1_900_000, qty: 1, note: null };
    expect(eventRow({ ...e, kind: "return" })).toMatchObject({ title: "Возврат № 415\u2011В", sub: "Дана · 1 товар", negative: true, href: "#/sales/checks/x" });
    // Чек второго компьютера (вопрос 127): «2‑48», а не 2000048.
    expect(eventRow({ ...e, kind: "sale", number: 2_000_048 }).title).toContain("2\u201148");
    expect(eventRow({ ...e, kind: "receipt", amount: null, note: "Обувь-Опт" })).toMatchObject({ title: "Проведено: Приёмка № 415", sub: "Дана · Обувь-Опт", href: "#/stock/receipts/x" });
  });

  it("продан только товар без закупочной цены — прибыль не известна (замечание 713)", () => {
    const p = { gross: { value: 0, before: null, delta: null, change_bp: null }, margin: null, without_cost: 2_400_000 };
    expect(grossText(p)).toBe("—");
    expect(plain(grossText({ ...p, without_cost: 0 }))).toBe("0 ₸");
    expect(plain(grossText({ ...p, gross: { ...p.gross, value: -1_200_000 } }))).toBe("−12 000 ₸");
  });
});
