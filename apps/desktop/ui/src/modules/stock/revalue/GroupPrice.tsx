import { useState } from "react";
import { QuickPercents, FormPanel, NumberField, PanelRow, PanelSection, Pill, PillRow, formatMoney, numberError, parseNumber, percentRules, scrollToFirstError, useNumbers, usePhone } from "@retail/ui-kit";
import { api, type ProductRow, type ReasonView } from "../../../api/client";
import { tr } from "../../../i18n";
import { countGoods } from "../docSteps";
import { reasonTitle } from "../kinds";
import type { RevalueGroup } from "./RevaluePanel";

const QUICK = [10, 20, 30, 40, 50];

/** Телефон: одна скидка или надбавка и одна причина на все выбранные товары (ADR-0149); цены считает сервер. */
export function GroupPrice({ session, goods, reasons, onSave, onClose }: { session: string; goods: ProductRow[]; reasons: ReasonView[]; onSave: (groups: RevalueGroup[]) => void; onClose: () => void }) {
  const Goods = usePhone()?.Goods;
  const rules = { ...percentRules(useNumbers()), signed: false, min: 0 };
  const [way, setWay] = useState<"down" | "up">("down");
  const [percent, setPercent] = useState("");
  const [reason, setReason] = useState("");
  const [errs, setErrs] = useState<{ percent?: string; reason?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setError(null);
    const value = numberError(percent, rules) ? null : parseNumber(percent, rules);
    const e: typeof errs = {};
    if (!value) e.percent = numberError(percent, rules) ?? tr("promos.enter_percent");
    else if (way === "down" && value >= 100) e.percent = tr("revalue.decrease_max");
    if (!reason) e.reason = tr("kit.choose_reason");
    setErrs(e);
    if (!value || Object.keys(e).length > 0) return scrollToFirstError();
    setBusy(true);
    try {
      const bp = Math.round(value * 100) * (way === "down" ? -1 : 1);
      // Одинаковые прежние цены сервер считает один раз.
      const prices = new Map<number, number>();
      for (const price of new Set(goods.map((g) => g.price))) prices.set(price, (await api.revaluePrice(session, { sale_price: price, new_price: null, change_bp: bp })).new_price);
      onSave(
        goods.map((g) => ({
          product_id: g.product_id,
          name: g.name,
          article: g.article,
          sale_price: g.price,
          new_price: prices.get(g.price) ?? g.price,
          reason_id: reason,
          comment: null,
          photo_file_ids: [],
          qty: Object.fromEntries(g.sizes.filter((s) => s.qty > 0).map((s) => [s.sku_id, s.qty])),
        })),
      );
    } catch (x) {
      setError(x instanceof Error ? x.message : tr("revalue.recalc_failed"));
      setBusy(false);
    }
  };
  return (
    <FormPanel title={tr("revalue.new_price")} subtitle={countGoods(goods.length)} onClose={onClose} error={error} primary={{ label: tr("revalue.add"), disabled: busy, checksAll: true, onClick: () => void save() }}>
      <PanelSection title={tr("revalue.price_word")}>
        <div className="uk-gp__turn">
          <PillRow
            label={tr("revalue.price_word")}
            value={way}
            options={[
              ["down", tr("revalue.lower")],
              ["up", tr("revalue.raise")],
            ]}
            onChange={(v) => setWay(v as "down" | "up")}
          />
        </div>
        <PanelRow label={tr("revalue.by_percent")} error={errs.percent}>
          {(id) => (
            <NumberField
              id={id}
              showError={false}
              placeholder="0"
              rules={rules}
              value={percent}
              onChange={(v) => {
                setPercent(v);
                setErrs((e) => ({ ...e, percent: undefined }));
              }}
            />
          )}
        </PanelRow>
        <QuickPercents
          value={percent}
          items={QUICK}
          onPick={(v) => {
            setPercent(v);
            setErrs((e) => ({ ...e, percent: undefined }));
          }}
        />
      </PanelSection>
      <PanelSection title={tr("kit.reason")}>
        <div className="uk-wo-reasons" role="radiogroup" aria-label={tr("kit.reason")} data-field-error={errs.reason ? "" : undefined}>
          {reasons.map((r) => (
            <Pill
              radio
              key={r.id}
              selected={reason === r.id}
              onClick={() => {
                setReason(r.id);
                setErrs((e) => ({ ...e, reason: undefined }));
              }}
            >
              {reasonTitle(r.name)}
            </Pill>
          ))}
        </div>
        {errs.reason && (
          <span className="uk-sp__err uk-sp__err--block" role="alert">
            {errs.reason}
          </span>
        )}
      </PanelSection>
      <PanelSection title={tr("common.goods")}>
        {Goods && <Goods rows={goods.map((g) => ({ key: g.product_id, title: g.name, sub: g.article, value: formatMoney(g.price), photo: g.photo_file_id, onClick: () => undefined }))} />}
      </PanelSection>
    </FormPanel>
  );
}
