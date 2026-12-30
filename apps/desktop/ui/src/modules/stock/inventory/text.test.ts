import type { InventoryLine, InventoryView } from "../../../api/client";
import type { Units } from "../kinds";
import { exactPlace, findPlaces } from "./PlacePicker";
import { countNote, countTime, diffText, goodsName, metaText, rowStatus, signedMoney, signedQty, sizePair, turnText } from "./text";

const units: Units = new Map([["pair", { code: "pair", name_short: "пар", plural_forms: ["пара", "пары", "пар"] } as never]]);
const line = (sku: string, qty: number, size = "38"): InventoryLine => ({ sku_id: sku, product_id: "p", name: "Ботильоны", article: "1", size_label: size, unit_code: "pair", qty, manual: false });
const view = (p: Partial<InventoryView>): InventoryView => ({
  id: "i",
  decides: true,
  number: 8,
  kind: "partial",
  status: "counting",
  created_at: "2026-11-24T14:10:00Z",
  started_at: null,
  finished_at: null,
  posted_at: null,
  author: "Дана",
  elsewhere: null,
  others: [],
  places_text: "",
  places: [],
  places_done: 0,
  places_total: 0,
  handovers: [],
  qty: [],
  counter: { id: "u", name: "Айгерим" },
  current: null,
  review: null,
  writeoffs: [],
  reviews_open: 0,
  reviews_due: null,
  ...p,
});
const at = (id: string, lines: InventoryLine[], last: string | null = null) => ({
  location_id: id,
  also_in: null, location_code: id,
  lines,
  qty: lines.length ? [{ unit_code: "pair", qty: lines.reduce((a, l) => a + l.qty, 0) }] : [],
  last_sku: last,
});

describe("тексты инвентаризации (ADR-0052)", () => {
  it("суммы и количества — со знаком, без права на закуп — «—»", () => {
    expect(signedMoney(-1_050_000)).toMatch(/^−10.500.₸$/);
    expect(signedMoney(950_000)).toMatch(/^\+9.500.₸$/);
    expect(signedMoney(0)).toMatch(/^0.₸$/);
    expect(signedMoney(null)).toBe("—");
    expect([signedQty(-1), signedQty(2), signedQty(0)]).toEqual(["−1", "+2", "0"]);
  });

  it("смена сотрудника: кто с какого по какое время считал; количество — только если сервер его отдал", () => {
    const pairs = [{ unit_code: "pair", qty: 4 }];
    const day = (h: number, m: number, d = 24) => new Date(2026, 11, d, h, m).toISOString();
    const t = { name: "Айгерим К.", from: day(10, 5), to: day(10, 20), released: true, released_by: "Дарья С.", qty: pairs };
    expect(turnText(units, t)).toBe("Айгерим К.: с 24.12.2026, 10:05 по 10:20 · посчитано 4 пары · не вошло в итог, место освобождено: Дарья С.");
    expect(turnText(units, { ...t, to: day(9, 0, 25), released: false, released_by: null, qty: null })).toBe("Айгерим К.: с 24.12.2026, 10:05 по 25.12.2026, 09:00");
    expect(turnText(units, { ...t, to: null, released: false, released_by: null, qty: [] })).toBe("Айгерим К.: считает с 24.12.2026, 10:05");
  });

  it("пересортица — «37 ↔ 38»; товар без размера — только название", () => {
    expect(sizePair("37", "38")).toBe("37 ↔ 38");
    expect(sizePair("37", null)).toBe("37");
    expect(goodsName({ name: "Крем", size_label: null })).toBe("Крем");
  });

  it("статус: у идущего счёта — сколько мест готово", () => {
    expect(rowStatus({ status: "counting", places_done: 2, places_total: 4, reviews_open: 0 })).toBe("Идёт счёт · 2 из 4");
    expect(rowStatus({ status: "counting", places_done: 0, places_total: 0, reviews_open: 0 })).toBe("Идёт счёт");
    expect(rowStatus({ status: "posted", places_done: 4, places_total: 4, reviews_open: 0 })).toBe("Проведена");
    expect(rowStatus({ status: "posted", places_done: 4, places_total: 4, reviews_open: 3 })).toBe("На проверке · 3");
  });

  it("итог отклонённой строки — «Отклонена», а не вид расхождения", () => {
    expect(diffText({ kind: "regrade", rejected: false })).toBe("Пересортица");
    expect(diffText({ kind: "regrade", rejected: true })).toBe("Отклонена");
  });

  it("сколько шёл счёт", () => {
    expect(countTime("2026-11-24T10:05:00Z", "2026-11-24T10:48:00Z")).toBe("43 минуты");
    expect(countTime("2026-11-24T10:05:00Z", "2026-11-24T12:10:00Z")).toBe("2 ч 5 мин");
    expect(countTime(null, "2026-11-24T12:10:00Z")).toBe("");
  });

  it("строка под заголовком", () => {
    expect(metaText(view({ kind: "full" }))).toBe("Полная · весь склад");
    expect(metaText(view({}))).toBe("Частичная · места — по результатам подсчёта");
    expect(metaText(view({ status: "posted", places_text: "C1–C4", started_at: "2026-11-17T05:05:00Z", finished_at: "2026-11-17T05:48:00Z" }))).toMatch(
      /^Частичная · места C1–C4 · \d\d\.11\.2026, \d\d:\d\d–\d\d:\d\d · только просмотр$/,
    );
    // На бумаге «только просмотр» не пишется (замечание 538).
    expect(metaText(view({ status: "posted", places_text: "C1" }), true)).toBe("Частичная · места C1");
  });

  it("сообщения счёта: бейдж, место, скан, вручную, «Место готово»", () => {
    const start = view({ counter: null });
    const who = view({});
    expect(countNote(units, start, who)).toBe("Айгерим, теперь отсканируйте метку места");
    const open = view({ current: at("A2", []) });
    expect(countNote(units, who, open)).toBe("Место A2 — сканируйте товары на нём");
    const one = view({ current: at("A2", [line("s", 1)], "s") });
    expect(countNote(units, open, one)).toBe("+1 · Ботильоны · 38");
    const four = view({ current: at("A2", [line("s", 4)], "s") });
    expect(countNote(units, one, four)).toBe("+3 · Ботильоны · 38");
    expect(countNote(units, four, view({ places_done: 1, places_total: 1 }))).toBe("Место A2 готово · 4 пары. Отсканируйте метку следующего места");
    expect(countNote(units, open, view({ kind: "full", places_done: 2, places_total: 2 }))).toBe("Место A2 готово · пусто. Все места посчитаны");
    const done = view({ places: [{ location_id: "A2", code: "A2", state: "done", qty: [], by: "Дана", by_id: "u" }] });
    expect(countNote(units, done, open)).toBe("Место A2 считается заново — прошлый счёт заменится");
  });
});

describe("выбор места из списка (450)", () => {
  const place = (code: string) => ({ id: code, code, label_code: `L${code}`, disabled: false }) as never;
  const all = [place("A1-1"), place("A1-2"), place("B1")];
  const codes = (q: string) => findPlaces(all, q).map((p) => p.code);
  it("код, метка и русская раскладка", () => {
    expect(codes("")).toEqual(["A1-1", "A1-2", "B1"]);
    expect(codes("a1")).toEqual(["A1-1", "A1-2"]);
    expect(codes("LA1-2")).toEqual(["A1-2"]);
    expect(codes("дф1-2")).toEqual(["A1-2"]);
    expect(codes("Z9")).toEqual([]);
  });
  it("Enter: точный код или метка, иначе — единственное найденное", () => {
    expect(exactPlace([...all, place("A1-10")], "A1-1")?.code).toBe("A1-1");
    expect(exactPlace(all, "ДФ1-2")?.code).toBe("A1-2");
    expect(exactPlace(all, "b")?.code).toBe("B1");
    expect(exactPlace(all, "a1")).toBeUndefined();
  });
});
