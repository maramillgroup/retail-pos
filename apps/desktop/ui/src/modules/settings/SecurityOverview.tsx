import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, SettingLine, SettingsGroup, Skeleton } from "@retail/ui-kit";
import { api, RequestError, type SecurityOverview as Overview, type SecuritySettings } from "../../api/client";
import { tr } from "../../i18n";

/** Деньги и остатки меняются именно этими действиями: без подтверждения их выполнит любой, кто подошёл к кассе. */
const MONEY = ["return", "cash", "discount", "unpost"];

export interface Check {
  key: string;
  ok: boolean;
  name: string;
  text: string;
  href: string;
}

/** Что уже защищено и что исправить: у каждой строки — вкладка, где это меняют. */
export function checks(s: SecuritySettings, o: Overview, can: string[]): Check[] {
  const loose = MONEY.filter((c) => !s.confirm.includes(c)).length;
  const temporary = o.temporary_pins.length;
  return [
    { key: "pins", ok: temporary === 0, name: tr("settings.check_pins"), text: temporary ? tr("settings.check_pins_bad", { names: o.temporary_pins.join(", ") }) : tr("settings.check_pins_ok"), href: can.includes("staff.view") ? "#/staff" : "" },
    { key: "lock", ok: s.autolock_min > 0, name: tr("settings.check_lock"), text: s.autolock_min ? tr("settings.check_lock_ok", { m: s.autolock_min }) : tr("settings.check_lock_bad"), href: "#/settings/security/login" },
    { key: "shift", ok: s.lock_after_shift, name: tr("settings.lock_after_shift"), text: tr(s.lock_after_shift ? "kit.switched_on" : "settings.check_shift_bad"), href: "#/settings/security/login" },
    { key: "money", ok: loose === 0, name: tr("settings.check_money"), text: loose ? tr("settings.check_money_bad", { n: loose }) : tr("settings.check_money_ok"), href: "#/settings/security/confirm" },
  ];
}

/** «Обзор» (ADR-0109). */
export function SecurityOverviewPart({ session, settings, can }: { session: string; settings: SecuritySettings | null; can: string[] }) {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setO(await api.securityOverview(session));
    } catch (e) {
      setError(e instanceof RequestError ? e.message : tr("app.data_load_failed"));
    }
  }, [session]);
  useEffect(() => void load(), [load]);
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;
  const list = settings && o ? checks(settings, o, can) : null;
  const done = list?.filter((c) => c.ok).length ?? 0;
  const go = (href: string, label: string) => (
    <a className="uk-link" href={href}>
      {label}
    </a>
  );
  return (
    <>
      <SettingsGroup title={tr("settings.protection")} hint={list ? tr("settings.protection_done", { n: done, all: list.length }) : undefined}>
        {!list ? (
          <Skeleton />
        ) : (
          list.map((c) => (
            <SettingLine key={c.key} name={c.name} summary={c.ok ? c.text : <span className="uk-set-warn">{c.text}</span>}>
              {c.href ? go(c.href, tr("settings.check_open")) : null}
            </SettingLine>
          ))
        )}
      </SettingsGroup>
      <SettingsGroup title={tr("settings.urgent")} hint={tr("settings.urgent_hint")}>
        <SettingLine name={tr("settings.urgent_device")} summary={o ? tr("settings.urgent_devices", { n: o.devices, personal: o.devices_personal }) : undefined}>
          {can.includes("settings.devices") ? go("#/settings/security/devices", tr("settings.urgent_device_do")) : tr("settings.urgent_device_ask")}
        </SettingLine>
        <SettingLine name={tr("settings.urgent_pin")} summary={tr("settings.urgent_pin_text")}>
          {can.includes("staff.view") ? go("#/staff", tr("settings.urgent_open_staff")) : null}
        </SettingLine>
        <SettingLine name={tr("settings.urgent_left")} summary={tr("settings.urgent_left_text")}>
          {can.includes("staff.view") ? go("#/staff", tr("settings.urgent_open_staff")) : null}
        </SettingLine>
      </SettingsGroup>
    </>
  );
}
