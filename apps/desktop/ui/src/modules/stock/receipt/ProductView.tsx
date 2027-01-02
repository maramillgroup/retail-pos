import { useEffect, useState } from "react";
import { ColumnsMenu, DisclosureRow, PanelSection, PanelValue, ProductSummary, FormPanel, SizeTable, ToolButton, formatCount, formatMoney, plural, type SizeRow } from "@retail/ui-kit";
import { api, type ProductCard, type StockProduct } from "../../../api/client";
import { prefs } from "../../../app/prefs";
import { GENDERS, SEASONS } from "../kinds";
import type { ExistingLine } from "./ProductPanel";
import { goodsArticles } from "../goods";
import { usePhotos } from "./photos";
import { tr, trForms } from "../../../i18n";

const FORMS: [string, string, string] = trForms("common.pair_forms");
// Те же столбцы и тот же сохранённый вид ⚙, что у таблицы размеров в черновике (ADR-0015 п. 5).
const SIZE_COLS = ["size", "stock", "barcode", "ntin", "qty"];

/**
 * Товар проведённой приёмки (макет ReceiptDone 04-row-panel, ADR-0017); «Изменить» — карточка товара, не документ (ADR-0093): сводка товара,
 * «Характеристики и описание», размеры этого прихода с остатком на складе, цены и место.
 * «Карточка товара ›» — карточка товара (ADR-0027); у чернового товара — после проведения прихода.
 */
export function ProductView({
  session,
  productId,
  lines,
  placeCode,
  onClose,
  seeCost = true,
  onEdit,
  rev = 0,
}: {
  session: string;
  productId: string;
  lines: ExistingLine[];
  placeCode: (id: string | null) => string;
  onClose: () => void;
  seeCost?: boolean;
  /** «Изменить» — исправить карточку товара (ADR-0093); нет права — нет кнопки. */
  onEdit?: () => void;
  /** Карточку исправили — загрузить заново. */
  rev?: number;
}) {
  const [card, setCard] = useState<ProductCard | null>(null);
  const [stock, setStock] = useState<StockProduct | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sizeView, setSizeView] = useState(() => prefs.listView("receipt.sizes") ?? { order: SIZE_COLS, hidden: ["ntin"], perPage: 50 });
  const [photo] = usePhotos(session, card?.photo_ids.slice(0, 1) ?? []);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const c = await api.product(session, productId);
        const s = (await api.searchProducts(session, c.article)).find((p) => p.product_id === productId) ?? null;
        if (!live) return;
        setCard(c);
        setStock(s);
      } catch {
        if (live) setError(tr("common.product_load_failed_reopen"));
      }
    })();
    return () => {
      live = false;
    };
  }, [session, productId, rev]);

  const qty = new Map(lines.map((l) => [l.sku_id, l.qty]));
  const first = lines[0];
  const rows: SizeRow[] = (card?.skus ?? [])
    .filter((s) => qty.has(s.id))
    .map((s) => {
      const left = stock?.skus.find((x) => x.sku_id === s.id)?.qty ?? 0;
      return {
        key: s.id,
        size: s.size_label ?? "—",
        stock: `${formatCount(left)} ${plural(left, FORMS)}`,
        barcode: s.barcodes.find((b) => b.is_primary)?.code ?? s.barcodes[0]?.code ?? "—",
        ntin: s.ntin || "—",
        qty: qty.get(s.id) ?? 0,
      };
    });
  const shown = (k: string) => !sizeView.hidden.includes(k);
  const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const traits: [string, string | null][] = card
    ? [
        [tr("common.factory_article"), card.factory_article],
        [tr("common.category"), card.category],
        [tr("common.type"), card.product_type],
        [tr("common.gender"), label(GENDERS, card.gender)],
        [tr("common.season"), label(SEASONS, card.season)],
        [tr("common.color"), card.color],
        [tr("common.material"), card.material],
        [tr("common.brand"), card.brand],
        [tr("common.country"), card.country],
        ...card.attributes.map((a): [string, string] => [a.name, a.value]),
        [tr("kit.description"), card.description],
      ]
    : [];

  return (
    <FormPanel doc readOnly title={tr("receipt.line_title")} subtitle={card?.name} onClose={onClose} tools={card && !card.is_draft && onEdit && <ToolButton icon="pencil" label={tr("kit.edit")} text={tr("kit.edit")} popup="dialog" onClick={onEdit} />}>
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      {card && (
        <>
          <ProductSummary
            name={card.name}
            meta={[goodsArticles(card), card.product_type, card.supplier].filter(Boolean).join(" · ")}
            photo={photo}
            href={card.is_draft ? undefined : `#/stock/products/${card.id}`}
                hint={card.is_draft ? tr("common.card_after_post") : undefined}
          />
          <DisclosureRow title={tr("common.attributes_and_description")}>
            {traits
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} className="uk-contents">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </DisclosureRow>
          <PanelSection
            title={tr("kit.sizes_and_qty")}
            tools={
              <ColumnsMenu
                columns={[
                  { key: "size", title: tr("kit.size"), locked: true },
                  { key: "stock", title: tr("kit.in_stock_col") },
                  { key: "barcode", title: tr("kit.barcode") },
                  { key: "ntin", title: tr("kit.ntin") },
                  { key: "qty", title: tr("kit.quantity"), locked: true },
                ]}
                order={sizeView.order}
                hidden={sizeView.hidden}
                onChange={(n) => {
                  const v = { ...sizeView, order: n.order, hidden: n.hidden };
                  setSizeView(v);
                  prefs.saveListView("receipt.sizes", v);
                }}
                onReset={() => {
                  setSizeView({ order: SIZE_COLS, hidden: ["ntin"], perPage: 50 });
                  prefs.saveListView("receipt.sizes", null);
                }}
              />
            }
          >
            <SizeTable rows={rows} showStock={shown("stock")} showBarcode={shown("barcode")} showNtin={shown("ntin")} />
          </PanelSection>
          <PanelSection title={tr("common.price_and_place")}>
            {/* Только просмотр — «подпись — значение»; без права «видеть себестоимость» строки закупки нет (замечания 135, 136). */}
            {seeCost && <PanelValue label={tr("receipt.cost_per_unit")} value={first?.unit_cost === null || !first ? "—" : formatMoney(first.unit_cost)} />}
            <PanelValue label={tr("common.sale_price")} value={first ? formatMoney(first.sale_price) : "—"} />
            <PanelValue label={tr("common.place")} value={placeCode(first?.location_id ?? null) || "—"} />
          </PanelSection>
        </>
      )}
    </FormPanel>
  );
}
