import { useCallback, useState } from "react";
import {
  currencySign,
  ErrorBanner,
  numberField,
  parseNumber,
  PHONE_PLACEHOLDER,
  phoneError,
  priceDecimals,
  SettingChips,
  SettingField,
  SettingLine,
  SettingPick,
  SettingRange,
  SettingsColumns,
  SettingsGroup,
  SettingsScreen,
  SettingSwitch,
  SettingText,
  Skeleton,
  taxIdError,
  type NumberRules,
  type NumberSettings,
  type SettingOption,
} from "@retail/ui-kit";
import { api, type CompanyDetails, type CompanyView } from "../../api/client";
import { tr } from "../../i18n";
import { SalesCard } from "./SalesCard";
import { SettingsTabs } from "./tabs";
import { useSetting } from "./useSetting";

const TZ_NAMES: Record<string, string> = {
  "Asia/Almaty": tr("settings.tz_almaty"),
  "Asia/Aqtobe": tr("settings.tz_aktobe"),
  "Asia/Aqtau": tr("settings.tz_aktau"),
  "Asia/Atyrau": tr("settings.tz_atyrau"),
  "Asia/Oral": tr("settings.tz_oral"),
  "Asia/Qostanay": tr("settings.tz_kostanay"),
  "Asia/Qyzylorda": tr("settings.tz_kyzylorda"),
};
const DAYS: [string, string][] = [
  ["mon", tr("settings.day_mon")],
  ["tue", tr("settings.day_tue")],
  ["wed", tr("settings.day_wed")],
  ["thu", tr("settings.day_thu")],
  ["fri", tr("settings.day_fri")],
  ["sat", tr("settings.day_sat")],
  ["sun", tr("settings.day_sun")],
];
const FORMS: SettingOption[] = [
  ["kz_ip", tr("settings.form_ip")],
  ["kz_too", tr("settings.form_too")],
];
const LANGS: SettingOption[] = [
  ["ru", tr("settings.lang_ru")],
  ["kk", tr("settings.lang_kk"), tr("kit.soon")],
  ["en", tr("settings.lang_en"), tr("kit.soon")],
];
const DECIMALS: SettingOption[] = [
  ["0", "0"],
  ["1", "1"],
  ["2", "2"],
];
/** Шаг округления в тиынах — подписью в валюте магазина. */
const STEPS = (): SettingOption[] => ["100", "1000", "10000"].map((v): SettingOption => [v, tr("settings.round_to", { step: `${Number(v) / 100} ${currencySign()}` })]);
/** Примеры чисел с 0, 1 и 2 знаками (замечание 310). */
const PRICE_EXAMPLE = ["12 500", "12 500,5", "12 500,50"];
const PERCENT_EXAMPLE = ["12", "12,5", "12,55"];
const VAT: NumberRules = { decimals: 2, min: 0, max: 100, unit: "%" };
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

const hoursError = (from: string, to: string) => (TIME.test(from) && TIME.test(to) && from !== to ? null : tr("settings.hours_error"));
const phoneCheck = (v: string) => (v.trim() ? phoneError(v) : null);
const required = (text: string) => (v: string) => (v.trim() ? null : text);
const taxCheck = (v: string) => (v.trim() ? taxIdError(v) : tr("settings.enter_bin"));

/**
 * «Настройки › Компания» (ТЗ 9.9; ADR-0033, 0068, 0080, 0086): магазин, организация, контакты, числа и регион. Общие
 * для магазина; номера, IBAN и реквизиты проверяет сервер по правилам страны.
 */
export function CompanyPage({ session, canRoles, onNumbers }: { session: string; canRoles: boolean; onNumbers: (n: NumberSettings) => void }) {
  const loadCompany = useCallback(() => api.company(session), [session]);
  const saveCompany = useCallback(
    (c: CompanyView) => api.saveCompany(session, { name: c.name.trim(), tax_id: c.tax_id.trim(), address: c.address?.trim() || null, timezone: c.timezone, new_product_gender: null }),
    [session],
  );
  const loadDetails = useCallback(() => api.companyDetails(session), [session]);
  const saveDetails = useCallback((d: CompanyDetails) => api.saveCompanyDetails(session, d), [session]);
  const loadNumbers = useCallback(() => api.numbers(session), [session]);
  const saveNumbers = useCallback(
    async (n: NumberSettings) => {
      const x = await api.saveNumbers(session, n);
      onNumbers(x);
      return x;
    },
    [session, onNumbers],
  );
  const company = useSetting(loadCompany, saveCompany);
  const details = useSetting(loadDetails, saveDetails);
  const numbers = useSetting(loadNumbers, saveNumbers);
  const c = company.value;
  const d = details.value;
  const n = numbers.value;
  // НДС включили, а ставки ещё нет: сохранять нечего, пока её не введут.
  const [askVat, setAskVat] = useState(false);
  const failed = [company, details, numbers].filter((x) => x.error);
  const hours = d?.work_hours ?? null;
  const setHours = (p: Partial<NonNullable<typeof hours>>) => (hours ? details.put({ work_hours: { ...hours, ...p } }) : Promise.resolve(null));
  const daysOff = DAYS.filter(([k]) => hours?.days_off.includes(k)).map(([, t]) => t.toLowerCase());
  const vatText = d?.vat_rate_bp == null ? "" : numberField(d.vat_rate_bp / 100);
  const vatCheck = (v: string) => (parseNumber(v, VAT) === null ? tr("settings.enter_vat_rate") : null);

  const shop = (
    <SettingsGroup title={tr("settings.store")} hint={tr("settings.store_text")}>
      {!c || !d ? (
        <Skeleton />
      ) : (
        <>
          <SettingText name={tr("common.store_name")} value={c.name} maxLength={120} check={required(tr("settings.enter_store_name"))} onSave={(name) => company.put({ name })} />
          <SettingText name={tr("settings.city")} value={d.city} maxLength={80} check={required(tr("settings.enter_city"))} onSave={(city) => details.put({ city })} />
          <SettingText name={tr("common.address")} value={c.address ?? ""} maxLength={200} onSave={(address) => company.put({ address })} />
          <SettingSwitch
            name={tr("settings.open_time")}
            on={hours !== null}
            hint={hours ? `${hours.from}–${hours.to}, ${daysOff.length ? tr("settings.days_off_list", { days: daysOff.join(", ") }) : tr("settings.no_days_off").toLowerCase()}` : tr("settings.hours_not_set")}
            onSave={(on) => details.put({ work_hours: on ? { from: "10:00", to: "20:00", days_off: [] } : null })}
          >
            {hours && (
              <>
                <SettingRange
                  label={tr("settings.work_time")}
                  labels={[tr("settings.opens_at"), tr("settings.closes_at")]}
                  from={hours.from}
                  to={hours.to}
                  check={hoursError}
                  onSave={([from, to]) => setHours({ from, to })}
                />
                <SettingChips
                  label={tr("settings.days_off")}
                  options={DAYS}
                  selected={hours.days_off}
                  onSave={(days_off) => (days_off.length === DAYS.length ? Promise.resolve(tr("settings.no_work_days")) : setHours({ days_off }))}
                />
              </>
            )}
          </SettingSwitch>
        </>
      )}
    </SettingsGroup>
  );
  const organization = (
    <SettingsGroup title={tr("settings.organization")} hint={tr("settings.organization_text")}>
      {!c || !d ? (
        <Skeleton />
      ) : (
        <>
          <SettingPick name={tr("settings.legal_form")} value={d.legal_form} options={FORMS} onSave={(legal_form) => details.put({ legal_form })} />
          <SettingText name={tr("settings.legal_name")} value={d.legal_name} maxLength={200} onSave={(legal_name) => details.put({ legal_name })} />
          {/* Старый БИН с ошибкой виден сразу, но остальное сохранять не мешает (замечание 234). */}
          <SettingText
            name={tr("common.bin_iin")}
            summary={taxIdError(c.tax_id) ? `${c.tax_id} · ${taxIdError(c.tax_id)}` : undefined}
            value={c.tax_id}
            maxLength={12}
            hint={tr("settings.bin_hint")}
            check={taxCheck}
            onSave={(tax_id) => company.put({ tax_id })}
          />
          <SettingLine
            name={tr("settings.vat_payer")}
            summary={d.vat_payer ? tr("settings.vat_is", { rate: vatText }) : askVat ? tr("settings.enter_vat_rate") : tr("kit.no")}
            on={d.vat_payer || askVat}
            onSwitch={() => {
              if (d.vat_payer) void details.put({ vat_payer: false });
              setAskVat(!d.vat_payer && !askVat);
            }}
          >
            <SettingField
              label={tr("settings.vat_rate")}
              numeric
              unit="%"
              value={vatText}
              check={vatCheck}
              onSave={async (v) => {
                const rate = parseNumber(v, VAT);
                if (rate === null) return tr("settings.enter_vat_rate");
                const failure = await details.put({ vat_payer: true, vat_rate_bp: Math.round(rate * 100) });
                if (failure === null) setAskVat(false);
                return failure;
              }}
            />
          </SettingLine>
        </>
      )}
    </SettingsGroup>
  );
  const bank = (
    <SettingsGroup title={tr("settings.bank_details")} hint={tr("settings.bank_text")}>
      {!d ? (
        <Skeleton />
      ) : (
        <>
          <SettingText name={tr("settings.bank")} value={d.bank_name ?? ""} maxLength={120} onSave={(v) => details.put({ bank_name: v || null })} />
          <SettingText name={tr("settings.iban")} value={d.iban ?? ""} maxLength={42} onSave={(v) => details.put({ iban: v || null })} />
          <SettingText name={tr("settings.bic")} value={d.bic ?? ""} maxLength={11} onSave={(v) => details.put({ bic: v || null })} />
        </>
      )}
    </SettingsGroup>
  );
  const contacts = (
    <SettingsGroup title={tr("settings.contacts")} hint={tr("settings.contacts_text")}>
      {!d ? (
        <Skeleton />
      ) : (
        <>
          <SettingText name={tr("common.phone")} value={d.phone ?? ""} maxLength={20} placeholder={PHONE_PLACEHOLDER} check={phoneCheck} onSave={(v) => details.put({ phone: v || null })} />
          <SettingText name="WhatsApp" value={d.whatsapp ?? ""} maxLength={20} placeholder={PHONE_PLACEHOLDER} check={phoneCheck} onSave={(v) => details.put({ whatsapp: v || null })} />
          <SettingText name="Instagram" value={d.instagram ?? ""} maxLength={60} hint={tr("settings.instagram_hint")} onSave={(v) => details.put({ instagram: v || null })} />
        </>
      )}
    </SettingsGroup>
  );
  const rounding = (
    <SettingsGroup title={tr("settings.numbers_rounding")} hint={tr("settings.for_all_computers")}>
      {!n ? (
        <Skeleton />
      ) : (
        <>
          <SettingPick
            name={tr("settings.price_decimals")}
            value={String(priceDecimals(n))}
            options={DECIMALS}
            summary={tr("settings.decimals_example", { n: priceDecimals(n), example: `${PRICE_EXAMPLE[priceDecimals(n)]} ${currencySign()}` })}
            hint={tr("settings.price_decimals_hint")}
            onSave={(v) => numbers.put({ tiyn: v !== "0", price_decimals: Number(v) })}
          />
          <SettingPick
            name={tr("settings.percent_decimals")}
            value={String(n.percent_decimals)}
            options={DECIMALS}
            summary={tr("settings.decimals_example", { n: n.percent_decimals, example: `${PERCENT_EXAMPLE[n.percent_decimals] ?? ""} %` })}
            hint={tr("settings.percent_decimals_hint")}
            onSave={(v) => numbers.put({ percent_decimals: Number(v) })}
          />
          <SettingPick name={tr("settings.price_rounding")} value={String(n.revalue_step)} options={STEPS()} hint={tr("settings.price_rounding_hint")} onSave={(v) => numbers.put({ revalue_step: Number(v) })} />
          <SettingLine name={tr("settings.qty_decimals")} summary={tr("settings.qty_decimals_hint")} />
        </>
      )}
    </SettingsGroup>
  );
  const region = (
    <SettingsGroup title={tr("settings.region")} hint={tr("settings.region_text")}>
      {!c ? (
        <Skeleton />
      ) : (
        <>
          <SettingLine name={tr("common.country")} summary={c.region.country} />
          <SettingLine name={tr("settings.currency")} summary={`${c.region.currency_name} (${c.region.currency_code})`} />
          <SettingPick
            name={tr("settings.time_zone")}
            value={c.timezone}
            options={c.region.timezones.map((z): SettingOption => [z, TZ_NAMES[z] ?? z])}
            onSave={(timezone) => company.put({ timezone })}
          />
          <SettingPick name={tr("settings.app_language")} value="ru" options={LANGS} hint={tr("settings.default_language")} onSave={() => Promise.resolve(null)} />
        </>
      )}
    </SettingsGroup>
  );
  return (
    <SettingsScreen tabs={<SettingsTabs current="company" company roles={canRoles} />}>
      {failed.map((x) => (
        <ErrorBanner key={x.error} message={x.error ?? ""} onRetry={() => failed.forEach((f) => void f.reload())} />
      ))}
      <SettingsColumns
        left={
          <>
            {shop}
            {organization}
            {bank}
          </>
        }
        right={
          <>
            <SalesCard session={session} />
            {contacts}
            {rounding}
            {region}
          </>
        }
      />
    </SettingsScreen>
  );
}
