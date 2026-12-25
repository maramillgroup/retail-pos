import { useCallback } from "react";
import { Button, ErrorBanner, PickList, SettingsCard, SettingsFoot, SettingsRow, Skeleton } from "@retail/ui-kit";
import { api, type SalesSettings } from "../../api/client";
import { tr } from "../../i18n";
import { useSaved } from "./useSaved";

const OWN = "own";
/** Способ продаж: название и пояснение под списком. Новый способ деления — ещё одна строка (ADR-0080). */
const WAYS: { key: string; name: string; hint: string }[] = [
  { key: OWN, name: tr("settings.sales_own"), hint: tr("settings.sales_own_hint") },
  { key: "day", name: tr("settings.sales_day"), hint: tr("settings.sales_day_hint") },
  { key: "month", name: tr("settings.sales_month"), hint: tr("settings.sales_month_hint") },
];

/** «Настройки › Компания › Продажи»: личные или общие продажи (ADR-0080). */
export function SalesCard({ session }: { session: string }) {
  const load = useCallback(() => api.salesSettings(session), [session]);
  const save = useCallback((s: SalesSettings) => api.saveSalesSettings(session, s), [session]);
  const { value: s, set, error, busy, changed, done, reload, submit } = useSaved(load, save);
  const way = s?.share_by ?? OWN;
  return (
    <SettingsCard title={tr("settings.sales")}>
      {error && <ErrorBanner message={error} onRetry={s ? undefined : reload} />}
      {!s ? (
        !error && <Skeleton />
      ) : (
        <>
          <SettingsRow label={tr("settings.sales_way")} hint={WAYS.find((w) => w.key === way)?.hint}>
            <PickList
              label={tr("settings.sales_way")}
              value={way}
              options={WAYS.map((w): [string, string] => [w.key, w.name])}
              onChange={(v) => set({ share_by: v === OWN ? null : v })}
            />
          </SettingsRow>
          <SettingsFoot>
            {done && <span aria-live="polite">{tr("settings.saved")}</span>}
            <Button variant="primary" disabled={!changed || busy} onClick={() => void submit()}>
              {tr("kit.save")}
            </Button>
          </SettingsFoot>
        </>
      )}
    </SettingsCard>
  );
}
