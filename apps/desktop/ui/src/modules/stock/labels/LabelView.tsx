import { Ean13, formatMoney } from "@retail/ui-kit";
import type { LabelItem } from "../../../api/client";
import { SEASONS } from "../kinds";
import type { LabelField, LabelKind, PriceMode } from "./kinds";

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
  const meta = [on("sku") ? `арт. ${item.article}` : "", on("color") ? (item.color ?? "") : "", on("season") ? season : ""].filter(Boolean).join(" · ");
  // «Цена по акции»: «было» из переоценки — старая цена зачёркнута; нет «было» — обычная цена (ADR-0025 п. 3).
  const showOld = mode === "sale" && item.old_price !== null && item.old_price !== item.price;
  const showPrice = mode !== "none";
  const cls = ["lbl", `lbl--${kind.key}`, frame ? "lbl--frame" : "", kind.vertical ? "lbl--vertical" : ""].filter(Boolean).join(" ");
  return (
    <div className={cls} style={{ width: `${kind.w}mm`, height: `${kind.h}mm`, ["--lbl-h" as string]: `${kind.h}mm` }} data-kind={kind.key}>
      {on("shop") && <span className="lbl__shop">{storeName}</span>}
      {on("name") && <span className="lbl__name">{item.name}</span>}
      {meta && <span className="lbl__meta">{meta}</span>}
      {on("mat") && item.material && <span className="lbl__mat">{item.material}</span>}
      {on("maker") && item.brand && <span className="lbl__meta">Производитель: {item.brand}</span>}
      <div className="lbl__mid">
        {on("size") && item.size_label && <span className={kind.bigSize ? "lbl__size lbl__size--big" : "lbl__size"}>{item.size_label}</span>}
        {on("place") && item.location_code && <span className="lbl__place">{item.location_code}</span>}
        {showPrice && (
          <span className="lbl__prices">
            {showOld && <s className="lbl__old">{formatMoney(item.old_price ?? 0)}</s>}
            <span className={kind.price === "big" ? "lbl__price lbl__price--big" : "lbl__price"}>{formatMoney(item.price)}</span>
          </span>
        )}
      </div>
      {on("range") && item.sizes.length > 0 && (
        <div className="lbl__range">
          <span className="lbl__meta">Размеры в наличии</span>
          <span className="lbl__chips">
            {item.sizes.map((z) => (
              <span key={z.label} className={z.in_stock ? "lbl__chip" : "lbl__chip lbl__chip--off"}>
                {z.label}
              </span>
            ))}
          </span>
        </div>
      )}
      {on("code") && item.barcode && (
        <>
          <span className="lbl__bars">
            <Ean13 code={item.barcode} bare />
          </span>
          <span className="lbl__digits">{item.barcode}</span>
        </>
      )}
    </div>
  );
}
