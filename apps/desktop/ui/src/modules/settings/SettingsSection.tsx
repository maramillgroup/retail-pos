import { useEffect, useState } from "react";
import { Button, ConfirmDialog, ErrorBanner, PickList, Skeleton, useLeaveGuard, type NumberSettings } from "@retail/ui-kit";
import { ChangePinForm } from "../../app/ChangePin";
import { api, type UnitView } from "../../api/client";
import { RolesPage } from "./Roles";
import { SettingsTabs } from "./tabs";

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
  if (hash.startsWith("#/settings/security")) return <SecurityPage session={session} company={company} roles={roles} />;
  if (hash.startsWith("#/settings/sync") && company) return <SyncPage session={session} roles={roles} storeName={storeName} onUnlink={onUnlink} />;
  if ((hash.startsWith("#/settings/company") && company) || !roles) return <CompanyPage session={session} canRoles={roles} onNumbers={onNumbers} />;
  return <RolesPage session={session} onLock={onLock} canCompany={company} />;
}

const STEPS: [string, string][] = [
  ["100", "1 ₸"],
  ["1000", "10 ₸"],
  ["10000", "100 ₸"],
];

/**
 * «Настройки › Компания» — группа «Числа и округление» (замечания 1 к b1.3, ADR-0033): тиыны в ценах, знаки
 * процентов, округление цены по проценту в переоценке; знаки количества — у единиц (пара, штука, комплект — 0).
 * Остальные поля макета Company появятся вместе с ним.
 */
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
    <section className="page">
      <SettingsTabs current="company" company roles={canRoles} />
      <p className="page__lead">Настройки магазина, общие для всех сотрудников и компьютеров</p>
      {error && <ErrorBanner message={error} onRetry={load} />}
      <div className="uk-card set-card">
        <h2 className="set-card__title">Числа и округление</h2>
        {!n ? (
          <Skeleton />
        ) : (
          <>
            <div className="set-row">
              <span className="set-row__label">Цены с тиынами</span>
              <PickList
                label="Цены с тиынами"
                value={n.tiyn ? "yes" : "no"}
                options={[
                  ["yes", "Да — до 2 знаков после запятой"],
                  ["no", "Нет — только целые тенге"],
                ]}
                onChange={(v) => set({ tiyn: v === "yes" })}
              />
              <span className="set-row__hint">Закупочная цена, цена продажи и новая цена в переоценке. Цены с тиынами, уже введённые раньше, не меняются</span>
            </div>
            <div className="set-row">
              <span className="set-row__label">Проценты: знаков после запятой</span>
              <PickList
                label="Проценты: знаков после запятой"
                value={String(n.percent_decimals)}
                options={[
                  ["0", "0 — 12 %"],
                  ["1", "1 — 12,5 %"],
                  ["2", "2 — 12,55 %"],
                ]}
                onChange={(v) => set({ percent_decimals: Number(v) })}
              />
              <span className="set-row__hint">Наценка, переоценка, скидка</span>
            </div>
            <div className="set-row">
              <span className="set-row__label">Цена по проценту округляется до</span>
              <PickList label="Цена по проценту округляется до" value={String(n.revalue_step)} options={STEPS} onChange={(v) => set({ revalue_step: Number(v) })} />
              <span className="set-row__hint">Переоценка процентом. Цена, введённая вручную, хранится как введена</span>
            </div>
            <div className="set-row">
              <span className="set-row__label">Количество: знаков после запятой</span>
              <span className="set-units" aria-label="Знаки количества по единицам">
                {units.map((u) => (
                  <span key={u.code}>
                    {u.name_short} — 0
                  </span>
                ))}
              </span>
              <span className="set-row__hint">У пары, штуки и комплекта — только целые, не меняется. Весовые и метраж (кг, м) — до 3 знаков, появятся позже</span>
            </div>
            <div className="set-card__foot">
              {done && !changed && <span aria-live="polite">Сохранено</span>}
              <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
                Сохранить
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** «Настройки › PIN и защита»: смена своего PIN-кода (замечание 62 к b1.6; раньше — в меню магазина). */
function SecurityPage({ session, company, roles }: { session: string; company: boolean; roles: boolean }) {
  const [done, setDone] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <section className="page">
      <SettingsTabs current="security" company={company} roles={roles} />
      <p className="page__lead">Свой PIN-код для входа и подтверждения действий</p>
      <div className="uk-card set-card">
        <h2 className="set-card__title">Сменить свой PIN-код</h2>
        <ChangePinForm
          key={key}
          session={session}
          knownCurrent={null}
          forced={false}
          onDone={() => {
            setDone(true);
            setKey((k) => k + 1);
          }}
          onCancel={() => setKey((k) => k + 1)}
        />
        {done && <span aria-live="polite">PIN-код изменён</span>}
      </div>
    </section>
  );
}

/** «Настройки › Связь и копии»: «Отвязать этот компьютер» — только владелец, с PIN-кодом (замечание 62 к b1.6). */
function SyncPage({ session, roles, storeName, onUnlink }: { session: string; roles: boolean; storeName: string; onUnlink: (revoked?: boolean) => Promise<void> }) {
  const [ask, setAsk] = useState(false);
  return (
    <section className="page">
      <SettingsTabs current="sync" company roles={roles} />
      <p className="page__lead">Подключение этого компьютера к магазину</p>
      <div className="uk-card set-card">
        <h2 className="set-card__title">Этот компьютер</h2>
        <p className="set-row__hint">Компьютер подключён к магазину «{storeName}». Отвязать может только владелец своим PIN-кодом; подключить снова — e-mail и паролем владельца.</p>
        <div className="set-card__foot">
          <Button variant="danger" onClick={() => setAsk(true)}>
            Отвязать этот компьютер
          </Button>
        </div>
      </div>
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
    </section>
  );
}
