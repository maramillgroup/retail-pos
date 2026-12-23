import { Ean13, PaperBox, formatMoney } from "@retail/ui-kit";
import type { LabelItem } from "../../../api/client";
import { SEASONS } from "../kinds";
import type { LabelField, LabelKind, PriceMode } from "./kinds";
import { tr } from "../../../i18n";

/**
 * Одна этикетка — как превью в макете Labels (ADR-0025 п. 1), в миллиметрах: превью на экране и печать — одна
 * разметка. Сверху вниз: название магазина, название товара, «арт. · цвет · сезон», материал, производитель, ряд
 * «размер · место — цена» (старая цена зачёркнута над новой), размеры в наличии, штрихкод и его цифры.
 */
export function LabelView({
  item,
  kind,
  fields,
  mode,
  storeName,
  frame = false,
}: {
  item: LabelItem;
  kind: LabelKind;
  fields: LabelField[];
  mode: PriceMode;
  storeName: string;
  /** Рамка превью (на печати её нет). */
  frame?: boolean;
}) {
  const on = (f: LabelField) => fields.includes(f);
  const season = SEASONS.find(([k]) => k === item.season)?.[1].toLowerCase() ?? "";
  const meta = [on("sku") ? tr("common.article_short", { article: item.article }) : "", on("color") ? (item.color ?? "") : "", on("season") ? season : ""].filter(Boolean).join(" · ");
  // «Цена по акции»: «было» из переоценки — старая цена зачёркнута; нет «было» — обычная цена (ADR-0025 п. 3).
  const showOld = mode === "sale" && item.old_price !== null && item.old_price !== item.price;
  const showPrice = mode !== "none";
  const cls = ["uk-lbl", `uk-lbl--${kind.key}`, frame ? "uk-lbl--frame" : "", kind.vertical ? "uk-lbl--vertical" : ""].filter(Boolean).join(" ");
  return (
    <PaperBox className={cls} w={kind.w} h={kind.h} kind={kind.key}>
      {on("shop") && <span className="uk-lbl__shop">{storeName}</span>}
      {on("name") && <span className="uk-lbl__name">{item.name}</span>}
      {meta && <span className="uk-lbl__meta">{meta}</span>}
      {on("mat") && item.material && <span className="uk-lbl__mat">{item.material}</span>}
      {on("maker") && item.brand && <span className="uk-lbl__meta">{tr("labels.brand_label")} {item.brand}</span>}
      <div className="uk-lbl__mid">
        {on("size") && item.size_label && <span className={kind.bigSize ? "uk-lbl__size uk-lbl__size--big" : "uk-lbl__size"}>{item.size_label}</span>}
        {on("place") && item.location_code && <span className="uk-lbl__place">{item.location_code}</span>}
        {showPrice && (
          <span className="uk-lbl__prices">
            {showOld && <s className="uk-lbl__old">{formatMoney(item.old_price ?? 0)}</s>}
            <span className={kind.price === "big" ? "uk-lbl__price uk-lbl__price--big" : "uk-lbl__price"}>{formatMoney(item.price)}</span>
          </span>
        )}
      </div>
      {/* «В наличии» — только размеры с остатком, без зачёркнутых (замечание 258). */}
      {on("range") && item.sizes.some((z) => z.in_stock) && (
        <div className="uk-lbl__range">
          <span className="uk-lbl__meta">{tr("common.sizes_in_stock")}</span>
          <span className="uk-lbl__chips">
            {item.sizes.filter((z) => z.in_stock).map((z) => (
              <span key={z.label} className="uk-lbl__chip">
                {z.label}
              </span>
            ))}
          </span>
        </div>
      )}
      {on("code") && item.barcode && (
        <>
          <span className="uk-lbl__bars">
            <Ean13 code={item.barcode} bare />
          </span>
          <span className="uk-lbl__digits">{item.barcode}</span>
        </>
      )}
    </PaperBox>
  );
}
