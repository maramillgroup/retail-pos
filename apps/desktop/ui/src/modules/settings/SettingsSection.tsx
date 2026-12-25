import { useEffect, useState } from "react";
import {
  Banner,
  Button,
  ConfirmDialog,
  currencySign,
  ErrorBanner,
  PickList,
  scrollToFirstError,
  Skeleton,
  taxIdError,
  useLeaveGuard,
  type NumberSettings,
  SettingsScreen,
  SettingsCard,
  SettingsRow,
  SettingsFoot,
  SettingsNote,
  Checkbox,
  Segmented,
  CheckReceipt,
  listPrinters,
  localRetry,
  type SystemPrinter,
  priceDecimals,
  setPinFree,
} from "@retail/ui-kit";
import { api, isLocalServer, type CompanyView, type OfflineTest, type ReceiptSettings, type SecuritySettings, type UnitView } from "../../api/client";
import { recheckLink, RESTORED_EVENT, useLink } from "../../api/link";
import { sizeOf, useReceiptLook } from "../pos/receiptLook";
import { prefs, type AfterPay } from "../../app/prefs";
import { PrintArea } from "../../app/PrintArea";
import { printReceipt } from "../pos/receiptPrint";
import { LabelPrinterCard, PrintCards, printerOptions } from "./PrintCards";
import { BackupCards, LinkCards } from "./BackupCards";
import { DetailsCard } from "./DetailsCard";
import { SalesCard } from "./SalesCard";
import { SecurityPage } from "./SecurityPage";
import { RolesPage } from "./Roles";
import { CustomersPage } from "./CustomersPage";
import { SettingsAccess, SettingsTabs, settingsTabs } from "./tabs";
import { replaceHash } from "../../app/nav";
import { tr } from "../../i18n";

/** «Настройки»: вкладка — по адресу, без адреса или без права — первая доступная сотруднику. */
export function SettingsSection({
  session,
  permissions,
  onLock,
  onNumbers,
  onSecurity,
  onUnlink,
  owner,
  storeName,
}: {
  session: string;
  permissions: string[];
  owner: boolean;
  onLock: (reason: string | null) => void;
  onNumbers: (n: NumberSettings) => void;
  onSecurity: (s: SecuritySettings) => void;
  onUnlink: (revoked?: boolean) => Promise<void>;
  storeName: string;
}) {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const company = permissions.includes("settings.company");
  const roles = permissions.includes("settings.roles");
  // Свой PIN-код — в «Мой профиль» (замечание 139 к b1.6); «Связь и копии» — по праву «Компания», отвязка — PIN-кодом
  // владельца (замечание 303). Вкладки без права нет — открывается первая доступная (замечание 345, ADR-0081).
  const tabs = settingsTabs(permissions).filter((t) => t.href);
  const open = tabs.find((t) => t.href && hash.startsWith(t.href)) ?? tabs[0];
  // «Уведомления», «Помощник» и «Внешний вид» показывает каркас по своему адресу.
  const elsewhere = ["notify", "assist", "look"].includes(open.key) ? open.href : null;
  useEffect(() => {
    if (elsewhere) replaceHash(elsewhere);
  }, [elsewhere]);
  const page =
    open.key === "sync" ? (
      <SyncPage session={session} owner={owner} roles={roles} canRestore={permissions.includes("settings.backup.restore")} storeName={storeName} onUnlink={onUnlink} />
    ) : open.key === "security" ? (
      <SecurityPage session={session} company={company} roles={roles} onSecurity={onSecurity} />
    ) : open.key === "print" ? (
      <PrintPage session={session} roles={roles} company={company} />
    ) : open.key === "customers" ? (
      <CustomersPage session={session} storeName={storeName} roles={roles} />
    ) : open.key === "roles" ? (
      <RolesPage session={session} onLock={onLock} canCompany={company} />
    ) : open.key === "company" ? (
      <CompanyPage session={session} canRoles={roles} onNumbers={onNumbers} />
    ) : null;
  return <SettingsAccess.Provider value={permissions}>{page}</SettingsAccess.Provider>;
}

const UNIT_WORDS: Record<string, string> = { pair: tr("settings.unit_pairs"), pcs: tr("settings.unit_pieces"), set: tr("settings.unit_sets") };

const STEPS = (): [string, string][] => [
  ["100", `1 ${currencySign()}`],
  ["1000", `10 ${currencySign()}`],
  ["10000", `100 ${currencySign()}`],
];

/**
 * «Настройки › Компания» — группа «Числа и округление» (замечания 1 к b1.3, ADR-0033): тиыны в ценах, знаки
 * процентов, округление цены по проценту в переоценке; знаки количества — у единиц (пара, штука, комплект — 0).
 * Остальные поля макета Company появятся вместе с ним.
 */
/** Примеры под полями «Числа» (замечание 310). */
const PRICE_EXAMPLE = ["12 500", "12 500,5", "12 500,50"];
const PERCENT_EXAMPLE = ["12", "12,5", "12,55"];

function CompanyPage({ session, canRoles, onNumbers }: { session: string; canRoles: boolean; onNumbers: (n: NumberSettings) => void }) {
  const [saved, setSaved] = useState<NumberSettings | null>(null);
  const [n, setN] = useState<NumberSettings | null>(null);
  const [units, setUnits] = useState<UnitView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const load = () => {
    setError(null);
    void Promise.all([api.numbers(session), api.references(session)])
      .then(([x, refs]) => {
        setSaved(x);
        setN(x);
        setUnits(refs.units);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : tr("settings.load_failed")));
  };
  useEffect(load, [session]);
  const changed = Boolean(n && saved && JSON.stringify(n) !== JSON.stringify(saved));
  // Уход на «Роли» или в другой раздел с несохранённым — вопрос (замечание 6 к b1.4).
  useLeaveGuard(changed);
  const set = (p: Partial<NumberSettings>) => {
    setDone(false);
    setN((x) => (x ? { ...x, ...p } : x));
  };
  const save = async () => {
    if (!n) return;
    setBusy(true);
    setError(null);
    try {
      const x = await api.saveNumbers(session, n);
      setSaved(x);
      setN(x);
      onNumbers(x);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsScreen tabs={<SettingsTabs current="company" company roles={canRoles} />} lead={tr("settings.lead")}>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <RegionCard session={session} />
      <DetailsCard session={session} />
      <SalesCard session={session} />
      <SettingsCard title={tr("settings.numbers_rounding")}>
        {!n ? (
          <Skeleton />
        ) : (
          <>
              {/* Без «тиын» в тексте: знаки после запятой, знак валюты — из настроек (замечание 35 к b1.6). */}
            {/* Знаки — выбором 0 / 1 / 2, пример — строкой под полем (ADR-0044 п. 2, замечание 310). */}
            <SettingsRow
              label={tr("settings.price_decimals")}
              hint={tr("settings.price_decimals_hint", { n: PRICE_EXAMPLE[priceDecimals(n)], currencySign: currencySign() })}
            >
              <PickList
                label={tr("settings.price_decimals")}
                value={String(priceDecimals(n))}
                options={[
                  ["0", "0"],
                  ["1", "1"],
                  ["2", "2"],
                ]}
                onChange={(v) => set({ tiyn: v !== "0", price_decimals: Number(v) })}
              />
            </SettingsRow>
            <SettingsRow label={tr("settings.percent_decimals")} hint={tr("settings.percent_decimals_hint", { percentDecimals: PERCENT_EXAMPLE[n.percent_decimals] ?? "" })}>
              <PickList
                label={tr("settings.percent_decimals")}
                value={String(n.percent_decimals)}
                options={[
                  ["0", "0"],
                  ["1", "1"],
                  ["2", "2"],
                ]}
                onChange={(v) => set({ percent_decimals: Number(v) })}
              />
            </SettingsRow>
            <SettingsRow label={tr("settings.price_rounding")} hint={tr("settings.price_rounding_hint")}>
              <PickList label={tr("settings.price_rounding")} value={String(n.revalue_step)} options={STEPS()} onChange={(v) => set({ revalue_step: Number(v) })} />
              {/* Шаг округления не спорит с «знаками после запятой» (замечание 106 к b1.6). */}
            </SettingsRow>
            <SettingsRow label={tr("settings.qty_decimals")} hint={tr("settings.qty_decimals_hint")}>
              <span className="uk-set-units" aria-label={tr("settings.qty_decimals_by_unit")}>
                {units.map((u) => (
                  <span key={u.code}>
                    {/* Полными словами: «штуки», «комплекты» (замечание 106 к b1.6). */}
                    {UNIT_WORDS[u.code] ?? u.name_short} — 0
                  </span>
                ))}
              </span>
            </SettingsRow>
            <SettingsFoot>
              {done && !changed && <span aria-live="polite">{tr("settings.saved")}</span>}
              <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
                {tr("kit.save")}
              </Button>
            </SettingsFoot>
          </>
        )}
      </SettingsCard>
    </SettingsScreen>
  );
}

/**
 * Средства проверки — «Имитация отсутствия связи» (задача 442) и «Проверка без PIN-кодов» (ADR-0079): только владельцу и
 * только с сервером разработки; работают и без связи.
 */
function TestRows({ session }: { session: string }) {
  const [test, setTest] = useState<OfflineTest | null>(null);
  const [error, setError] = useState<{ at: "offline" | "pin"; text: string } | null>(null);
  const { offline } = useLink();
  useEffect(() => {
    api.offlineTest().then(setTest, () => undefined);
  }, [offline]);
  if (!test?.available) return null;
  const run = async (at: "offline" | "pin", change: () => Promise<OfflineTest>, then: (t: OfflineTest) => void) => {
    setError(null);
    try {
      const next = await change();
      setTest(next);
      then(next);
    } catch (e) {
      setError({ at, text: e instanceof Error ? e.message : tr("common.save_failed") });
    }
  };
  const toggleOffline = () =>
    run("offline", () => (test.on ? api.stopOfflineTest() : api.startOfflineTest(session)), (t) => void recheckLink(t.on));
  const togglePin = () => run("pin", () => api.setPinFree(session, !test.pin_free), (t) => setPinFree(t.pin_free));
  return (
    <>
      <SettingsRow label={tr("settings.offline_test")} htmlFor="offline-test" hint={tr("settings.offline_test_hint")} error={error?.at === "offline" ? error.text : null}>
        <Checkbox id="offline-test" label={tr("settings.offline_test")} checked={test.on} onChange={() => void toggleOffline()} />
      </SettingsRow>
      <SettingsRow label={tr("settings.pin_free")} htmlFor="pin-free" hint={tr("settings.pin_free_hint")} error={error?.at === "pin" ? error.text : null}>
        <Checkbox id="pin-free" label={tr("settings.pin_free")} checked={test.pin_free} onChange={() => void togglePin()} />
      </SettingsRow>
    </>
  );
}

/** «Настройки › Связь и копии»: «Отвязать этот компьютер» — только владелец, с PIN-кодом (замечание 62 к b1.6). */
function SyncPage({ session, owner, roles, canRestore, storeName, onUnlink }: { session: string; owner: boolean; roles: boolean; canRestore: boolean; storeName: string; onUnlink: (revoked?: boolean) => Promise<void> }) {
  const [ask, setAsk] = useState(false);
  const { localFailed } = useLink();
  return (
    <SettingsScreen tabs={<SettingsTabs current="sync" company roles={roles} />} lead={tr("settings.sync_lead")}>
      <LinkCards session={session} />
      <BackupCards session={session} canRestore={canRestore} onRestored={() => window.dispatchEvent(new Event(RESTORED_EVENT))} />
      <SettingsCard title={tr("settings.this_computer")}>
        <SettingsNote>{tr("settings.computer_linked_before")}{storeName}{tr("settings.computer_linked_after")}</SettingsNote>
        {localFailed && (
          <Banner kind="warn" action={<Button onClick={() => void localRetry()}>{tr("settings.local_retry")}</Button>}>
            {tr("settings.local_failed")}
          </Banner>
        )}
        {owner && isLocalServer() && <TestRows session={session} />}
        <SettingsFoot>
          <Button variant="danger" onClick={() => setAsk(true)}>
            {tr("settings.unlink_computer")}
          </Button>
        </SettingsFoot>
      </SettingsCard>
      {ask && (
        <ConfirmDialog
          anyone
          variant="pin"
          title={tr("settings.unlink_computer_question")}
          text={tr("settings.unlink_computer_text", { storeName })}
          okLabel={tr("common.unlink")}
          onConfirm={async (by) => {
            await api.unlinkDeviceByOwner(session, by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code });
            await onUnlink(true);
          }}
          onClose={() => setAsk(false)}
        />
      )}
    </SettingsScreen>
  );
}

const SIZES: [string, string][] = [
  ["s", tr("settings.size_small")],
  ["m", tr("settings.size_normal")],
  ["l", tr("settings.size_large")],
];

/**
 * «Чек» (ТЗ §10.3, ADR-0039 п. 2; замечание 376): текст внизу чека, размер текста, логотип — общие для магазина,
 * меняет право «Компания»; образец рядом меняется сразу.
 */
function ReceiptCard({ session, canEdit, tape }: { session: string; canEdit: boolean; tape: 80 | 58 }) {
  const [look, setSaved] = useReceiptLook(session);
  const [draft, setDraft] = useState<ReceiptSettings | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (look && !draft) setDraft(look.settings);
  }, [look, draft]);
  if (!look || !draft) return <SettingsCard title={tr("kit.check")}><Skeleton /></SettingsCard>;
  const edit = (p: Partial<ReceiptSettings>) => {
    setDraft({ ...draft, ...p });
    setDone(false);
  };
  const changed = JSON.stringify(draft) !== JSON.stringify(look.settings);
  const footerErr = draft.footer.trim().length > 200 ? tr("settings.check_footer_max") : null;
  const shownLogo = logoUrl === undefined ? look.logo : logoUrl;
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setError(tr("settings.logo_type"));
    setError(null);
    try {
      const ref = await api.uploadFile(session, f);
      edit({ logo_file_id: ref.id });
      setLogoUrl(URL.createObjectURL(f));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("settings.logo_failed"));
    }
  };
  const save = async () => {
    if (footerErr) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.saveReceiptSettings(session, draft);
      setSaved(r);
      setDraft(r);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
    } finally {
      setBusy(false);
    }
  };
  return (
    // Рядом образец чека: карточка — на всю ширину, «Текст внизу чека» — под подписью (замечание 413).
    <SettingsCard title={tr("kit.check")} wide>
      <SettingsNote>{tr("settings.check_look_hint")}</SettingsNote>
      <div className="uk-set-rcpt">
        <div className="uk-set-rcpt__form">
          <SettingsRow label={tr("settings.check_footer")} htmlFor="rcpt-footer" error={footerErr} reserve stack>
            <input id="rcpt-footer" className="uk-fp__input" maxLength={240} readOnly={!canEdit} value={draft.footer} aria-invalid={footerErr ? true : undefined} onChange={(e) => edit({ footer: e.target.value })} />
          </SettingsRow>
          <SettingsRow label={tr("settings.text_size")}>
            <Segmented label={tr("settings.check_text_size")} value={draft.text_size} options={SIZES} onChange={(v) => edit({ text_size: v })} />
          </SettingsRow>
          <SettingsRow label={tr("settings.logo")} hint={tr("settings.logo_hint")}>
            <span className="uk-set-rcpt__logo">
              {canEdit && (
                <label className="uk-btn uk-btn--secondary">
                  {draft.logo_file_id ? tr("settings.replace_logo") : tr("settings.upload_logo")}
                  <input type="file" accept="image/png,image/jpeg" className="uk-visually-hidden" onChange={(e) => void upload(e.target.files?.[0])} />
                </label>
              )}
              {canEdit && draft.logo_file_id && (
                <Button
                  variant="text"
                  onClick={() => {
                    edit({ logo_file_id: null });
                    setLogoUrl(null);
                  }}
                >
                  {tr("kit.remove")}
                </Button>
              )}
              {!draft.logo_file_id && !canEdit && tr("settings.no_logo")}
            </span>
          </SettingsRow>
          <SettingsRow label={tr("settings.return_copy")} htmlFor="rcpt-return-copy" hint={tr("settings.return_copy_hint")}>
            <Checkbox id="rcpt-return-copy" label={tr("settings.return_copy")} checked={draft.return_copy} disabled={!canEdit} onChange={() => edit({ return_copy: !draft.return_copy })} />
          </SettingsRow>
          {error && <span className="uk-sp__err" role="alert">{error}</span>}
          {canEdit && (
            <SettingsFoot>
              {done && !changed && <span aria-live="polite">{tr("settings.saved")}</span>}
              <Button variant="primary" disabled={!changed || busy || Boolean(footerErr)} onClick={() => void save()}>
                {tr("kit.save")}
              </Button>
            </SettingsFoot>
          )}
        </div>
        <div className="uk-set-rcpt__sample" aria-label={tr("settings.check_sample")}>
          <CheckReceipt
            tape={tape}
            store={tr("settings.demo_store")}
            title={tr("settings.sample_check_no")}
            meta={["21.12.2026, 14:05", tr("settings.sample_cashier")]}
            lines={[{ name: tr("settings.sample_product"), qty: 1, price: "24 000 ₸", amount: "24 000 ₸" }]}
            totals={[[tr("kit.total"), "24 000 ₸"], [tr("common.in_cash"), "24 000 ₸"]]}
            footer={draft.footer.trim() || undefined}
            logo={draft.logo_file_id ? shownLogo : null}
            size={sizeOf(draft.text_size)}
          />
        </div>
      </div>
    </SettingsCard>
  );
}

const TZ_NAMES: Record<string, string> = {
  "Asia/Almaty": tr("settings.tz_almaty"),
  "Asia/Aqtobe": tr("settings.tz_aktobe"),
  "Asia/Aqtau": tr("settings.tz_aktau"),
  "Asia/Atyrau": tr("settings.tz_atyrau"),
  "Asia/Oral": tr("settings.tz_oral"),
  "Asia/Qostanay": tr("settings.tz_kostanay"),
  "Asia/Qyzylorda": tr("settings.tz_kyzylorda"),
};

/**
 * «Магазин и регион» (ТЗ §9.9; замечание 36 к b1.6): название, БИН/ИИН, адрес, часовой пояс — правка по праву
 * «Компания»; страна и валюта — из пакета страны, только просмотр (несколько валют — этап 2, §2.15); язык программы
 * и чека — русский, казахский — «скоро».
 */
function RegionCard({ session }: { session: string }) {
  const [c, setC] = useState<CompanyView | null>(null);
  const [f, setF] = useState({ name: "", tax_id: "", address: "", timezone: "" });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const adopt = (x: CompanyView) => {
    setC(x);
    setF({ name: x.name, tax_id: x.tax_id, address: x.address ?? "", timezone: x.timezone });
    // Старый БИН с ошибкой — сразу виден у поля, но остальное сохранять не мешает (замечание 234).
    setErrs({ tax_id: taxIdError(x.tax_id) ?? "" });
  };
  useEffect(() => {
    void api
      .company(session)
      .then(adopt)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : tr("settings.store_load_failed")));
  }, [session]);
  const changed = Boolean(c && (f.name !== c.name || f.tax_id !== c.tax_id || f.address !== (c.address ?? "") || f.timezone !== c.timezone));
  useLeaveGuard(changed);
  const check = (k: string): string | null => (k === "name" ? (f.name.trim() ? null : tr("settings.enter_store_name")) : k === "tax_id" ? taxIdError(f.tax_id) ?? (f.tax_id.trim() ? null : tr("settings.enter_bin")) : null);
  const set = (k: keyof typeof f, v: string) => {
    setDone(false);
    setF((x) => ({ ...x, [k]: v }));
    setErrs((e) => ({ ...e, [k]: "" }));
  };
  const save = async () => {
    const e: Record<string, string> = {};
    for (const k of ["name", "tax_id"]) {
      const m = check(k);
      if (m) e[k] = m;
    }
    setErrs(e);
    // Неизменённый старый БИН с ошибкой не блокирует сохранение остального — ошибка остаётся у поля.
    const blocking = Object.entries(e).filter(([k, m]) => m && !(k === "tax_id" && f.tax_id === c?.tax_id));
    if (blocking.length) return scrollToFirstError();
    setBusy(true);
    setError(null);
    try {
      adopt(await api.saveCompany(session, { name: f.name.trim(), tax_id: f.tax_id.trim(), address: f.address.trim() || null, timezone: f.timezone, new_product_gender: null }));
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("common.save_failed"));
    } finally {
      setBusy(false);
    }
  };
  const field = (k: "name" | "tax_id" | "address", label: string, max: number) => (
    <SettingsRow label={label} htmlFor={`co-${k}`} error={errs[k] || null} reserve>
      <input
        id={`co-${k}`}
        className="uk-fp__input"
        value={f[k]}
        maxLength={max}
        aria-invalid={errs[k] ? true : undefined}
        onChange={(e) => set(k, e.target.value)}
        onBlur={() => setErrs((x) => ({ ...x, [k]: check(k) ?? "" }))}
      />
    </SettingsRow>
  );
  return (
    <SettingsCard title={tr("settings.store_region")}>
      {error && <span className="uk-sp__err" role="alert">{error}</span>}
      {!c ? (
        <Skeleton />
      ) : (
        <>
          {field("name", tr("common.store_name"), 120)}
          {field("tax_id", tr("common.bin_iin"), 12)}
          {field("address", tr("common.address"), 200)}
          {/* Выбором, а не текстом: доступный вариант и серые «скоро» (замечание 160). */}
          <SettingsRow label={tr("common.country")}>
            <PickList label={tr("common.country")} value="country" options={[["country", c.region.country]]} onChange={() => undefined} />
          </SettingsRow>
          <SettingsRow label={tr("settings.currency")}>
            <PickList
              label={tr("settings.currency")}
              value={c.region.currency_code}
              options={[[c.region.currency_code, `${c.region.currency_name} (${c.region.currency_code})`]]}
              onChange={() => undefined}
            />
          </SettingsRow>
          <SettingsRow label={tr("settings.time_zone")} reserve>
            <PickList label={tr("settings.time_zone")} value={f.timezone} options={c.region.timezones.map((z): [string, string] => [z, TZ_NAMES[z] ?? z])} onChange={(v) => set("timezone", v)} />
          </SettingsRow>
          {/* «Пол новых товаров» убран: пол — свойство каждого товара, выбирается при создании (замечание 309). */}
          <SettingsRow label={tr("settings.app_language")} hint={tr("settings.default_language")}>
            <PickList
              label={tr("settings.app_language")}
              value="ru"
              options={[
                ["ru", tr("settings.lang_ru")],
                ["kk", tr("settings.lang_kk")],
                ["en", tr("settings.lang_en")],
              ]}
              off={{ kk: tr("kit.soon"), en: tr("kit.soon") }}
              onChange={() => undefined}
            />
          </SettingsRow>
          <SettingsFoot>
            {done && !changed && <span aria-live="polite">{tr("settings.saved")}</span>}
            <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
              {tr("kit.save")}
            </Button>
          </SettingsFoot>
        </>
      )}
    </SettingsCard>
  );
}

/**
 * «Настройки › Печать»: что делать с товарным чеком после оплаты — «Печатать», «Не печатать», «Спрашивать» (ADR-0038
 * п. 7). Настройка этого компьютера кассы; формат 80 мм, принтер системы. Принтер этикеток и бумага — тоже этого
 * компьютера; этикетки, метки и документы на А4 — общие для магазина (ADR-0049).
 */
function PrintPage({ session, roles, company }: { session: string; roles: boolean; company: boolean }) {
  const [after, setAfter] = useState<AfterPay>(() => prefs.afterPay());
  const [printers, setPrinters] = useState<SystemPrinter[] | null | undefined>(undefined);
  const [printer, setPrinter] = useState<string>(() => prefs.receiptPrinter() ?? "");
  const [tape, setTape] = useState<80 | 58>(() => prefs.receiptTape());
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    void listPrinters()
      .then(setPrinters)
      .catch(() => setPrinters(null));
  }, []);
  const tryPrint = async () => {
    setTest(null);
    const err = await printReceipt(() => undefined);
    setTest(err ? { ok: false, text: err } : { ok: true, text: tr("settings.test_check_sent") });
  };
  return (
    <SettingsScreen tabs={<SettingsTabs current="print" company={company} roles={roles} />} lead={tr("settings.printing_here")}>
      <SettingsCard title={tr("settings.check_printer")}>
        <SettingsNote>{tr("settings.check_printer_hint")}</SettingsNote>
        <SettingsRow label={tr("common.printer")} hint={printers === null ? tr("settings.printer_list_in_app") : undefined}>
          <PickList
            label={tr("settings.check_printer")}
            value={printer}
            placeholder={printers === undefined ? tr("settings.loading_dots") : tr("common.not_selected")}
            options={printerOptions(printers)}
            onChange={(v) => {
              setPrinter(v);
              prefs.saveReceiptPrinter(v || null);
              setTest(null);
            }}
          />
        </SettingsRow>
        <SettingsRow label={tr("settings.tape")}>
          <Segmented
            label={tr("settings.tape")}
            value={String(tape)}
            onChange={(v) => {
              const mm = v === "58" ? 58 : 80;
              setTape(mm);
              prefs.saveReceiptTape(mm);
            }}
            options={[
              ["80", tr("settings.mm_80")],
              ["58", tr("settings.mm_58")],
            ] as const}
          />
        </SettingsRow>
        <SettingsFoot>
          {test && (
            <span role={test.ok ? "status" : "alert"} className={test.ok ? undefined : "uk-sp__err"}>
              {test.text}
            </span>
          )}
          <Button variant="secondary" onClick={() => void tryPrint()}>
            {tr("settings.test_print")}
          </Button>
        </SettingsFoot>
        <PrintArea className="uk-print-area--receipt">
          <CheckReceipt tape={tape} store={tr("settings.test_print")} title={tr("settings.test_check")} meta={[new Date().toLocaleString("ru-RU")]} lines={[]} totals={[[tr("kit.total"), "0 ₸"]]} footer={tr("settings.printer_works")} />
        </PrintArea>
      </SettingsCard>
      <ReceiptCard session={session} canEdit={company} tape={tape} />
      <SettingsCard title={tr("common.sales_check")}>
        <SettingsNote>{tr("settings.after_payment_hint")}</SettingsNote>
        <SettingsRow label={tr("settings.after_payment")}>
          <Segmented
            label={tr("settings.after_payment")}
            value={after}
            onChange={(v) => {
              setAfter(v);
              prefs.saveAfterPay(v);
            }}
            options={[
              ["print", tr("common.do_print")],
              ["none", tr("settings.do_not_print")],
              ["ask", tr("settings.ask")],
            ] as const}
          />
        </SettingsRow>
      </SettingsCard>
      <LabelPrinterCard printers={printers} />
      <PrintCards session={session} canEdit={company} />
    </SettingsScreen>
  );
}
