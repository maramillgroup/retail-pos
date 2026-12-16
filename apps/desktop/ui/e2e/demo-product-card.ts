import { expect, type Page } from "@playwright/test";
import { PNG, call, type Json } from "./demo-writeoffs";
import type { Seed } from "./seed";

/**
 * Товар для карточки (макет Product, ADR-0027) — через API сервера, как в макете: «Ботильоны замша, чёрные», арт. 3713
 * (3712 из макета уже занят товаром сценария переоценок),
 * 3 фото, цвет, материал, бренд, страна, «Высота каблука 6 см», описание, место A2; приход 36–40 по 12 500 ₸ с ценой
 * 24 000 ₸ (36, 38, 39 — по одной паре, 37 и 40 — по паре), затем 37 и 40 списаны («брак», «порча») — «нет» в размерах.
 * Цену 24 000 → 22 000 ₸ сценарий меняет уже в карточке (с PIN).
 */

const PIN = "4821";
const API = `${(process.env.VITE_API_BASE ?? "http://127.0.0.1:8080").replace(/\/$/, "")}/api/v1`;

export async function addDemoProductCard(page: Page, seed: Seed): Promise<{ name: string; article: string; barcode: string }> {
  const req = page.request;
  const device = await page.evaluate(() => window.localStorage.getItem("retail.device_token"));
  if (!device) throw new Error("нет токена компьютера");
  const badge = await call(req, "POST", "/auth/login/badge", { device }, { code: seed.users["Дарья"].badge });
  const daria = badge.session_token as string;
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

  const refs = await call(req, "GET", "/catalog/references", { session: daria });
  const shoes = (refs.categories as Json[]).find((c) => c.name === "Обувь")?.id as string;
  const scale = (refs.size_scales as Json[]).find((s) => s.name === "Обувь RU") as Json;
  const size = (label: string) => (scale.values as Json[]).find((v) => v.label === label)?.id as string;
  const reason = (name: string) => (refs.reasons as Json[]).find((r) => r.operation === "writeoff" && r.name === name)?.id as string;
  const suppliers = (await call(req, "GET", "/catalog/suppliers", { session: daria })) as unknown as Json[];
  const places = ((await call(req, "GET", "/stock/places", { session: daria })).rows as Json[]).map((r) => r.place as Json);
  const a2 = (places.find((p) => p.code === "A2")?.id as string | undefined) ?? null;
  const photo = async () => {
    const r = await req.fetch(`${API}/core/files`, { method: "POST", headers: { authorization: `Bearer ${daria}`, "content-type": "image/png" }, data: PNG });
    expect(r.ok(), await r.text()).toBe(true);
    return ((await r.json()) as Json).id as string;
  };

  const name = "Ботильоны замша, чёрные";
  const article = "3713";
  let doc = await call(req, "POST", "/stock/receipts", { session: daria }, { doc_date: day(33), supplier_id: suppliers[0]?.id ?? null, lines: [] });
  const id = doc.id as string;
  doc = await call(req, "POST", `/stock/receipts/${id}/products`, { session: daria }, {
    version: doc.version,
    name,
    article,
    category_id: shoes,
    type_name: "Ботильоны",
    gender: "female",
    season: "demi",
    color: "чёрный",
    material: "верх — замша, подкладка — кожа",
    brand: "Обувь Опт",
    country: "Турция",
    description: "Маломерят на полразмера. Замшу чистить сухой щёткой.",
    attributes: [{ name: "Высота каблука", value: "6 см" }],
    photo_file_ids: [await photo(), await photo(), await photo()],
    unit_cost: 1_250_000,
    sale_price: 2_400_000,
    location_id: a2,
    sizes: [
      ["36", 1],
      ["37", 1],
      ["38", 1],
      ["39", 1],
      ["40", 1],
    ].map(([l, qty]) => ({ size_value_id: size(l as string), qty, factory_barcode: null, ntin: null, gtin: null })),
  });
  await call(req, "POST", `/stock/receipts/${id}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
  const lines = (await call(req, "GET", `/stock/documents/${id}`, { session: daria })).lines as Json[];
  const sku = (label: string) => lines.find((l) => l.size_label === label)?.sku_id as string;
  for (const [label, why] of [
    ["37", "брак"],
    ["40", "порча"],
  ]) {
    const w = await call(req, "POST", "/stock/writeoffs", { session: daria }, {
      doc_date: day(0),
      lines: [{ sku_id: sku(label), qty: 1, reason_id: reason(why), reason_text: null, comment: null, photo_file_ids: [] }],
    });
    await call(req, "POST", `/stock/writeoffs/${w.id}/post`, { session: daria }, { confirmation: { by: "pin", pin: PIN, user_id: null } });
  }
  const labels = (await call(req, "GET", `/stock/labels?skus=${sku("38")}`, { session: daria })) as unknown as Json[];
  return { name, article, barcode: labels[0].barcode as string };
}
