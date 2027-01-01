import { useCallback } from "react";
import { ErrorBanner, SettingPick, SettingsGroup, Skeleton, type SettingOption } from "@retail/ui-kit";
import { api, type InventorySettings } from "../../api/client";
import { tr } from "../../i18n";
import { useSetting } from "./useSetting";

const WAYS: SettingOption[] = [
  ["sell", tr("settings.inventory_sell")],
  ["stop", tr("settings.inventory_stop")],
];

/** «Настройки › Общие › Инвентаризация»: продаёт ли касса, пока считают весь склад (ADR-0147). */
export function InventoryCard({ session }: { session: string }) {
  const load = useCallback(() => api.inventorySettings(session), [session]);
  const save = useCallback((s: InventorySettings) => api.saveInventorySettings(session, s), [session]);
  const { value: s, error, reload, put } = useSetting(load, save);
  return (
    <SettingsGroup title={tr("common.inventory")}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {!s ? (
        !error && <Skeleton />
      ) : (
        <SettingPick
          name={tr("settings.inventory_sales")}
          value={s.stop_sales ? "stop" : "sell"}
          options={WAYS}
          hint={tr(s.stop_sales ? "settings.inventory_stop_hint" : "settings.inventory_sell_hint")}
          onSave={(v) => put({ stop_sales: v === "stop" })}
        />
      )}
    </SettingsGroup>
  );
}
