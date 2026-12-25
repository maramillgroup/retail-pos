import { useEffect, useState } from "react";
import { Button, Checkbox, ConfirmDialog, DateField, FormPanel, MoneyInput, PanelRow, PanelSection, PanelTable, NumberField, Segmented, dateError, dmy, moneyRules, numberError, numberField, parseDmy, parseMoneyField, parseNumber, todayIso, useNumbers } from "@retail/ui-kit";
import { api, RequestError, type CategoryView, type PayScheme } from "../../api/client";
import { tr } from "../../i18n";
import { discountRules } from "./model";
import { schemeText } from "./payModel";

const money = (v: number | null | undefined) => (v ? numberField(v / 100) : "");

/**
 * Схема оплаты сотрудника (ТЗ §9.7): оплата за смену, за час, оклад, процент — в любом сочетании. План продаж и
 * отдельный процент за сопутствующие товары выключены, пока магазин их не включит (решение 24.12.2026, вопросы 192, 193).
 */
export function SchemePanel({ session, user, name, schemes, onSaved, onClose, onLock }: { session: string; user: string; name: string; schemes: PayScheme[]; onSaved: (text: string) => void; onClose: () => void; onLock: (reason: string | null) => void }) {
  const numbers = useNumbers();
  const sums = moneyRules(numbers);
  const percents = discountRules(numbers);
  const today = todayIso();
  // Правят ту схему, что действует сегодня; первая — с начала месяца.
  const now = schemes.find((s) => s.valid_from <= today) ?? schemes.at(-1);
  const [initial] = useState(() => ({
    from: dmy(now ? today : `${today.slice(0, 7)}-01`),
    shift: money(now?.shift_rate),
    hour: money(now?.hour_rate),
    month: money(now?.monthly_salary),
    percent: money(now?.percent_bp),
    base: now?.percent_base === "store" ? ("store" as const) : ("own" as const),
    plan: Boolean(now?.plan_amount),
    planSum: money(now?.plan_amount),
    planBonus: money(now?.plan_bonus),
    planPercent: money(now?.plan_percent_bp),
    goods: Boolean(now?.goods_percent_bp),
    goodsPercent: money(now?.goods_percent_bp),
    categories: now?.goods_categories ?? [],
  }));
  const [id] = useState(() => crypto.randomUUID());
  const [f, setF] = useState<Omit<typeof initial, "base"> & { base: "own" | "store" }>(initial);
  const [cats, setCats] = useState<CategoryView[]>([]);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drop, setDrop] = useState<PayScheme | null>(null);
  const set = (p: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...p }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
    setError(null);
  };
  const failed = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) return onLock(null);
    setError(e instanceof Error ? e.message : tr("common.save_failed"));
  };
  useEffect(() => {
    if (f.goods) api.references(session).then((r) => setCats(r.categories), failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, f.goods]);

  const save = () => {
    const e: Record<string, string> = {};
    const sum = (key: "shift" | "hour" | "month" | "planSum" | "planBonus", required = false) => {
      const v = parseMoneyField(f[key], sums);
      if (f[key].trim() ? !v : required) e[key] = numberError(f[key], sums) ?? tr("money.enter_sum");
      return v || null;
    };
    const bp = (key: "percent" | "planPercent" | "goodsPercent", required = false) => {
      const v = parseNumber(f[key], percents);
      if (f[key].trim() ? !v : required) e[key] = numberError(f[key], percents) ?? tr("pay.enter_percent");
      return v ? Math.round(v * 100) : null;
    };
    const from = parseDmy(f.from);
    if (!from) e.from = dateError(f.from) ?? tr("money.enter_date");
    const body: PayScheme = {
      id,
      valid_from: from ?? "",
      shift_rate: sum("shift"),
      hour_rate: sum("hour"),
      monthly_salary: sum("month"),
      percent_bp: bp("percent"),
      percent_base: f.base,
      plan_amount: f.plan ? sum("planSum", true) : null,
      plan_bonus: f.plan ? sum("planBonus") : null,
      plan_percent_bp: f.plan ? bp("planPercent") : null,
      goods_percent_bp: f.goods ? bp("goodsPercent", true) : null,
      goods_categories: f.goods ? f.categories : [],
    };
    if (f.goods && !f.categories.length) e.categories = tr("pay.choose_categories");
    setErrs(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    api
      .savePayScheme(session, user, body)
      .then(() => onSaved(tr("pay.scheme_saved")), failed)
      .finally(() => setBusy(false));
  };
  const sumRow = (label: string, key: "shift" | "hour" | "month" | "planSum" | "planBonus", required = false) => (
    <PanelRow label={label} required={required} error={errs[key]}>
      {(fid) => <MoneyInput id={fid} value={f[key]} showError={false} aria-invalid={Boolean(errs[key]) || undefined} onChange={(v) => set({ [key]: v })} />}
    </PanelRow>
  );
  const percentRow = (label: string, key: "percent" | "planPercent" | "goodsPercent", required = false) => (
    <PanelRow label={label} required={required} error={errs[key]}>
      {(fid) => <NumberField id={fid} rules={percents} showError={false} value={f[key]} aria-invalid={Boolean(errs[key]) || undefined} onChange={(v) => set({ [key]: v })} />}
    </PanelRow>
  );
  const check = (label: string, checked: boolean, onChange: () => void) => (
    <label className="uk-set-chk">
      <Checkbox label={label} checked={checked} onChange={onChange} />
      {label}
    </label>
  );
  return (
    <FormPanel place="window" title={tr("pay.scheme")} subtitle={name} onClose={onClose} error={error} dirty={JSON.stringify(f) !== JSON.stringify(initial)} primary={{ label: tr("kit.save"), onClick: save, disabled: busy, checksAll: true }}>
      <PanelRow label={tr("pay.valid_from")} required error={errs.from} hint={tr("pay.valid_from_hint")}>
        {(fid) => <DateField id={fid} label={tr("pay.valid_from")} value={f.from} invalid={Boolean(errs.from)} onChange={(v) => set({ from: v })} />}
      </PanelRow>
      {sumRow(tr("pay.shift_rate"), "shift")}
      {sumRow(tr("pay.hour_rate"), "hour")}
      {sumRow(tr("pay.monthly_salary"), "month")}
      {percentRow(tr("pay.percent_field"), "percent")}
      <PanelRow label={tr("pay.percent_base")} wide>
        {() => (
          <Segmented
            label={tr("pay.percent_base")}
            value={f.base}
            options={[
              ["own", tr("pay.base_own")],
              ["store", tr("pay.base_store")],
            ]}
            onChange={(v) => set({ base: v })}
          />
        )}
      </PanelRow>
      {check(tr("pay.use_plan"), f.plan, () => set({ plan: !f.plan }))}
      {f.plan && (
        <>
          {sumRow(tr("pay.plan"), "planSum", true)}
          {sumRow(tr("pay.plan_bonus"), "planBonus")}
          {percentRow(tr("pay.plan_percent"), "planPercent")}
        </>
      )}
      {check(tr("pay.use_goods"), f.goods, () => set({ goods: !f.goods }))}
      {f.goods && (
        <>
          {percentRow(tr("pay.goods_percent"), "goodsPercent", true)}
          <PanelRow label={tr("pay.goods_categories")} wide required error={errs.categories}>
            {() => (
              <>
                {cats.map((c) => (
                  <label key={c.id} className="uk-set-chk">
                    <Checkbox
                      label={c.name}
                      checked={f.categories.includes(c.id)}
                      onChange={() => set({ categories: f.categories.includes(c.id) ? f.categories.filter((x) => x !== c.id) : [...f.categories, c.id] })}
                    />
                    {c.name}
                  </label>
                ))}
              </>
            )}
          </PanelRow>
        </>
      )}
      {schemes.length > 0 && (
        <PanelSection title={tr("pay.all_schemes")}>
          <PanelTable
            caption={tr("pay.all_schemes")}
            columns={[{ title: tr("pay.valid_from") }, { title: tr("pay.scheme") }, { title: "" }]}
            rows={schemes.map((s) => ({
              key: s.id,
              cells: [
                dmy(s.valid_from),
                schemeText(s),
                <Button key={s.id} variant="text" aria-label={tr("pay.delete_scheme", { date: dmy(s.valid_from) })} onClick={() => setDrop(s)}>
                  {tr("common.delete")}
                </Button>,
              ],
            }))}
          />
        </PanelSection>
      )}
      {drop && (
        <ConfirmDialog
          title={tr("pay.delete_scheme_question", { date: dmy(drop.valid_from) })}
          text={tr("pay.delete_scheme_text")}
          okLabel={tr("common.delete")}
          pin={false}
          onConfirm={async () => {
            await api.deletePayScheme(session, user, drop.id);
            onSaved(tr("pay.scheme_deleted"));
          }}
          onClose={() => setDrop(null)}
        />
      )}
    </FormPanel>
  );
}
