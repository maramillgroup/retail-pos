import { useCallback } from "react";
import { ErrorBanner, SettingPick, SettingsGroup, Skeleton, type SettingOption } from "@retail/ui-kit";
import { api, type SalesSettings } from "../../api/client";
import { tr } from "../../i18n";
import { useSetting } from "./useSetting";

const OWN = "own";
/** Способ продаж. Новый способ деления — ещё одна строка здесь и пояснение ниже (ADR-0080). */
const WAYS: SettingOption[] = [
  [OWN, tr("settings.sales_own")],
  ["day", tr("settings.sales_day")],
  ["month", tr("settings.sales_month")],
];
const HINTS: Record<string, string> = {
  [OWN]: tr("settings.sales_own_hint"),
  day: tr("settings.sales_day_hint"),
  month: tr("settings.sales_month_hint"),
};

/** «Настройки › Продажи и покупатели › Продажи сотрудников»: личные или общие (ADR-0080). */
export function SalesCard({ session }: { session: string }) {
  const load = useCallback(() => api.salesSettings(session), [session]);
  const save = useCallback((s: SalesSettings) => api.saveSalesSettings(session, s), [session]);
  const { value: s, error, reload, put } = useSetting(load, save);
  const way = s?.share_by ?? OWN;
  return (
    <SettingsGroup title={tr("settings.sales_way")} hint={tr("settings.sales_text")}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {!s ? (
        !error && <Skeleton />
      ) : (
        <SettingPick name={tr("settings.sales_share")} value={way} options={WAYS} hint={HINTS[way]} onSave={(v) => put({ share_by: v === OWN ? null : v })} />
      )}
    </SettingsGroup>
  );
}
