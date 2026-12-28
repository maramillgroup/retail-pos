import { useCallback, useContext, useEffect, useState } from "react";
import { ConfirmDialog, ConfirmPeopleContext, ErrorBanner, SettingPick, SettingsGroup, SettingsScreen, Skeleton, type SettingOption } from "@retail/ui-kit";
import { api, RequestError, type StoreDevice } from "../../api/client";
import { tr } from "../../i18n";
import { SettingsTabs } from "./tabs";

/** «Настройки › Устройства» (ADR-0107): чьё устройство — личное одного сотрудника или общее. Право «Устройства». */
export function DevicesPage({ session, company, roles }: { session: string; company: boolean; roles: boolean }) {
  const [devices, setDevices] = useState<StoreDevice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const people = useContext(ConfirmPeopleContext)?.people ?? [];
  const load = useCallback(async () => {
    setError(null);
    try {
      setDevices(await api.devices(session));
    } catch (e) {
      setError(e instanceof RequestError ? e.message : tr("app.data_load_failed"));
    }
  }, [session]);
  useEffect(() => void load(), [load]);
  // Владельца меняют с PIN-кодом: строка ждёт ответа окна.
  const [ask, setAsk] = useState<{ device: StoreDevice; owner: string | null; done: () => void } | null>(null);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.label ?? tr("settings.device_owner_closed");
  const options: SettingOption[] = [["", tr("settings.device_shared")], ...people.map((p): SettingOption => [p.id, p.label])];
  return (
    <SettingsScreen tabs={<SettingsTabs current="devices" company={company} roles={roles} />}>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      <SettingsGroup flat title={tr("settings.devices_of_store")} hint={tr("settings.devices_hint")}>
        {devices === null
          ? !error && <Skeleton />
          : devices.map((d) => (
              <SettingPick
                key={d.device_id}
                name={d.this ? tr("settings.device_this", { name: d.name }) : d.name}
                summary={d.owner_user_id ? tr("settings.device_personal", { name: nameOf(d.owner_user_id) }) : tr("settings.device_shared")}
                value={d.owner_user_id ?? ""}
                options={options}
                onSave={(v) => new Promise((resolve) => setAsk({ device: d, owner: v || null, done: () => resolve(null) }))}
              />
            ))}
      </SettingsGroup>
      {ask && (
        <ConfirmDialog
          anyone
          right="settings.devices"
          variant="pin"
          danger={false}
          title={tr(ask.owner ? "settings.device_make_personal" : "settings.device_make_shared")}
          text={ask.owner ? tr("settings.device_make_personal_text", { device: ask.device.name, name: nameOf(ask.owner) }) : tr("settings.device_make_shared_text", { device: ask.device.name })}
          okLabel={tr("kit.save")}
          onConfirm={async (by) => {
            await api.setDeviceOwner(session, ask.device.device_id, ask.owner, by);
            ask.done();
            setAsk(null);
            await load();
          }}
          onClose={() => {
            ask.done();
            setAsk(null);
          }}
        />
      )}
    </SettingsScreen>
  );
}
