import { useEffect, useState } from "react";
import { ColumnsMenu, DisclosureRow, PanelRow, PanelSection, ProductSummary, SidePanel, SizeTable, formatMoney, plural, type SizeRow } from "@retail/ui-kit";
import { api, type ProductCard, type StockProduct } from "../../../api/client";
import { prefs } from "../../../app/prefs";
import { GENDERS, SEASONS } from "../kinds";
import type { ExistingLine } from "./ProductPanel";
import { usePhotos } from "./photos";

const FORMS: [string, string, string] = ["пара", "пары", "пар"];
// Те же столбцы и тот же сохранённый вид ⚙, что у таблицы размеров в черновике (ADR-0015 п. 5).
const SIZE_COLS = ["size", "stock", "barcode", "ntin", "qty"];

/**
 * Товар проведённого прихода — только просмотр (макет ReceiptDone 04-row-panel, ADR-0017): сводка товара,
 * «Характеристики и описание», размеры этого прихода с остатком на складе, цены и место.
 * «Карточка товара ›» — карточка товара (ADR-0027); у чернового товара — после проведения прихода.
 */
export function ProductView({
  session,
  productId,
  lines,
  placeCode,
  onClose,
}: {
  session: string;
  productId: string;
  lines: ExistingLine[];
  placeCode: (id: string | null) => string;
  onClose: () => void;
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
        if (live) setError("Не удалось загрузить товар. Закройте панель и откройте снова");
      }
    })();
    return () => {
      live = false;
    };
  }, [session, productId]);

  const qty = new Map(lines.map((l) => [l.sku_id, l.qty]));
  const first = lines[0];
  const rows: SizeRow[] = (card?.skus ?? [])
    .filter((s) => qty.has(s.id))
    .map((s) => {
      const left = stock?.skus.find((x) => x.sku_id === s.id)?.qty ?? 0;
      return {
        key: s.id,
        size: s.size_label ?? "—",
        stock: `${left} ${plural(left, FORMS)}`,
        barcode: s.barcodes.find((b) => b.is_primary)?.code ?? s.barcodes[0]?.code ?? "—",
        ntin: s.ntin || "—",
        qty: qty.get(s.id) ?? 0,
      };
    });
  const shown = (k: string) => !sizeView.hidden.includes(k);
  const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const traits: [string, string | null][] = card
    ? [
        ["Категория", card.category],
        ["Тип", card.product_type],
        ["Пол", label(GENDERS, card.gender)],
        ["Сезон", label(SEASONS, card.season)],
        ["Цвет", card.color],
        ["Материал", card.material],
        ["Бренд", card.brand],
        ["Страна", card.country],
        ...card.attributes.map((a): [string, string] => [a.name, a.value]),
        ["Описание", card.description],
      ]
    : [];

  return (
    <SidePanel
      cancel={false}
      title="Товар"
      subtitle={card ? `${card.name} · в этом приходе` : undefined}
      onClose={onClose}
      footerStart={<span className="uk-sp__note">Документ проведён — только просмотр</span>}
      footer={
        <button type="button" className="uk-btn48 uk-btn48--grey" onClick={onClose}>
          Закрыть
        </button>
      }
    >
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      {card && (
        <>
          <ProductSummary
            name={card.name}
            meta={[`арт. ${card.article}`, card.product_type, card.supplier].filter(Boolean).join(" · ")}
            photo={photo}
            href={card.is_draft ? undefined : `#/stock/products/${card.id}`}
                hint={card.is_draft ? "Карточка появится после проведения прихода" : undefined}
          />
          <DisclosureRow title="Характеристики и описание">
            {traits
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k} style={{ display: "contents" }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
          </DisclosureRow>
          <PanelSection
            title="Размеры и количество"
            tools={
              <ColumnsMenu
                columns={[
                  { key: "size", title: "Размер", locked: true },
                  { key: "stock", title: "На складе" },
                  { key: "barcode", title: "Штрихкод" },
                  { key: "ntin", title: "Код НКТ" },
                  { key: "qty", title: "Количество", locked: true },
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
          <PanelSection title="Цена и место">
            <PanelRow label="Закупочная цена, за ед.">{(id) => <input id={id} readOnly value={first?.unit_cost === null || !first ? "—" : formatMoney(first.unit_cost)} />}</PanelRow>
            <PanelRow label="Цена продажи">{(id) => <input id={id} readOnly value={first ? formatMoney(first.sale_price) : "—"} />}</PanelRow>
            <PanelRow label="Место">{(id) => <input id={id} readOnly value={placeCode(first?.location_id ?? null) || "—"} />}</PanelRow>
          </PanelSection>
        </>
      )}
    </SidePanel>
  );
}
