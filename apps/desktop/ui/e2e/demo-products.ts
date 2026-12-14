import type { Page } from "@playwright/test";
import { call, type Json } from "./demo-writeoffs";
import type { Seed } from "./seed";

/**
 * Демо-товары для экрана «Товары» (макет Products, ADR-0026) — через API сервера, вдобавок к товарам сценария,
 * чтобы набралось около 60 и была вторая страница. Все случаи макета и ADR-0026:
 * - приходы 100, 65 и 35 дней назад и сегодня — «Без продаж 90+ / 60+ / 30+»;
 * - часть размеров списана — зачёркнутые размеры; товары с 1–2 парами — «Заканчивается»; три товара списаны целиком —
 *   «Нет в наличии»;
 * - разные типы, сезоны, поставщики и цены; у одного товара размеры на разных местах (A1 и A2) — столбец «Место».
 */

const PIN = "4821";
const TYPES = ["Ботильоны", "Туфли", "Сапоги", "Кроссовки", "Мокасины", "Полусапоги", "Босоножки", "Лоферы"];
const COLORS = ["чёрные", "беж.", "коричн.", "белые", "серые", "бордо", "синие", "золото"];
const MATERIALS = ["замша", "кожа", "лак", "текстиль", "нубук"];
const SEASONS = ["demi", "summer", "winter", "demi", "all"];

export interface DemoProducts {
  /** Товар с размерами на разных местах: «Лоферы нубук, синие» — 37 на A1, 38 на A2. */
  twoPlaces: string;
  /** Товары, списанные целиком (нет в наличии). */
  soldOut: string[];
  /** Артикулы товаров из прихода 100 дней назад — «Без продаж 90+». */
  idle90: string[];
}

export async function addDemoProducts(page: Page, seed: Seed): Promise<DemoProducts> {
  const req = page.request;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  if (!device) throw new Error("нет токена компьютера");
  const login = async (who: string, ownPin: string) => {
    const badge = async () => await call(req, "POST", "/auth/login/badge", { device }, { code: seed.users[who].badge });
    const r = await badge();
    if (!r.must_change_pin) return r.session_token as string;
    await call(req, "POST", "/auth/pin/change", { session: r.session_token as string }, { current_pin: seed.users[who].pin, new_pin: ownPin });
    return (await badge()).session_token as string;
  };
  const daria = await login("Дарья", PIN);
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

  const refs = await call(req, "GET", "/catalog/references", { session: daria });
  const shoes = (refs.categories as Json[]).find((c) => c.name === "Обувь")?.id as string;
  const scale = (refs.size_scales as Json[]).find((s) => s.name === "Обувь RU") as Json;
  const size = (label: string) => (scale.values as Json[]).find((v) => v.label === label)?.id as string;
  const reason = (refs.reasons as Json[]).find((r) => r.operation === "writeoff")?.id as string;
  const suppliers = ((await call(req, "GET", "/catalog/suppliers", { session: daria })) as unknown as Json[]).map((s) => s.id as string);
  const places = ((await call(req, "GET", "/stock/places", { session: daria })).rows as Json[]).map((r) => r.place as Json).filter((p) => !p.disabled);
  const placeId = (code: string) => (places.find((p) => p.code === code)?.id as string | undefined) ?? null;

  type Good = { name: string; article: string; type: string; season: string; price: number; sizes: [string, number][]; place: string | null };
  const goods: Good[] = [];
  for (let i = 0; i < 52; i++) {
    const type = TYPES[i % TYPES.length];
    const name = `${type} ${MATERIALS[i % MATERIALS.length]}, ${COLORS[(i * 3 + Math.floor(i / 8)) % COLORS.length]}`;
    const first = 36 + (i % 3);
    const count = 2 + (i % 4);
    const sizes: [string, number][] = Array.from({ length: count }, (_, k) => [String(first + k), 1 + ((i + k) % 3)]);
    goods.push({ name, article: String(4100 + i), type, season: SEASONS[i % SEASONS.length], price: (12 + (i % 9) * 3) * 100_000, sizes, place: i % 2 ? "A1" : "A2" });
  }
  // Лоферы на двух местах: 37 и 38 приходят на A1, затем 38 списывается и снова приходит на A2.
  goods.push({ name: "Лоферы нубук, синие", article: "4190", type: "Лоферы", season: "demi", price: 2_300_000, sizes: [["37", 1], ["38", 1]], place: "A1" });

  const lines: Record<string, Record<string, string>> = {};
  const receipt = async (date: string, supplier: string, list: Good[]) => {
    let doc = await call(req, "POST", "/stock/receipts", { session: daria }, { doc_date: date, supplier_id: supplier, lines: [] });
    const id = doc.id as string;
    for (const g of list) {
      doc = await call(req, "POST", `/stock/receipts/${id}/products`, { session: daria }, {
        version: doc.version,
        name: g.name,
        article: g.article,
        category_id: shoes,
        type_name: g.type,
        gender: "female",
        season: g.season,
        color: null,
        material: null,
        brand: null,
        country: null,
        description: null,
        attributes: [],
        photo_file_ids: [],
        unit_cost: Math.round(g.price / 2),
        sale_price: g.price,
        location_id: g.place ? placeId(g.place) : null,
        sizes: g.sizes.map(([l, qty]) => ({ size_value_id: size(l), qty, factory_barcode: null, ntin: null, gtin: null })),
      });
    }
    await call(req, "POST", `/stock/receipts/${id}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
    for (const l of (await call(req, "GET", `/stock/documents/${id}`, { session: daria })).lines as Json[]) {
      (lines[l.name as string] ??= {})[l.size_label as string] = l.sku_id as string;
    }
  };
  await receipt(day(100), suppliers[0], goods.slice(0, 12));
  await receipt(day(65), suppliers[1 % suppliers.length], goods.slice(12, 24));
  await receipt(day(35), suppliers[0], goods.slice(24, 36));
  await receipt(day(0), suppliers[1 % suppliers.length], goods.slice(36));

  const writeoff = async (list: [string, string, number][]) => {
    const w = await call(req, "POST", "/stock/writeoffs", { session: daria }, {
      doc_date: day(0),
      lines: list.map(([name, label, qty]) => ({ sku_id: lines[name][label], qty, reason_id: reason, reason_text: null, comment: null, photo_file_ids: [] })),
    });
    await call(req, "POST", `/stock/writeoffs/${w.id}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
  };
  // Зачёркнутые размеры: у шести товаров первый размер списан целиком.
  const partial = [1, 5, 9, 14, 20, 27].map((i) => goods[i]);
  await writeoff(partial.map((g) => [g.name, g.sizes[0][0], g.sizes[0][1]]));
  // Нет в наличии: три товара списаны целиком.
  const soldOut = [3, 17, 30].map((i) => goods[i]);
  await writeoff(soldOut.flatMap((g) => g.sizes.map(([l, q]): [string, string, number] => [g.name, l, q])));
  // Лоферы: 38 — на A2.
  const loafers = goods[goods.length - 1];
  await writeoff([[loafers.name, "38", 1]]);
  const again = await call(req, "POST", "/stock/receipts", { session: daria }, {
    doc_date: day(0),
    supplier_id: suppliers[0],
    lines: [{ sku_id: lines[loafers.name]["38"], qty: 1, unit_cost: 1_150_000, sale_price: loafers.price, location_id: placeId("A2") }],
  });
  await call(req, "POST", `/stock/receipts/${again.id}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });

  return { twoPlaces: loafers.name, soldOut: soldOut.map((g) => g.name), idle90: goods.slice(0, 12).map((g) => g.article) };
}
