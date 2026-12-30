import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, SettingPick, SettingsGroup, Skeleton } from "@retail/ui-kit";
import { api, RequestError, type StoreDevice } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { tr } from "../../i18n";

/**
 * «Касса на устройствах» (ADR-0141): общая — смена и наличные одни на магазин, отдельная — своя смена и свои наличные.
 * Сама загружает устройства и ни от чего вокруг не зависит: в другой раздел «Настроек» переносится целиком.
 */
export function TillPart({ session, changes }: { session: string; /** Счёт изменений рядом: отвязали устройство — список читается заново. */ changes?: number }) {
  const [devices, setDevices] = useState<StoreDevice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setDevices(await api.devices(session));
    } catch (e) {
      setError(e instanceof RequestError ? e.message : tr("app.data_load_failed"));
    }
  }, [session]);
  useEffect(() => void load(), [load, changes]);
  // Строка ждёт ответа окна.
  const [ask, setAsk] = useState<{ device: StoreDevice; own: boolean; done: () => void } | null>(null);
  const close = () => {
    ask?.done();
    setAsk(null);
  };
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={() => void load()} />}
      <SettingsGroup title={tr("settings.tills")} hint={tr("settings.tills_hint")}>
        {devices === null
          ? !error && <Skeleton />
          : devices.map((d) => (
              <SettingPick
                key={d.device_id}
                name={d.this ? tr("settings.device_this", { name: d.name }) : d.name}
                value={d.own_till ? "own" : "shared"}
                options={[
                  ["shared", tr("settings.till_shared")],
                  ["own", tr("settings.till_own")],
                ]}
                onSave={(v) => new Promise((resolve) => setAsk({ device: d, own: v === "own", done: () => resolve(null) }))}
              />
            ))}
      </SettingsGroup>
      {ask && (
        <ActionConfirm
          group="devices"
          anyone
          right="settings.devices"
          variant="pin"
          danger={false}
          title={tr(ask.own ? "settings.till_make_own" : "settings.till_make_shared", { device: ask.device.name })}
          text={[tr(ask.own ? "settings.till_make_own_text" : "settings.till_make_shared_text"), ask.device.shift_open ? tr("settings.till_next_shift") : ""].filter(Boolean).join(" ")}
          okLabel={tr("kit.save")}
          onConfirm={async (by) => {
            await api.setDeviceTill(session, ask.device.device_id, ask.own, by);
            close();
            await load();
          }}
          onClose={close}
        />
      )}
    </>
  );
}
