import { useCallback, useState } from "react";
import {
  LogoEditor,
  packCrop,
  prepareLogo,
  ProfileHead,
  unpackCrop,
  type LogoCrop,
  currencySign,
  ErrorBanner,
  formatPhone,
  numberField,
  parseNumber,
  PHONE_PLACEHOLDER,
  phoneError,
  phoneText,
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
  taxIdForm,
  type NumberRules,
  type NumberSettings,
  type SettingOption,
} from "@retail/ui-kit";
import { api, type CompanyDetails, type CompanyLogo, type CompanyView, type Me } from "../../api/client";
import { tr } from "../../i18n";
import { usePhotos } from "../stock/receipt/photos";
import { DAYS } from "./days";
import { SalesCard } from "./SalesCard";
import { StartCard } from "./StartCard";
import { SettingsTabs } from "./tabs";
import { useSetting } from "./useSetting";

const FORMS: SettingOption[] = [
  ["kz_ip", tr("settings.form_ip")],
  ["kz_too", tr("settings.form_too")],
];
/** Шаг округления в тиынах — подписью в валюте магазина. */
const STEPS = (): SettingOption[] => ["100", "1000", "10000"].map((v): SettingOption => [v, tr("settings.round_to", { step: `${Number(v) / 100} ${currencySign()}` })]);
/** Знаки после запятой, 0–2, — сразу примером числа (замечание 310, ADR-0086 п. 8). */
const PRICES = (): SettingOption[] => ["12 500", "12 500,5", "12 500,50"].map((v, i): SettingOption => [String(i), `${v} ${currencySign()}`]);
const PERCENTS: SettingOption[] = ["12", "12,5", "12,55"].map((v, i): SettingOption => [String(i), `${v} %`]);
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

const hoursError = (from: string, to: string) => (TIME.test(from) && TIME.test(to) && from !== to ? null : tr("settings.hours_error"));
/** Форма в начале наименования: «ТОО «Обувь»» — `too`. */
const nameForm = (v: string) => ({ [tr("settings.form_ip")]: "ip", [tr("settings.form_too")]: "too" })[v.trim().split(/\s/)[0]?.toUpperCase() ?? ""] ?? null;
const phoneCheck = (v: string) => (v.trim() ? phoneError(v) : null);
const required = (text: string) => (v: string) => (v.trim() ? null : text);
const taxCheck = (v: string) => (v.trim() ? taxIdError(v) : tr("settings.enter_bin"));

/**
 * «Настройки › Профиль компании» (ТЗ 9.9; ADR-0033, 0068, 0080, 0086, 0089): логотип, магазин, организация, контакты,
 * числа и регион. Общие для магазина; номера, IBAN и реквизиты проверяет сервер по правилам страны.
 */
export function CompanyPage({ session, canRoles, onNumbers, onStore }: { session: string; canRoles: boolean; onNumbers: (n: NumberSettings) => void; onStore: (p: Partial<Pick<Me, "store_name" | "store_logo" | "store_look">>) => void }) {
  const loadCompany = useCallback(() => api.company(session), [session]);
  const saveCompany = useCallback(
    async (c: CompanyView) => {
      const saved = await api.saveCompany(session, { name: c.name.trim(), tax_id: c.tax_id.trim(), address: c.address?.trim() || null, timezone: c.timezone, new_product_gender: null });
      onStore({ store_name: saved.name });
      return saved;
    },
    [session, onStore],
  );
  const loadLogo = useCallback(() => api.companyLogo(session), [session]);
  const saveLogo = useCallback(
    async (l: CompanyLogo) => {
      const saved = await api.saveCompanyLogo(session, l);
      onStore({ store_logo: saved.logo_file_id });
      return saved;
    },
    [session, onStore],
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
  const logo = useSetting(loadLogo, saveLogo);
  const l = logo.value;
  const [logoUrl, sourceUrl] = usePhotos(session, [l?.logo_file_id ?? null, l?.source_file_id ?? null]);
  // Окно кадра: новый файл или уже загруженный исходник.
  const [editor, setEditor] = useState<{ src: string; file: Blob | null; crop: LogoCrop | null } | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const closeEditor = () => {
    if (editor?.file) URL.revokeObjectURL(editor.src);
    setEditor(null);
    setLogoError(null);
  };
  const pickLogo = async (f: File) => {
    const file = await prepareLogo(f);
    setLogoError(file ? null : tr("kit.logo_bad_file"));
    if (file) setEditor({ src: URL.createObjectURL(file), file, crop: null });
  };
  const putLogo = async (round: Blob, crop: LogoCrop) => {
    setSaving(true);
    const failure = await logo.run(async (cur) => {
      const source = editor?.file ? (await api.uploadFile(session, editor.file)).id : cur.source_file_id;
      return saveLogo({ logo_file_id: (await api.uploadFile(session, round)).id, source_file_id: source, crop: packCrop(crop) });
    });
    setSaving(false);
    if (failure === null) closeEditor();
    else setLogoError(failure);
  };
  const failed = [company, details, numbers, logo].filter((x) => x.error);
  const hours = d?.work_hours ?? null;
  const setHours = (p: Partial<NonNullable<typeof hours>>) => (hours ? details.put({ work_hours: { ...hours, ...p } }) : Promise.resolve(null));
  const daysOff = DAYS.filter(([k]) => hours?.days_off.includes(k)).map(([, t]) => t.toLowerCase());
  // Сменили форму — наименование и номер должны ей отвечать (замечание 590); сохранять не мешает.
  const form = d?.legal_form === "kz_too" ? "too" : "ip";
  const formName = tr(form === "too" ? "settings.form_too" : "settings.form_ip");
  const badName = d && nameForm(d.legal_name) !== null && nameForm(d.legal_name) !== form ? tr("settings.name_other_form", { form: formName }) : null;
  const ownTax = c ? taxIdForm(c.tax_id) : null;
  const taxNote = c ? (taxIdError(c.tax_id) ?? (ownTax && ownTax !== form ? tr(form === "too" ? "settings.need_bin" : "settings.need_iin") : null)) : null;
  const vatMax = (c?.region.vat_rate_bp ?? 0) / 100;
  const vatRules: NumberRules = { decimals: 2, min: 0, max: vatMax, unit: "%" };
  const vatText = d?.vat_rate_bp == null ? "" : numberField(d.vat_rate_bp / 100);
  const vatCheck = (v: string) => (parseNumber(v, vatRules) === null ? tr("settings.vat_rate_range", { max: vatMax }) : null);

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
          <SettingText name={tr("settings.legal_name")} summary={badName ? `${d.legal_name} · ${badName}` : undefined} value={d.legal_name} maxLength={200} check={required(tr("settings.enter_legal_name"))} onSave={(legal_name) => details.put({ legal_name })} />
          {/* Старый БИН с ошибкой виден сразу, но остальное сохранять не мешает (замечание 234). */}
          <SettingText
            name={tr("common.bin_iin")}
            summary={taxNote ? `${c.tax_id} · ${taxNote}` : undefined}
            value={c.tax_id}
            maxLength={12}
            hint={tr("settings.bin_hint")}
            check={taxCheck}
            onSave={(tax_id) => company.put({ tax_id })}
          />
        </>
      )}
    </SettingsGroup>
  );
  const bank = (
    <SettingsGroup title={tr("settings.bank_details")} hint={tr("settings.bank_text")}>
      {!c || !d ? (
        <Skeleton />
      ) : (
        <>
          {/* Включили — сразу сохраняется основная ставка страны, её можно поменять (замечание 589). */}
          <SettingSwitch
            name={tr("settings.vat_payer")}
            on={d.vat_payer}
            hint={d.vat_payer ? tr("settings.vat_is", { rate: vatText }) : tr("kit.no")}
            onSave={(on) => details.put({ vat_payer: on, vat_rate_bp: on ? c.region.vat_rate_bp : null })}
          >
            <SettingField
              label={tr("settings.vat_rate")}
              numeric
              unit="%"
              value={vatText}
              check={vatCheck}
              onSave={(v) => details.put({ vat_rate_bp: Math.round((parseNumber(v, vatRules) ?? 0) * 100) })}
            />
          </SettingSwitch>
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
          <SettingText name={tr("common.phone")} value={formatPhone(d.phone)} maxLength={20} placeholder={PHONE_PLACEHOLDER} clean={phoneText} check={phoneCheck} onSave={(v) => details.put({ phone: v || null })} />
          <SettingText name="WhatsApp" value={formatPhone(d.whatsapp)} maxLength={20} placeholder={PHONE_PLACEHOLDER} clean={phoneText} check={phoneCheck} onSave={(v) => details.put({ whatsapp: v || null })} />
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
            options={PRICES()}
            hint={tr("settings.price_decimals_hint")}
            onSave={(v) => numbers.put({ tiyn: v !== "0", price_decimals: Number(v) })}
          />
          <SettingPick
            name={tr("settings.percent_decimals")}
            value={String(n.percent_decimals)}
            options={PERCENTS}
            hint={tr("settings.percent_decimals_hint")}
            onSave={(v) => numbers.put({ percent_decimals: Number(v) })}
          />
          <SettingPick name={tr("settings.price_rounding")} value={String(n.revalue_step)} options={STEPS()} hint={tr("settings.price_rounding_hint")} onSave={(v) => numbers.put({ revalue_step: Number(v) })} />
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
          <SettingLine name={tr("settings.time_zone")} summary={tr("settings.one_time_zone")} />
          <SettingLine name={tr("settings.app_language")} summary={tr("settings.lang_ru")} />
        </>
      )}
    </SettingsGroup>
  );
  return (
    <SettingsScreen tabs={<SettingsTabs current="company" company roles={canRoles} />}>
      {failed.map((x) => (
        <ErrorBanner key={x.error} message={x.error ?? ""} onRetry={() => failed.forEach((f) => void f.reload())} />
      ))}
      {c && d && (
        <ProfileHead
          name={c.name}
          line={[d.city, d.legal_name].filter(Boolean).join(" · ")}
          logo={logoUrl}
          loading={l === null}
          error={editor ? null : logoError}
          onPick={(f) => void pickLogo(f)}
          onEdit={l?.crop && sourceUrl ? () => setEditor({ src: sourceUrl, file: null, crop: l.crop && unpackCrop(l.crop) }) : undefined}
          onRemove={() => void logo.put({ logo_file_id: null, source_file_id: null, crop: null }).then(setLogoError)}
        />
      )}
      {editor && <LogoEditor src={editor.src} crop={editor.crop} error={logoError} busy={saving} onClose={closeEditor} onSave={(b, crop) => void putLogo(b, crop)} />}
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
            {c && <StartCard session={session} name={c.name} logo={logoUrl} onStore={onStore} />}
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
