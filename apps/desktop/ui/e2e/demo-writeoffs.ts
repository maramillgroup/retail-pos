import { expect, type APIRequestContext, type Page } from "@playwright/test";
import type { Seed } from "./seed";

/**
 * Демо-списания для пар «макет | программа» экрана Writeoff — по образцу макета, через API сервера.
 *
 * Отдельный приёмка № 2 (поставщик «Сапоги Плюс», товары, которых нет в приёмке № 1), из него — списания № 2–7
 * от Дарьи, Марины и Татьяны: разные причины, «Разные», три и пять товаров, «× 2», фото, черновик.
 * Приёмка № 1 и списание № 1 сценария не затрагиваются: их партии, остатки и себестоимость не меняются.
 * Набор `seed-demo` (общий с эталоном ТЗ 12.4) тоже не меняется — эталон начинается с пустого склада.
 */

const API = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;
const PIN = "4821";

// PNG 640×480 — рисунок сапога с разошедшимся швом: фото брака, которое видно и в миниатюре, и крупно.
export const PNG = Buffer.from(
  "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",
  "base64",
);

export type Json = Record<string, unknown>;

export async function call(req: APIRequestContext, method: "GET" | "POST", path: string, auth: { session?: string; device?: string }, body?: unknown): Promise<Json> {
  const headers: Record<string, string> = {};
  if (auth.session) headers.authorization = `Bearer ${auth.session}`;
  if (auth.device) headers["x-device-token"] = auth.device;
  const r = await req.fetch(`${API}${path}`, { method, headers, data: body });
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBe(true);
  return r.status() === 204 ? {} : ((await r.json()) as Json);
}

export async function addDemoWriteoffs(page: Page, seed: Seed) {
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
  const tatiana = await login("Татьяна", "5937");

  const refs = await call(req, "GET", "/catalog/references", { session: daria });
  const shoes = (refs.categories as Json[]).find((c) => c.name === "Обувь")?.id as string;
  const scale = (refs.size_scales as Json[]).find((s) => s.name === "Обувь RU") as Json;
  const size = (label: string) => (scale.values as Json[]).find((v) => v.label === label)?.id as string;
  const reasons = (refs.reasons as Json[]).filter((r) => r.operation === "writeoff");
  const reason = (name: string) => reasons.find((r) => r.name === name)?.id as string;
  const suppliers = (await call(req, "GET", "/catalog/suppliers", { session: daria })) as unknown as Json[];
  const supplier = suppliers.find((s) => s.name === "Сапоги Плюс")?.id as string;

  // Приёмка № 2: пять товаров (цены — как в макете).
  const goods: [string, string, string, number, [string, number][]][] = [
    ["Туфли лодочки кожа, беж.", "3655", "Туфли", 900_000, [["36", 2], ["37", 2], ["38", 1]]],
    ["Сапоги зимние кожа/мех", "3801", "Сапоги", 1_100_000, [["38", 1], ["39", 2]]],
    ["Дутики зимние, чёрные", "3809", "Дутики", 950_000, [["37", 2]]],
    ["Кроссовки текстиль, белые", "3790", "Кроссовки", 750_000, [["38", 2]]],
    ["Мокасины кожа, коричн.", "3744", "Мокасины", 1_000_000, [["39", 2]]],
  ];
  let doc = await call(req, "POST", "/stock/receipts", { session: daria }, { doc_date: new Date().toISOString().slice(0, 10), supplier_id: supplier, lines: [] });
  const receipt = doc.id as string;
  for (const [name, article, type, cost, sizes] of goods) {
    doc = await call(req, "POST", `/stock/receipts/${receipt}/products`, { session: daria }, {
      version: doc.version,
      name,
      article,
      category_id: shoes,
      type_name: type,
      gender: "female",
      season: "winter",
      color: null,
      material: null,
      brand: null,
      country: null,
      description: null,
      attributes: [],
      photo_file_ids: [],
      unit_cost: cost,
      sale_price: cost * 2,
      location_id: null,
      sizes: sizes.map(([l, qty]) => ({ size_value_id: size(l), qty, factory_barcode: null, ntin: null, gtin: null })),
    });
  }
  await call(req, "POST", `/stock/receipts/${receipt}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
  const lines = (await call(req, "GET", `/stock/documents/${receipt}`, { session: daria })).lines as Json[];
  const sku = (name: string, label: string) => lines.find((l) => l.name === name && l.size_label === label)?.sku_id as string;
  const [A, B, C, D, E] = goods.map((g) => g[0]);

  const photo = async () => {
    const r = await req.fetch(`${API}/core/files`, { method: "POST", headers: { authorization: `Bearer ${daria}`, "content-type": "image/png" }, data: PNG });
    expect(r.ok(), await r.text()).toBe(true);
    return ((await r.json()) as Json).id as string;
  };
  const line = (s: string, qty: number, why: string, photoId: string | null = null) => ({ sku_id: s, qty, reason_id: reason(why), reason_text: null, comment: null, photo_file_ids: photoId ? [photoId] : [] });
  const writeoff = async (session: string, list: Json[], post: boolean) => {
    const w = await call(req, "POST", "/stock/writeoffs", { session }, { doc_date: new Date().toISOString().slice(0, 10), lines: list });
    if (post) await call(req, "POST", `/stock/writeoffs/${w.id}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
  };

  // № 2 — Марина: утеря или кража.
  await writeoff(marina, [line(sku(A, "38"), 1, "утеря или кража")], true);
  // № 3 — Татьяна: две строки, разные причины — «Разные»; одно фото.
  await writeoff(tatiana, [line(sku(B, "39"), 1, "брак", await photo()), line(sku(C, "37"), 1, "порча")], true);
  // № 4 — Дарья: три товара, «× 2», два фото.
  await writeoff(daria, [line(sku(A, "36"), 2, "брак", await photo()), line(sku(D, "38"), 1, "брак", await photo()), line(sku(E, "39"), 1, "брак")], true);
  // № 5 — Марина: пять товаров — «и ещё 2».
  await writeoff(
    marina,
    [sku(A, "37"), sku(B, "38"), sku(C, "37"), sku(D, "38"), sku(E, "39")].map((s) => line(s, 1, "подарок или для себя")),
    true,
  );
  // № 6 — Дарья: порча.
  await writeoff(daria, [line(sku(A, "37"), 1, "порча")], true);
  // № 7 — Татьяна: черновик.
  await writeoff(tatiana, [line(sku(B, "39"), 1, "порча")], false);
}

/**
 * Черновик списания № 8 с состояниями ADR-0019 (Дарья, через API): Ботильоны 38 — «Брак» с 4 фото и «Другое»
 * («пятно на заднике») отдельной строкой; Дутики 37 — «Порча», хотя на складе их уже нет (нехватка остатка).
 */
export async function addDraftStates(page: Page, seed: Seed): Promise<Record<"boots37" | "boots38" | "dutiki37", string>> {
  const req = page.request;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  if (!device) throw new Error("нет токена компьютера");
  const daria = (await call(req, "POST", "/auth/login/badge", { device }, { code: seed.users["Дарья"].badge })).session_token as string;
  const refs = await call(req, "GET", "/catalog/references", { session: daria });
  const reason = (name: string) => (refs.reasons as Json[]).find((r) => r.operation === "writeoff" && r.name === name)?.id as string;
  // Размеры — из строк приёмок: товара без остатка в поиске по складу уже нет.
  const receipts = ((await call(req, "GET", "/stock/receipts", { session: daria })).rows as Json[]).map((r) => r.id as string);
  const lines: Json[] = [];
  for (const id of receipts) lines.push(...((await call(req, "GET", `/stock/documents/${id}`, { session: daria })).lines as Json[]));
  const sku = async (article: string, size: string) => lines.find((l) => l.article === article && l.size_label === size)?.sku_id as string;
  const photos: string[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await req.fetch(`${API}/core/files`, { method: "POST", headers: { authorization: `Bearer ${daria}`, "content-type": "image/png" }, data: PNG });
    expect(r.ok(), await r.text()).toBe(true);
    photos.push(((await r.json()) as Json).id as string);
  }
  const boots38 = await sku("BT-001", "38");
  const line = (s: string, why: string, text: string | null, ids: string[]) => ({ sku_id: s, qty: 1, reason_id: reason(why), reason_text: text, comment: null, photo_file_ids: ids });
  await call(req, "POST", "/stock/writeoffs", { session: daria }, {
    doc_date: new Date().toISOString().slice(0, 10),
    lines: [line(boots38, "брак", null, photos), line(boots38, "другое", "пятно на заднике", []), line(await sku("3809", "37"), "порча", null, [])],
  });
  // Штрихкоды размеров — для сценария сканера.
  const code = async (article: string, size: string) => {
    const l = lines.find((x) => x.article === article && x.size_label === size) as Json;
    const card = await call(req, "GET", `/catalog/products/${l.product_id}`, { session: daria });
    const s = (card.skus as Json[]).find((k) => k.id === l.sku_id) as Json;
    return ((s.barcodes as Json[]).find((b) => b.is_primary) ?? (s.barcodes as Json[])[0]).code as string;
  };
  return { boots37: await code("BT-001", "37"), boots38: await code("BT-001", "38"), dutiki37: await code("3809", "37") };
}
