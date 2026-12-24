import { expect, type Page } from "@playwright/test";
import { PNG, call, type Json } from "./demo-writeoffs";
import type { Seed } from "./seed";

/**
 * Демо-переоценки для пар «макет | программа» экрана RevalueList — по образцу макета, через API сервера.
 *
 * Приёмка № 3 («Обувь Опт»: кроссовки 36–39, ботильоны лак 36 и 37 × 2, челси 38–40) и приёмка № 4
 * («Сапоги Плюс»: сапоги 38 и 40, полусапожки 36) — товары переоценок; их нет в других документах сценария.
 * Переоценка — на весь товар (ADR-0022 п. 2), поэтому у товаров только те размеры, что в переоценках.
 * № 1 — Дарья, «Новая закупочная цена», +8 000 ₸, проведена; № 2 — Дарья, «Залежался», −27 000 ₸, проведена;
 * № 3 — Марина, две причины («Разные»), −18 400 ₸, черновик; у полусапожек — фото дефекта и комментарий
 * (макет RevalueDoc). Цены — как в макете.
 */

const PIN = "4821";
const API = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;

export async function addDemoRevaluations(page: Page, seed: Seed) {
  const req = page.request;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  if (!device) throw new Error("нет токена компьютера");
  // Вход по бейджу; временный PIN сотрудник сначала меняет на свой — как при первом входе (ТЗ 6.2).
  const login = async (who: string, ownPin: string) => {
    const badge = async () => await call(req, "POST", "/auth/login/badge", { device }, { code: seed.users[who].badge });
    const r = await badge();
    if (!r.must_change_pin) return r.session_token as string;
    await call(req, "POST", "/auth/pin/change", { session: r.session_token as string }, { current_pin: seed.users[who].pin, new_pin: ownPin });
    return (await badge()).session_token as string;
  };
  const daria = await login("Дарья", PIN);
  const marina = await login("Марина", "7395");
  const today = new Date().toISOString().slice(0, 10);

  const refs = await call(req, "GET", "/catalog/references", { session: daria });
  const shoes = (refs.categories as Json[]).find((c) => c.name === "Обувь")?.id as string;
  const scale = (refs.size_scales as Json[]).find((s) => s.name === "Обувь RU") as Json;
  const size = (label: string) => (scale.values as Json[]).find((v) => v.label === label)?.id as string;
  const reason = (name: string) => (refs.reasons as Json[]).find((r) => r.operation === "revalue" && r.name === name)?.id as string;
  const suppliers = (await call(req, "GET", "/catalog/suppliers", { session: daria })) as unknown as Json[];
  const supplier = (name: string) => suppliers.find((s) => s.name === name)?.id as string;
  const photo = async () => {
    const r = await req.fetch(`${API}/core/files`, { method: "POST", headers: { authorization: `Bearer ${daria}`, "content-type": "image/png" }, data: PNG });
    expect(r.ok(), await r.text()).toBe(true);
    return ((await r.json()) as Json).id as string;
  };

  // Места хранения — как в макете RevalueDoc (B3, A2), если такие есть; иначе первые свободные места магазина.
  const places = ((await call(req, "GET", "/stock/places", { session: daria })).rows as Json[]).map((r) => r.place as Json).filter((p) => !p.disabled);
  const place = (code: string, i: number) => ((places.find((p) => p.code === code) ?? places[i % Math.max(places.length, 1)])?.id as string | undefined) ?? null;

  // Приёмка от поставщика: товары [название, артикул, тип, закупка, продажа, размеры, место]; проведён.
  const skus: Record<string, string> = {};
  type Extra = { color: string; material: string; brand: string };
  const receipt = async (from: string, goods: [string, string, string, number, number, [string, number][], (string | null)?, Extra?][]) => {
    let doc = await call(req, "POST", "/stock/receipts", { session: daria }, { doc_date: today, supplier_id: supplier(from), lines: [] });
    const id = doc.id as string;
    for (const [name, article, type, cost, sale, sizes, at, extra] of goods) {
      doc = await call(req, "POST", `/stock/receipts/${id}/products`, { session: daria }, {
        version: doc.version,
        name,
        article,
        category_id: shoes,
        type_name: type,
        gender: "female",
        season: "demi",
        color: extra?.color ?? null,
        material: extra?.material ?? null,
        brand: extra?.brand ?? null,
        country: null,
        description: null,
        attributes: [],
        photo_file_ids: [],
        unit_cost: cost,
        sale_price: sale,
        location_id: at ?? null,
        sizes: sizes.map(([l, qty]) => ({ size_value_id: size(l), qty, factory_barcode: null, ntin: null, gtin: null })),
      });
    }
    await call(req, "POST", `/stock/receipts/${id}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
    for (const l of (await call(req, "GET", `/stock/documents/${id}`, { session: daria })).lines as Json[]) {
      skus[`${l.name as string} ${l.size_label as string}`] = l.sku_id as string;
    }
  };
  await receipt("Обувь Опт", [
    ["Кроссовки кожа, белые", "3791", "Кроссовки", 1_000_000, 2_000_000, [["36", 1], ["37", 1], ["38", 1], ["39", 1]]],
    ["Ботильоны лак, бордо", "3725", "Ботильоны", 1_200_000, 2_400_000, [["36", 1], ["37", 2]], place("A4", 2)],
    ["Ботильоны челси, коричн.", "3740", "Ботильоны", 1_050_000, 2_100_000, [["38", 1], ["39", 1], ["40", 1]], place("A3", 3), { color: "коричневый", material: "Верх: натуральная кожа · подкладка: байка", brand: "Обувь Опт" }],
  ]);
  await receipt("Сапоги Плюс", [
    ["Сапоги замша, серые", "3802", "Сапоги", 1_750_000, 3_500_000, [["38", 1], ["40", 1]], place("B3", 0)],
    ["Полусапожки замша, чёрные", "3712", "Полусапожки", 1_100_000, 2_200_000, [["36", 1]], place("A2", 1)],
  ]);

  // Переоценка: строки [товар и размер, новая цена, причина, комментарий, фото]; количество — остаток (считает сервер).
  const revalue = async (session: string, lines: [string, number, string, string?, string[]?][], post: boolean) => {
    const d = await call(req, "POST", "/stock/revaluations", { session }, { doc_date: today, lines: [] });
    await call(req, "POST", `/stock/revaluations/${d.id as string}`, { session }, {
      version: d.version,
      doc_date: today,
      lines: lines.map(([k, price, why, comment, photos]) => ({
        sku_id: skus[k],
        new_price: price,
        reason_id: reason(why),
        comment: comment ?? null,
        photo_file_ids: photos ?? [],
      })),
    });
    if (post) await call(req, "POST", `/stock/revaluations/${d.id as string}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
  };
  // № 1 — 20 000 → 22 000 ₸ за 4 пары: +8 000 ₸.
  await revalue(
    daria,
    ["36", "37", "38", "39"].map((s) => [`Кроссовки кожа, белые ${s}`, 2_200_000, "новая закупочная цена"]),
    true,
  );
  // № 2 — лак 24 000 → 19 200 ₸ (3 пары), челси 21 000 → 16 800 ₸ (3 пары): −27 000 ₸.
  await revalue(
    daria,
    [
      ["Ботильоны лак, бордо 36", 1_920_000, "залежался"],
      ["Ботильоны лак, бордо 37", 1_920_000, "залежался"],
      ["Ботильоны челси, коричн. 38", 1_680_000, "залежался"],
      ["Ботильоны челси, коричн. 39", 1_680_000, "залежался"],
      ["Ботильоны челси, коричн. 40", 1_680_000, "залежался"],
    ],
    true,
  );
  // № 3 — черновик Марины: сапоги 35 000 → 28 000 ₸ (38 и 40), полусапожки 22 000 → 17 600 ₸ — «Разные», −18 400 ₸.
  await revalue(
    marina,
    [
      ["Сапоги замша, серые 38", 2_800_000, "конец сезона"],
      ["Сапоги замша, серые 40", 2_800_000, "конец сезона"],
      ["Полусапожки замша, чёрные 36", 1_760_000, "мелкий дефект", "Потёртость на носке", [await photo()]],
    ],
    false,
  );

  // Для черновика RevalueDoc: штрихкоды размеров и списание через API (остаток меняется, пока черновик лежит).
  const barcode = async (article: string, label: string) => {
    const found = (await call(req, "GET", `/stock/products?q=${encodeURIComponent(article)}`, { session: daria })) as unknown as Json[];
    const p = found.find((x) => x.article === article) as Json;
    return ((p.skus as Json[]).find((k) => k.size_label === label)?.barcode ?? "") as string;
  };
  const writeoffReason = (refs.reasons as Json[]).find((r) => r.operation === "writeoff" && r.name === "порча")?.id as string;
  return {
    barcode,
    /**
     * Смешанная переоценка (ADR-0023 п. 3): челси — уценка «Конец сезона» 16 800 → 15 120 ₸ (на этикетке «было»),
     * кроссовки — наценка «Новая закупочная цена» 22 000 → 23 100 ₸ (только новая цена). Проведена; номер документа.
     */
    mixed: async () => {
      await revalue(
        daria,
        [
          ...["38", "39", "40"].map((z): [string, number, string] => [`Ботильоны челси, коричн. ${z}`, 1_512_000, "конец сезона"]),
          ...["36", "37", "38", "39"].map((z): [string, number, string] => [`Кроссовки кожа, белые ${z}`, 2_310_000, "новая закупочная цена"]),
        ],
        true,
      );
      const list = (await call(req, "GET", "/stock/revaluations", { session: daria })).rows as Json[];
      return Math.max(...list.map((r) => r.number as number));
    },
    writeoff: async (key: string, qty: number) => {
      const w = await call(req, "POST", "/stock/writeoffs", { session: daria }, { doc_date: today, lines: [{ sku_id: skus[key], qty, reason_id: writeoffReason }] });
      await call(req, "POST", `/stock/writeoffs/${w.id as string}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
    },
  };
}
