import { useEffect, useState } from "react";
import { Button, ErrorBanner, PickList, Skeleton, useLeaveGuard, type NumberSettings } from "@retail/ui-kit";
import { api, type UnitView } from "../../api/client";
import { RolesPage } from "./Roles";
import { SettingsTabs } from "./tabs";

/** «Настройки»: «#/settings/company» — компания (числа и округление), иначе — роли и права. */
export function SettingsSection({
  session,
  permissions,
  onLock,
  onNumbers,
}: {
  session: string;
  permissions: string[];
  onLock: (reason: string | null) => void;
  onNumbers: (n: NumberSettings) => void;
}) {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const company = permissions.includes("settings.company");
  const roles = permissions.includes("settings.roles");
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
