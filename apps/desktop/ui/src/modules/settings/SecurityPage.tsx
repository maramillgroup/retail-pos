import { useCallback, useContext, useEffect, useState } from "react";
import { ErrorBanner, SettingHint, SettingLine, SettingPick, SectionTabs, SettingsColumns, SettingsGroup, SettingsPages, SettingsScreen, SettingSwitch, Skeleton, type SettingOption } from "@retail/ui-kit";
import { api, isLocalServer, type SecuritySettings } from "../../api/client";
import { replaceHash } from "../../app/nav";
import { DevicesPart } from "./DevicesPart";
import { TillPart } from "./TillPart";
import { NotifyLink } from "./NotifyLink";
import { OwnerPassword } from "./OwnerPassword";
import { SecurityOverviewPart } from "./SecurityOverview";
import { securityParts, SettingsAccess, SettingsTabs, type SecurityPart } from "./tabs";
import { PinFreeCard } from "./TestTools";
import { ThisComputer } from "./ThisComputer";
import { changed, useSetting } from "./useSetting";
import { tr } from "../../i18n";

const AUTOLOCK: SettingOption[] = [
  ...[5, 15, 30].map((m): SettingOption => [String(m), tr("settings.after_minutes", { m })]),
  ["60", tr("settings.after_hour")],
  ["0", tr("settings.autolock_off")],
];

/** Телефон, программу свернули или погас экран (ADR-0139). */
const PHONE_LOCK: SettingOption[] = [
  ["0", tr("settings.phone_lock_now")],
  ["1", tr("settings.phone_lock_minute")],
  ...[5, 15].map((m): SettingOption => [String(m), tr("settings.after_minutes", { m })]),
  ["-1", tr("settings.autolock_off")],
];

/** «попыток / минут паузы» — сервер принимает только эти пары. */
const PAUSES: SettingOption[] = [
  ["3/5", tr("settings.pin_pause_few", { n: 3, m: 5 })],
  ["5/5", tr("settings.pin_pause", { n: 5, m: 5 })],
  ["10/15", tr("settings.pin_pause", { n: 10, m: 15 })],
];

/**
 * «Настройки › Конфиденциальность и безопасность» (ADR-0109): «Обзор», «Вход» — по праву
 * `settings.security`, «Устройства» — по `settings.devices`, отвязка этого компьютера там — и по «Компании» (ADR-0112). На телефоне части не разделены: его список карточек уже
 * открывает каждую своей страницей.
 */
export function SecurityPage({ session, company, roles, own, hash, onSecurity, storeName, onUnlink }: { session: string; company: boolean; roles: boolean; /** Вошёл владелец. */ own: boolean; hash: string; onSecurity: (s: SecuritySettings) => void; storeName: string; onUnlink: () => void }) {
  const can = useContext(SettingsAccess);
  const [unlinked, setUnlinked] = useState(0);
  const phone = useContext(SettingsPages) !== null;
  const parts = securityParts(can, phone);
  const old = hash.startsWith("#/settings/devices");
  const asked = parts.find((p) => (p.key === "devices" && old) || (p.key !== "overview" && hash.startsWith(p.href)));
  const part = (asked ?? parts[0])?.key;
  useEffect(() => {
    if (old) replaceHash(phone ? `#/settings/security?card=${encodeURIComponent(tr("settings.devices_of_store"))}` : "#/settings/security/devices");
  }, [old, phone]);
  const open = (key: SecurityPart) => (phone ? parts.some((p) => p.key === key) : part === key);
  return (
    <SettingsScreen
      tabs={
        <>
          <SettingsTabs current="security" company={company} roles={roles} />
          {!phone && parts.length > 1 && <SectionTabs sub label={tr("settings.security_parts")} current={part ?? ""} tabs={parts} />}
        </>
      }
    >
      {can.includes("settings.security") && <Protection session={session} own={own} can={can} open={open} onSecurity={onSecurity} />}
      {open("devices") && (
        <>
          {can.includes("settings.devices") && <DevicesPart session={session} onUnlinked={() => setUnlinked((n) => n + 1)} />}
          {can.includes("settings.devices") && <TillPart session={session} changes={unlinked} />}
          {!phone && <ThisComputer session={session} storeName={storeName} onUnlink={onUnlink} />}
        </>
      )}
    </SettingsScreen>
  );
}

function Protection({ session, own, can, open, onSecurity }: { session: string; own: boolean; can: string[]; open: (p: SecurityPart) => boolean; onSecurity: (s: SecuritySettings) => void }) {
  const load = useCallback(() => api.security(session), [session]);
  const save = useCallback(
    async (s: SecuritySettings, was: SecuritySettings) => {
      const now = await api.saveSecurity(session, { ...changed(was, s), switch: {} });
      onSecurity(now);
      return now;
    },
    [session, onSecurity],
  );
  const { value: s, error, reload, put } = useSetting(load, save);
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {open("overview") && <SecurityOverviewPart session={session} settings={s} can={can} />}
      {open("login") && (
      <SettingsColumns
        left={
          <>
            <SettingsGroup title={tr("settings.sign_in")} hint={tr("settings.sign_in_text")}>
              <SettingLine name={tr("settings.sign_in_how")} summary={tr("settings.sign_in_how_is")}>
                <SettingHint>{tr("settings.sign_in_how_text")}</SettingHint>
                <SettingHint>{tr("settings.lost_badge_text")}</SettingHint>
              </SettingLine>
              {own && <OwnerPassword session={session} />}
            </SettingsGroup>
          </>
        }
        right={
          <>
            <SettingsGroup title={tr("settings.autolock")} hint={tr("settings.autolock_text")}>
              {!s ? (
                <Skeleton />
              ) : (
                <>
                  <SettingPick name={tr("settings.autolock_after")} value={String(s.autolock_min)} options={AUTOLOCK} onSave={(v) => put({ autolock_min: Number(v) })} />
                  <SettingPick name={tr("settings.phone_lock")} value={String(s.phone_lock_min)} options={PHONE_LOCK} hint={tr("settings.phone_lock_hint")} onSave={(v) => put({ phone_lock_min: Number(v) })} />
                  <SettingSwitch name={tr("settings.lock_after_shift")} on={s.lock_after_shift} onSave={(lock_after_shift) => put({ lock_after_shift })} />
                </>
              )}
            </SettingsGroup>
            <SettingsGroup title={tr("settings.wrong_pin")} hint={tr("settings.wrong_pin_text")}>
              {!s ? (
                <Skeleton />
              ) : (
                <SettingPick
                  name={tr("settings.wrong_pin_after")}
                  value={`${s.pin_attempts}/${s.pin_pause_min}`}
                  options={PAUSES}
                  hint={tr("settings.wrong_pin_hint")}
                  onSave={(v) => {
                    const [n, m] = v.split("/").map(Number);
                    return put({ pin_attempts: n, pin_pause_min: m });
                  }}
                />
              )}
              <NotifyLink name={tr("settings.wrong_pin_notice")} event="staff.wrong_pin" />
            </SettingsGroup>
            {own && isLocalServer() && <PinFreeCard session={session} />}
          </>
        }
      />
      )}
    </>
  );
}
