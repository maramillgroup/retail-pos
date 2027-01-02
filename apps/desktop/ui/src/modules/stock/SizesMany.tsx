import { Icon, IconButton, PanelSection, SizeTable } from "@retail/ui-kit";
import type { ProductRow, StockProduct, StockSku } from "../../api/client";
import { tr } from "../../i18n";
import { countPairs } from "./docSteps";
import { stockOf } from "./GoodsPick";

/** Товар и сколько его взять по размерам. */
export interface SizedGoods {
  product: StockProduct;
  qty: Record<string, number>;
}

/** Складские размеры отмеченных товаров, по порядку списка; чего на складе уже нет, пропускается. */
export async function sizedOf(session: string, goods: ProductRow[], qty: Record<string, number> = {}): Promise<SizedGoods[]> {
  const found = await Promise.all(goods.map((g) => stockOf(session, g)));
  return found.flatMap((product) => (product ? [{ product, qty: Object.fromEntries(product.skus.map((s) => [s.sku_id, qty[s.sku_id] ?? 0])) }] : []));
}

export const countOf = (x: SizedGoods) => Object.values(x.qty).reduce((a, b) => a + b, 0);

/** Скан, пока задают размеры: новый товар встаёт в конец, у знакомого прибавляется размер — не больше, чем есть. */
export function scannedInto(items: SizedGoods[], product: StockProduct, sku: string, max: number): SizedGoods[] {
  const old = items.find((x) => x.product.product_id === product.product_id);
  if (!old) return [...items, { product, qty: Object.fromEntries(product.skus.map((s) => [s.sku_id, s.sku_id === sku ? Math.min(1, max) : 0])) }];
  return items.map((x) => (x === old ? { ...x, qty: { ...x.qty, [sku]: Math.min(max, (x.qty[sku] ?? 0) + 1) } } : x));
}

/** Телефон: размеры нескольких товаров одной страницей, друг под другом (ADR-0149). */
export function SizesMany({ items, room, qtyHead, missing, onChange, onInvalid }: { items: SizedGoods[]; /** Сколько этого размера можно взять. */ room: (s: StockSku) => number; qtyHead: string; /** Нажали «Готово», а у товара нет количества. */ missing: boolean; onChange: (items: SizedGoods[]) => void; onInvalid: (sku: string, bad: boolean) => void }) {
  return (
    <>
      {items.map((x) => {
        const { product } = x;
        const rows = product.skus.map((s) => ({ s, max: Math.max(0, room(s)) })).filter(({ s, max }) => max > 0 || (x.qty[s.sku_id] ?? 0) > 0);
        return (
          <PanelSection
            key={product.product_id}
            title={`${product.name} · ${product.factory_article ?? product.article}`}
            tools={
              items.length > 1 && (
                <IconButton label={tr("stock.drop_goods", { name: product.name })} onClick={() => {
                  // Ошибка в количестве уходит вместе с товаром.
                  for (const s of product.skus) onInvalid(s.sku_id, false);
                  onChange(items.filter((y) => y !== x));
                }}>
                  <Icon name="close" size={18} strokeWidth={2} />
                </IconButton>
              )
            }
          >
            <SizeTable
              rows={rows.map(({ s, max }) => ({
                key: s.sku_id,
                size: s.size_label ?? "—",
                stock: countPairs(max),
                barcode: null,
                qty: x.qty[s.sku_id] ?? 0,
                max,
                onQty: (v) => onChange(items.map((y) => (y === x ? { ...x, qty: { ...x.qty, [s.sku_id]: v } } : y))),
                onInvalid: (bad) => onInvalid(s.sku_id, bad),
              }))}
              qtyHead={qtyHead}
              showBarcode={false}
              note={missing && countOf(x) === 0 ? tr("writeoff.qty_one_size") : null}
            />
          </PanelSection>
        );
      })}
    </>
  );
}
