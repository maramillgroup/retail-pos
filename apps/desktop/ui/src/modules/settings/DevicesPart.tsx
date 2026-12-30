import { useCallback, useContext, useEffect, useState } from "react";
import { Button, ConfirmDialog, ConfirmPeopleContext, ErrorBanner, formatDateTime, SettingHint, SettingPick, SettingsGroup, Skeleton, type SettingOption } from "@retail/ui-kit";
import { api, RequestError, type StoreDevice } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { tr } from "../../i18n";
import { PhoneConnect } from "./PhoneConnect";

/** Когда было на связи и открыта ли смена: по ним решают, отвязывать ли. */
function seen(d: StoreDevice): string {
  return [
    d.last_seen_at && !d.this ? tr("settings.device_seen", { at: formatDateTime(d.last_seen_at) }) : "",
    d.shift_open ? tr("settings.device_shift_open") : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** «Устройства» (ADR-0107, 0109): чьё устройство — личное одного сотрудника или общее; отвязать другое. Право «Устройства». */
export function DevicesPart({ session, onUnlinked }: { session: string; onUnlinked: () => void }) {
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
  const [unlink, setUnlink] = useState<StoreDevice | null>(null);
  const nameOf = (id: string) => people.find((p) => p.id === id)?.label ?? tr("settings.device_owner_closed");
  const options: SettingOption[] = [["", tr("settings.device_shared")], ...people.map((p): SettingOption => [p.id, p.label])];
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      <SettingsGroup title={tr("settings.devices_of_store")} hint={tr("settings.devices_hint")}>
        {devices === null
          ? !error && <Skeleton />
          : devices.map((d) => (
              <SettingPick
                key={d.device_id}
                name={d.this ? tr("settings.device_this", { name: d.name }) : d.name}
                summary={[d.owner_user_id ? tr("settings.device_personal", { name: nameOf(d.owner_user_id) }) : tr("settings.device_shared"), seen(d)].filter(Boolean).join(" · ")}
                value={d.owner_user_id ?? ""}
                options={options}
                onSave={(v) => new Promise((resolve) => setAsk({ device: d, owner: v || null, done: () => resolve(null) }))}
              >
                {d.this ? (
                  <SettingHint>{tr("settings.device_unlink_here")}</SettingHint>
                ) : (
                  <div>
                    <Button onClick={() => setUnlink(d)}>{tr("settings.device_unlink")}</Button>
                  </div>
                )}
              </SettingPick>
            ))}
      </SettingsGroup>
      <PhoneConnect />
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
      {unlink && (
        <ActionConfirm group="devices"
          anyone
          right="settings.devices"
          variant="pin"
          title={tr("settings.device_unlink_question", { device: unlink.name })}
          text={[tr("settings.device_unlink_text"), unlink.shift_open ? tr("settings.device_unlink_shift") : ""].filter(Boolean).join(" ")}
          okLabel={tr("common.unlink")}
          onConfirm={async (by) => {
            await api.unlinkDevice(session, unlink.device_id, by);
            setUnlink(null);
            onUnlinked();
            await load();
          }}
          onClose={() => setUnlink(null)}
        />
      )}
    </>
  );
}
