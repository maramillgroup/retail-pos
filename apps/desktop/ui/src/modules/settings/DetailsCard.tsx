import { useCallback, useState } from "react";
import { Button, Checkbox, NumberField, PHONE_PLACEHOLDER, Segmented, SettingsCard, SettingsFoot, SettingsNote, SettingsRow, Skeleton, numberField, parseNumber, phoneError, type NumberRules } from "@retail/ui-kit";
import { api, type CompanyDetails } from "../../api/client";
import { useSaved } from "./useSaved";
import { tr } from "../../i18n";

const DAYS: [string, string][] = [
  ["mon", tr("settings.day_mon")],
  ["tue", tr("settings.day_tue")],
  ["wed", tr("settings.day_wed")],
  ["thu", tr("settings.day_thu")],
  ["fri", tr("settings.day_fri")],
  ["sat", tr("settings.day_sat")],
  ["sun", tr("settings.day_sun")],
];
const FORMS: [string, string][] = [
  ["kz_ip", tr("settings.form_ip")],
  ["kz_too", tr("settings.form_too")],
];
const VAT: NumberRules = { decimals: 2, min: 0, max: 100, unit: "%" };
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

type TextKey = "city" | "phone" | "whatsapp" | "instagram" | "legal_name" | "bank_name" | "iban" | "bic";

/**
 * «Компания»: контакты и часы работы магазина, реквизиты организации (макет Company; ТЗ 6.2; ADR-0068). Проверяет
 * сервер по правилам страны; здесь — только то, что видно сразу.
 */
export function DetailsCard({ session }: { session: string }) {
  const load = useCallback(() => api.companyDetails(session), [session]);
  const save = useCallback((d: CompanyDetails) => api.saveCompanyDetails(session, d), [session]);
  const { value: d, set, error, busy, changed, done, submit } = useSaved(load, save);
  // Ставка — текстом, пока её набирают: «12,» ещё не число.
  const [vat, setVat] = useState<string | null>(null);
  if (!d)
    return (
      <SettingsCard title={tr("settings.contacts")}>
        {error ? <span className="uk-sp__err" role="alert">{error}</span> : <Skeleton />}
      </SettingsCard>
    );
  const vatText = vat ?? numberField(d.vat_rate_bp === null ? null : d.vat_rate_bp / 100);
  const hours = d.work_hours;
  const errs: Record<string, string | null> = {
    city: d.city.trim() ? null : tr("settings.enter_city"),
    phone: d.phone ? phoneError(d.phone) : null,
    whatsapp: d.whatsapp ? phoneError(d.whatsapp) : null,
    hours: hours && !(TIME.test(hours.from) && TIME.test(hours.to) && hours.from !== hours.to) ? tr("settings.hours_error") : hours && hours.days_off.length === 7 ? tr("settings.no_work_days") : null,
    vat: d.vat_payer && d.vat_rate_bp === null ? tr("settings.enter_vat_rate") : null,
  };
  const field = (k: TextKey, label: string, max: number, more: { hint?: string; placeholder?: string } = {}) => (
    <SettingsRow label={label} htmlFor={`cd-${k}`} error={errs[k]} hint={more.hint} reserve>
      <input
        id={`cd-${k}`}
        className="uk-fp__input"
        value={d[k] ?? ""}
        maxLength={max}
        placeholder={more.placeholder}
        aria-invalid={errs[k] ? true : undefined}
        onChange={(e) => set({ [k]: k === "city" || k === "legal_name" ? e.target.value : e.target.value || null })}
      />
    </SettingsRow>
  );
  return (
    <>
      <SettingsCard title={tr("settings.contacts")}>
        <SettingsNote>{tr("settings.contacts_text")}</SettingsNote>
        {field("city", tr("settings.city"), 80)}
        {field("phone", tr("common.phone"), 20, { placeholder: PHONE_PLACEHOLDER })}
        {field("whatsapp", "WhatsApp", 20, { placeholder: PHONE_PLACEHOLDER })}
        {field("instagram", "Instagram", 60, { hint: tr("settings.instagram_hint") })}
        <SettingsRow label={tr("settings.work_hours")} htmlFor="cd-hours">
          <Checkbox id="cd-hours" label={tr("settings.work_hours")} checked={hours !== null} onChange={() => set({ work_hours: hours ? null : { from: "10:00", to: "20:00", days_off: [] } })} />
        </SettingsRow>
        {hours && (
          <>
            <SettingsRow label={tr("settings.open_time")} error={errs.hours} reserve>
              <span className="uk-nset-time">
                {tr("kit.from_time")}
                <input className="uk-fp__input" aria-label={tr("settings.opens_at")} aria-invalid={errs.hours ? true : undefined} value={hours.from} maxLength={5} onChange={(e) => set({ work_hours: { ...hours, from: e.target.value } })} />
                {tr("common.to_time")}
                <input className="uk-fp__input" aria-label={tr("settings.closes_at")} aria-invalid={errs.hours ? true : undefined} value={hours.to} maxLength={5} onChange={(e) => set({ work_hours: { ...hours, to: e.target.value } })} />
              </span>
            </SettingsRow>
            <SettingsRow label={tr("settings.days_off")} hint={hours.days_off.length === 0 ? tr("settings.no_days_off") : undefined} reserve>
              <span className="uk-set-units">
                {DAYS.map(([k, name]) => (
                  <label key={k}>
                    <Checkbox label={name} checked={hours.days_off.includes(k)} onChange={() => set({ work_hours: { ...hours, days_off: hours.days_off.includes(k) ? hours.days_off.filter((x) => x !== k) : [...hours.days_off, k] } })} /> {name}
                  </label>
                ))}
              </span>
            </SettingsRow>
          </>
        )}
      </SettingsCard>
      <SettingsCard title={tr("settings.organization")}>
        <SettingsNote>{tr("settings.organization_text")}</SettingsNote>
        <SettingsRow label={tr("settings.legal_form")}>
          <Segmented label={tr("settings.legal_form")} value={d.legal_form} options={FORMS} onChange={(v) => set({ legal_form: v })} />
        </SettingsRow>
        {field("legal_name", tr("settings.legal_name"), 200)}
        <SettingsRow label={tr("settings.vat_payer")} htmlFor="cd-vat">
          <Checkbox id="cd-vat" label={tr("settings.vat_payer")} checked={d.vat_payer} onChange={() => set({ vat_payer: !d.vat_payer })} />
        </SettingsRow>
        {d.vat_payer && (
          <SettingsRow label={tr("settings.vat_rate")} htmlFor="cd-vat-rate" error={errs.vat} reserve>
            <NumberField
              id="cd-vat-rate"
              className="uk-fp__input"
              rules={VAT}
              value={vatText}
              aria-invalid={errs.vat ? true : undefined}
              onChange={(v) => {
                setVat(v);
                const n = parseNumber(v, VAT);
                set({ vat_rate_bp: n === null ? null : Math.round(n * 100) });
              }}
            />
          </SettingsRow>
        )}
        <SettingsNote>{tr("settings.bank_text")}</SettingsNote>
        {field("bank_name", tr("settings.bank"), 120)}
        {field("iban", tr("settings.iban"), 42)}
        {field("bic", tr("settings.bic"), 11)}
        {error && <span className="uk-sp__err" role="alert">{error}</span>}
        <SettingsFoot>
          {done && <span aria-live="polite">{tr("settings.saved")}</span>}
          <Button
            variant="primary"
            disabled={!changed || busy}
            onClick={() => {
              setVat(null);
              void submit(Object.values(errs).every((e) => !e));
            }}
          >
            {tr("kit.save")}
          </Button>
        </SettingsFoot>
      </SettingsCard>
    </>
  );
}
