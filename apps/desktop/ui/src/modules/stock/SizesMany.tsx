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
                <IconButton label={tr("stock.drop_goods", { name: product.name })} onClick={() => onChange(items.filter((y) => y !== x))}>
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
