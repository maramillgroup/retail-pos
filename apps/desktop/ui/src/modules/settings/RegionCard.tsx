import { useCallback } from "react";
import { ErrorBanner, SettingLine, SettingsGroup, Skeleton } from "@retail/ui-kit";
import { api, type CompanyView } from "../../api/client";
import { tr } from "../../i18n";
import { useSetting } from "./useSetting";

const readOnly = (c: CompanyView) => Promise.resolve(c);

/** «Регион и язык»: страна и валюта заданы при подключении магазина, пояс и язык пока одни — только просмотр. */
export function RegionCard({ session }: { session: string }) {
  const load = useCallback(() => api.company(session), [session]);
  const { value: c, error, reload } = useSetting(load, readOnly);
  return (
    <SettingsGroup title={tr("settings.region")} hint={tr("settings.region_text")}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {!c ? (
        !error && <Skeleton />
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
}
