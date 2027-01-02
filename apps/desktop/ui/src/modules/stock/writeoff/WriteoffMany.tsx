import { useEffect, useState } from "react";
import { FormPanel, scrollToFirstError } from "@retail/ui-kit";
import type { ReasonView, StockProduct } from "../../../api/client";
import { tr } from "../../../i18n";
import { REASON_OTHER } from "../../../i18n/data";
import { countGoods, countPairs } from "../docSteps";
import { ReasonChoice } from "../ReasonChoice";
import { SizesMany, countOf, scannedInto, type SizedGoods } from "../SizesMany";

/** Телефон: одна причина на несколько товаров (ADR-0149); `items` — новые товары, сначала их размеры. */
export function WriteoffMany({ choices, items: first, added, error, count, onSave, onClose }: { choices: ReasonView[]; items?: SizedGoods[]; /** Отсканировали ещё товар. */ added?: { product: StockProduct; skuId: string } | null; error?: string | null; count: number; onSave: (reason_id: string, reason_text: string | null, items: SizedGoods[]) => void; onClose: () => void }) {
  const [items, setItems] = useState(first ?? []);
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [tried, setTried] = useState(false);
  const [bad, setBad] = useState<string[]>([]);
  useEffect(() => {
    if (added) setItems((xs) => scannedInto(xs, added.product, added.skuId, Math.max(0, added.product.skus.find((s) => s.sku_id === added.skuId)?.qty ?? 0)));
  }, [added]);
  const other = choices.find((r) => r.id === reason)?.name === REASON_OTHER;
  const total = items.reduce((a, x) => a + countOf(x), 0);
  const save = () => {
    setTried(true);
    if (bad.length || items.some((x) => countOf(x) === 0) || !reason || (other && !text.trim())) return scrollToFirstError();
    onSave(reason, other ? text.trim() : null, items);
  };
  return (
    <FormPanel doc step={Boolean(first)} title={first ? tr("kit.sizes_and_qty") : tr("kit.reason")} subtitle={countGoods(first ? items.length : count)} total={first ? countPairs(total) : undefined} onClose={onClose} error={error} primary={{ label: tr(first ? "writeoff.add" : "kit.save"), checksAll: true, onClick: save }}>
      <SizesMany items={items} room={(s) => s.qty} qtyHead={tr("writeoff.write_off")} missing={tried} onChange={setItems} onInvalid={(sku, on) => setBad((b) => (on === b.includes(sku) ? b : on ? [...b, sku] : b.filter((k) => k !== sku)))} />
      <ReasonChoice
        choices={choices}
        value={reason}
        error={tried && !reason ? tr("kit.choose_reason") : undefined}
        own={other ? { text, error: tried && !text.trim() ? tr("common.write_reason") : undefined, onChange: setText } : undefined}
        onChange={setReason}
      />
    </FormPanel>
  );
}
