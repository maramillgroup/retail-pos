import { useState } from "react";
import { Button, ProductResult, formatCount, formatMoney } from "@retail/ui-kit";
import type { SimilarProduct } from "../../../api/client";
import { tr } from "../../../i18n";
import { goodsArticles } from "../goods";
import { usePhotos } from "./photos";

/** Сразу видны ближайшие; остальные — кнопкой. */
const FIRST = 3;

/**
 * Товары с тем же заводским артикулом (ADR-0083): фото, остаток и отличия — чтобы решить, добавить количество к
 * карточке или завести новую. `all` — показывать и незаполненное в приёмке (строка файла заполнена целиком, а форму
 * сотрудник ещё может не дописать).
 */
export function SimilarGoods({ session, list, all, disabled, onPick, onNew }: { session: string; list: SimilarProduct[]; all?: boolean; disabled?: boolean; onPick: (p: SimilarProduct) => void; onNew: () => void }) {
  const [open, setOpen] = useState(false);
  const shown = open ? list : list.slice(0, FIRST);
  const photos = usePhotos(session, shown.map((p) => p.photo_file_id));
  const word = (v: string) => (v ? `«${v}»` : tr("receipt.not_filled"));
  const differs = (p: SimilarProduct) => {
    if (p.differs.length === 0) return tr("receipt.same_goods");
    return p.differs
      .filter((d) => all || d.incoming)
      .map((d) => tr("receipt.differs", { name: d.name, card: word(d.card), incoming: word(d.incoming) }))
      .join("; ");
  };
  return (
    <div className="uk-wo-results">
      {shown.map((p, i) => (
        <ProductResult
          key={p.product_id}
          name={p.name}
          photo={photos[i]}
          meta={[goodsArticles(p), p.color, p.material, formatMoney(p.sale_price), p.in_this_receipt ? tr("receipt.in_this_receipt") : tr("receipt.on_stock_unit", { unitCode: formatCount(p.qty) })].filter(Boolean).join(" · ")}
          note={differs(p)}
          actions={
            <Button variant="secondary" disabled={disabled} onClick={() => onPick(p)}>
              {tr("receipt.add_to_card")}
            </Button>
          }
        />
      ))}
      {!open && list.length > FIRST && (
        <Button variant="text" onClick={() => setOpen(true)}>
          {tr("receipt.show_similar", { count: list.length })}
        </Button>
      )}
      <Button variant="text" disabled={disabled} onClick={onNew}>
        {tr("receipt.create_card")}
      </Button>
    </div>
  );
}
