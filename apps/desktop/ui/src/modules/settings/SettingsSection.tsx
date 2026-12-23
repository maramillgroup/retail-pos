import { useEffect, useState } from "react";
import {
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
  type SystemPrinter,
  priceDecimals,
} from "@retail/ui-kit";
import { api, type CompanyView, type ReceiptSettings, type UnitView } from "../../api/client";
import { sizeOf, useReceiptLook } from "../pos/receiptLook";
import { prefs, type AfterPay } from "../../app/prefs";
import { PrintArea } from "../../app/PrintArea";
import { printReceipt } from "../pos/receiptPrint";
import { RolesPage } from "./Roles";
import { SettingsAccess, SettingsTabs } from "./tabs";

/** «Настройки»: «#/settings/company» — компания (числа и округление), иначе — роли и права. */
export function SettingsSection({
  session,
  permissions,
  onLock,
  onNumbers,
  onUnlink,
  storeName,
}: {
  session: string;
  permissions: string[];
  onLock: (reason: string | null) => void;
  onNumbers: (n: NumberSettings) => void;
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
  // владельца (замечание 303).
  const page =
    hash.startsWith("#/settings/sync") && company ? (
      <SyncPage session={session} roles={roles} storeName={storeName} onUnlink={onUnlink} />
    ) : hash.startsWith("#/settings/print") ? (
      <PrintPage session={session} roles={roles} company={company} />
    ) : hash.startsWith("#/settings/roles") && roles ? (
      <RolesPage session={session} onLock={onLock} canCompany={company} />
    ) : company || !roles ? (
      // «Настройки» открываются на первой вкладке — «Компания» (замечание 345).
      <CompanyPage session={session} canRoles={roles} onNumbers={onNumbers} />
    ) : (
      <RolesPage session={session} onLock={onLock} canCompany={company} />
    );
  return <SettingsAccess.Provider value={permissions}>{page}</SettingsAccess.Provider>;
}

const UNIT_WORDS: Record<string, string> = { pair: "пары", pcs: "штуки", set: "комплекты" };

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
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Не удалось загрузить настройки"));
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
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsScreen tabs={<SettingsTabs current="company" company roles={canRoles} />} lead="Настройки магазина, общие для всех сотрудников и компьютеров">
      {error && <ErrorBanner message={error} onRetry={load} />}
      <RegionCard session={session} />
      <SettingsCard title="Числа и округление">
        {!n ? (
          <Skeleton />
        ) : (
          <>
              {/* Без «тиын» в тексте: знаки после запятой, знак валюты — из настроек (замечание 35 к b1.6). */}
            {/* Знаки — выбором 0 / 1 / 2, пример — строкой под полем (ADR-0044 п. 2, замечание 310). */}
            <SettingsRow
              label="Цены: знаков после запятой"
              hint={`Пример: ${PRICE_EXAMPLE[priceDecimals(n)]} ${currencySign()}. Закупочная цена, цена продажи и новая цена в переоценке. Уже введённые цены не меняются`}
            >
              <PickList
                label="Цены: знаков после запятой"
                value={String(priceDecimals(n))}
                options={[
                  ["0", "0"],
                  ["1", "1"],
                  ["2", "2"],
                ]}
                onChange={(v) => set({ tiyn: v !== "0", price_decimals: Number(v) })}
              />
            </SettingsRow>
            <SettingsRow label="Проценты: знаков после запятой" hint={`Пример: ${PERCENT_EXAMPLE[n.percent_decimals] ?? ""} %. Наценка, переоценка, скидка`}>
              <PickList
                label="Проценты: знаков после запятой"
                value={String(n.percent_decimals)}
                options={[
                  ["0", "0"],
                  ["1", "1"],
                  ["2", "2"],
                ]}
                onChange={(v) => set({ percent_decimals: Number(v) })}
              />
            </SettingsRow>
            <SettingsRow label="Цена по проценту округляется до" hint="Только цена, посчитанная из процента в переоценке. Цена, введённая вручную, сохраняется как введена — с дробной частью тоже">
              <PickList label="Цена по проценту округляется до" value={String(n.revalue_step)} options={STEPS()} onChange={(v) => set({ revalue_step: Number(v) })} />
              {/* Шаг округления не спорит с «знаками после запятой» (замечание 106 к b1.6). */}
            </SettingsRow>
            <SettingsRow label="Количество: знаков после запятой" hint="У пары, штуки и комплекта — только целые, не меняется">
              <span className="uk-set-units" aria-label="Знаки количества по единицам">
                {units.map((u) => (
                  <span key={u.code}>
                    {/* Полными словами: «штуки», «комплекты» (замечание 106 к b1.6). */}
                    {UNIT_WORDS[u.code] ?? u.name_short} — 0
                  </span>
                ))}
              </span>
            </SettingsRow>
            <SettingsFoot>
              {done && !changed && <span aria-live="polite">Сохранено</span>}
              <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
                Сохранить
              </Button>
            </SettingsFoot>
          </>
        )}
      </SettingsCard>
    </SettingsScreen>
  );
}

/** «Настройки › Связь и копии»: «Отвязать этот компьютер» — только владелец, с PIN-кодом (замечание 62 к b1.6). */
function SyncPage({ session, roles, storeName, onUnlink }: { session: string; roles: boolean; storeName: string; onUnlink: (revoked?: boolean) => Promise<void> }) {
  const [ask, setAsk] = useState(false);
  const [pinPad, setPinPad] = useState(() => prefs.pinPad());
  return (
    <SettingsScreen tabs={<SettingsTabs current="sync" company roles={roles} />} lead="Подключение этого компьютера к магазину">
      <SettingsCard title="Этот компьютер">
        <SettingsNote>Компьютер подключён к магазину «{storeName}». Отвязать может только владелец своим PIN-кодом; подключить снова — e-mail и паролем владельца.</SettingsNote>
        {/* Для сенсорного экрана; хранится для компьютера, а не для сотрудника (ADR-0036 п. 2). */}
        <SettingsRow label="Цифры в окне PIN-кода" htmlFor="pin-pad" hint="Для сенсорного экрана: в окнах подтверждения под кружками — цифры. Только на этом компьютере">
          <Checkbox
            id="pin-pad"
            label="Показывать цифры в окне PIN-кода"
            checked={pinPad}
            onChange={() => {
              prefs.savePinPad(!pinPad);
              setPinPad(!pinPad);
            }}
          />
        </SettingsRow>
        <SettingsFoot>
          <Button variant="danger" onClick={() => setAsk(true)}>
            Отвязать этот компьютер
          </Button>
        </SettingsFoot>
      </SettingsCard>
      {ask && (
        <ConfirmDialog
          variant="pin"
          title="Отвязать этот компьютер?"
          text={`Компьютер перестанет входить в магазин «${storeName}». Подтвердите PIN-кодом владельца.`}
          okLabel="Отвязать"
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
  ["s", "Мелкий"],
  ["m", "Обычный"],
  ["l", "Крупный"],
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
  if (!look || !draft) return <SettingsCard title="Чек"><Skeleton /></SettingsCard>;
  const edit = (p: Partial<ReceiptSettings>) => {
    setDraft({ ...draft, ...p });
    setDone(false);
  };
  const changed = JSON.stringify(draft) !== JSON.stringify(look.settings);
  const footerErr = draft.footer.trim().length > 200 ? "Текст внизу чека — до 200 знаков" : null;
  const shownLogo = logoUrl === undefined ? look.logo : logoUrl;
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (!f.type.startsWith("image/")) return setError("Логотип — картинка PNG или JPG");
    setError(null);
    try {
      const ref = await api.uploadFile(session, f);
      edit({ logo_file_id: ref.id });
      setLogoUrl(URL.createObjectURL(f));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Логотип не загрузился");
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
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsCard title="Чек">
      <SettingsNote>Общие для магазина — на всех кассах. Образец справа меняется сразу.</SettingsNote>
      <div className="uk-set-rcpt">
        <div className="uk-set-rcpt__form">
          <SettingsRow label="Текст внизу чека" htmlFor="rcpt-footer" error={footerErr} reserve>
            <input id="rcpt-footer" className="uk-fp__input" maxLength={240} readOnly={!canEdit} value={draft.footer} aria-invalid={footerErr ? true : undefined} onChange={(e) => edit({ footer: e.target.value })} />
          </SettingsRow>
          <SettingsRow label="Размер текста">
            <Segmented label="Размер текста чека" value={draft.text_size} options={SIZES} onChange={(v) => edit({ text_size: v })} />
          </SettingsRow>
          <SettingsRow label="Логотип" hint="Печатается над названием магазина, чёрно-белым">
            <span className="uk-set-rcpt__logo">
              {canEdit && (
                <label className="uk-btn uk-btn--secondary">
                  {draft.logo_file_id ? "Заменить логотип" : "Загрузить логотип"}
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
                  Убрать
                </Button>
              )}
              {!draft.logo_file_id && !canEdit && "без логотипа"}
            </span>
          </SettingsRow>
          {error && <span className="uk-sp__err" role="alert">{error}</span>}
          {canEdit && (
            <SettingsFoot>
              {done && !changed && <span aria-live="polite">Сохранено</span>}
              <Button variant="primary" disabled={!changed || busy || Boolean(footerErr)} onClick={() => void save()}>
                Сохранить
              </Button>
            </SettingsFoot>
          )}
        </div>
        <div className="uk-set-rcpt__sample" aria-label="Образец чека">
          <CheckReceipt
            tape={tape}
            store="Демо-магазин"
            title="Товарный чек № 12"
            meta={["21.12.2026, 14:05", "Кассир: Дарья С."]}
            lines={[{ name: "Ботильоны замша · 38", qty: 1, price: "24 000 ₸", amount: "24 000 ₸" }]}
            totals={[["Итого", "24 000 ₸"], ["Наличными", "24 000 ₸"]]}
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
  "Asia/Almaty": "Алматы, Астана (UTC+5)",
  "Asia/Aqtobe": "Актобе (UTC+5)",
  "Asia/Aqtau": "Актау (UTC+5)",
  "Asia/Atyrau": "Атырау (UTC+5)",
  "Asia/Oral": "Уральск (UTC+5)",
  "Asia/Qostanay": "Костанай (UTC+5)",
  "Asia/Qyzylorda": "Кызылорда (UTC+5)",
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
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Не удалось загрузить данные магазина"));
  }, [session]);
  const changed = Boolean(c && (f.name !== c.name || f.tax_id !== c.tax_id || f.address !== (c.address ?? "") || f.timezone !== c.timezone));
  useLeaveGuard(changed);
  const check = (k: string): string | null => (k === "name" ? (f.name.trim() ? null : "Введите название магазина") : k === "tax_id" ? taxIdError(f.tax_id) ?? (f.tax_id.trim() ? null : "Введите БИН или ИИН") : null);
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
      setError(err instanceof Error ? err.message : "Не удалось сохранить");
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
    <SettingsCard title="Магазин и регион">
      {error && <span className="uk-sp__err" role="alert">{error}</span>}
      {!c ? (
        <Skeleton />
      ) : (
        <>
          {field("name", "Название магазина", 120)}
          {field("tax_id", "БИН / ИИН", 12)}
          {field("address", "Адрес", 200)}
          {/* Выбором, а не текстом: доступный вариант и серые «скоро» (замечание 160). */}
          <SettingsRow label="Страна" hint="Другие страны — во втором этапе (пакеты стран)">
            <PickList label="Страна" value="country" options={[["country", c.region.country]]} onChange={() => undefined} />
          </SettingsRow>
          <SettingsRow label="Валюта" hint="Несколько валют — во втором этапе">
            <PickList
              label="Валюта"
              value={c.region.currency_code}
              options={[[c.region.currency_code, `${c.region.currency_name} (${c.region.currency_code})`]]}
              onChange={() => undefined}
            />
          </SettingsRow>
          <SettingsRow label="Часовой пояс" reserve>
            <PickList label="Часовой пояс" value={f.timezone} options={c.region.timezones.map((z): [string, string] => [z, TZ_NAMES[z] ?? z])} onChange={(v) => set("timezone", v)} />
          </SettingsRow>
          {/* «Пол новых товаров» убран: пол — свойство каждого товара, выбирается при создании (замечание 309). */}
          <SettingsRow label="Язык программы и чека" hint="Язык по умолчанию для магазина">
            <PickList
              label="Язык программы и чека"
              value="ru"
              options={[
                ["ru", "Русский"],
                ["kk", "Казахский"],
                ["en", "Английский"],
              ]}
              off={{ kk: "скоро", en: "скоро" }}
              onChange={() => undefined}
            />
          </SettingsRow>
          <SettingsFoot>
            {done && !changed && <span aria-live="polite">Сохранено</span>}
            <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
              Сохранить
            </Button>
          </SettingsFoot>
        </>
      )}
    </SettingsCard>
  );
}

/**
 * «Настройки › Печать»: что делать с товарным чеком после оплаты — «Печатать», «Не печатать», «Спрашивать» (ADR-0038
 * п. 7). Настройка этого компьютера кассы; формат 80 мм, принтер системы. Принтеры этикеток — в их окне печати.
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
    setTest(err ? { ok: false, text: err } : { ok: true, text: "Пробный чек отправлен на принтер" });
  };
  return (
    <SettingsScreen tabs={<SettingsTabs current="print" company={company} roles={roles} />} lead="Печать на этом компьютере">
      <SettingsCard title="Чековый принтер">
        <SettingsNote>Чек и «Печать копии» уходят сразу на этот принтер, без окна печати. Выбирается один раз для этого компьютера кассы.</SettingsNote>
        <SettingsRow label="Принтер" hint={printers === null ? "Список принтеров — в программе на компьютере" : undefined}>
          <PickList
            label="Чековый принтер"
            value={printer}
            placeholder={printers === undefined ? "Загрузка…" : "не выбран"}
            options={[["", "не выбран"], ...(printers ?? []).map((p): [string, string] => [p.name, p.isDefault ? `${p.name} (по умолчанию)` : p.name])]}
            onChange={(v) => {
              setPrinter(v);
              prefs.saveReceiptPrinter(v || null);
              setTest(null);
            }}
          />
        </SettingsRow>
        <SettingsRow label="Лента">
          <Segmented
            label="Лента"
            value={String(tape)}
            onChange={(v) => {
              const mm = v === "58" ? 58 : 80;
              setTape(mm);
              prefs.saveReceiptTape(mm);
            }}
            options={[
              ["80", "80 мм"],
              ["58", "58 мм"],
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
            Пробная печать
          </Button>
        </SettingsFoot>
        <PrintArea className="uk-print-area--receipt">
          <CheckReceipt tape={tape} store="Пробная печать" title="Пробный чек" meta={[new Date().toLocaleString("ru-RU")]} lines={[]} totals={[["Итого", "0 ₸"]]} footer="Принтер работает" />
        </PrintArea>
      </SettingsCard>
      <ReceiptCard session={session} canEdit={company} tape={tape} />
      <SettingsCard title="Товарный чек">
        <SettingsNote>В окне «Чек проведён» всегда есть «Печать», «Отправить в WhatsApp» и «Готово»; здесь — что выбрано по умолчанию.</SettingsNote>
        <SettingsRow label="После оплаты">
          <Segmented
            label="После оплаты"
            value={after}
            onChange={(v) => {
              setAfter(v);
              prefs.saveAfterPay(v);
            }}
            options={[
              ["print", "Печатать"],
              ["none", "Не печатать"],
              ["ask", "Спрашивать"],
            ] as const}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsScreen>
  );
}
