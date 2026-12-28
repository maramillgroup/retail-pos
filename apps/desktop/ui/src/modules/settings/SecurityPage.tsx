import { useCallback, useContext, useEffect } from "react";
import { ErrorBanner, SettingHint, SettingLine, SettingPick, SectionTabs, SettingsColumns, SettingsGroup, SettingsPages, SettingsScreen, SettingSwitch, Skeleton, type SettingOption } from "@retail/ui-kit";
import { api, type SecuritySettings } from "../../api/client";
import type { ConfirmGroup } from "../../app/security";
import { replaceHash } from "../../app/nav";
import { DevicesPart } from "./DevicesPart";
import { NotifyLink } from "./NotifyLink";
import { OwnerPassword } from "./OwnerPassword";
import { SecurityOverviewPart } from "./SecurityOverview";
import { securityParts, SettingsAccess, SettingsTabs, type SecurityPart } from "./tabs";
import { changed, useSetting } from "./useSetting";
import { tr } from "../../i18n";

const TILL: [ConfirmGroup, string][] = [
  ["return", tr("settings.confirm_return")],
  ["cash", tr("settings.confirm_cash")],
  ["discount", tr("settings.confirm_discount")],
  ["remove_line", tr("settings.confirm_remove_line")],
  ["shift", tr("settings.confirm_shift")],
];
const STOCK: [ConfirmGroup, string][] = [
  ["receipt", tr("settings.confirm_receipt")],
  ["writeoff", tr("settings.confirm_writeoff")],
  ["inventory", tr("settings.confirm_inventory")],
  ["price", tr("settings.confirm_price")],
  ["unpost", tr("settings.confirm_unpost")],
];

const AUTOLOCK: SettingOption[] = [
  ...[5, 15, 30].map((m): SettingOption => [String(m), tr("settings.after_minutes", { m })]),
  ["60", tr("settings.after_hour")],
  ["0", tr("settings.autolock_off")],
];

/** «попыток / минут паузы» — сервер принимает только эти пары. */
const PAUSES: SettingOption[] = [
  ["3/5", tr("settings.pin_pause_few", { n: 3, m: 5 })],
  ["5/5", tr("settings.pin_pause", { n: 5, m: 5 })],
  ["10/15", tr("settings.pin_pause", { n: 10, m: 15 })],
];

/**
 * «Настройки › Конфиденциальность и безопасность» (ADR-0109): «Обзор», «Подтверждения», «Вход» — по праву
 * `settings.security`, «Устройства» — по `settings.devices`. На телефоне части не разделены: его список карточек уже
 * открывает каждую своей страницей.
 */
export function SecurityPage({ session, company, roles, own, hash, onSecurity }: { session: string; company: boolean; roles: boolean; /** Вошёл владелец. */ own: boolean; hash: string; onSecurity: (s: SecuritySettings) => void }) {
  const can = useContext(SettingsAccess);
  const phone = useContext(SettingsPages) !== null;
  const parts = securityParts(can);
  // Прежний адрес вкладки «Устройства».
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
      {open("devices") && <DevicesPart session={session} />}
    </SettingsScreen>
  );
}

function Protection({ session, own, can, open, onSecurity }: { session: string; own: boolean; can: string[]; open: (p: SecurityPart) => boolean; onSecurity: (s: SecuritySettings) => void }) {
  const load = useCallback(() => api.security(session), [session]);
  const save = useCallback(
    async (s: SecuritySettings, was: SecuritySettings) => {
      const { confirm, ...rest } = changed(was, s);
      const flipped = confirm ? [...confirm.filter((c) => !was.confirm.includes(c)), ...was.confirm.filter((c) => !confirm.includes(c))] : [];
      const now = await api.saveSecurity(session, { ...rest, switch: Object.fromEntries(flipped.map((c) => [c, s.confirm.includes(c)])) });
      onSecurity(now);
      return now;
    },
    [session, onSecurity],
  );
  const { value: s, error, reload, put } = useSetting(load, save);
  const confirms = (list: [ConfirmGroup, string][]) =>
    s ? (
      list.map(([g, name]) => (
        <SettingSwitch
          key={g}
          name={name}
          on={s.confirm.includes(g)}
          hint={s.confirm.includes(g) ? tr("settings.confirm_on") : tr("settings.confirm_off")}
          onSave={(on) => put((cur) => ({ confirm: on ? [...cur.confirm, g] : cur.confirm.filter((x) => x !== g) }))}
        />
      ))
    ) : (
      <Skeleton />
    );
  return (
    <>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {open("overview") && <SecurityOverviewPart session={session} settings={s} can={can} />}
      {open("confirm") && (
      <SettingsColumns
        left={
          <>
            <SettingsGroup title={tr("settings.confirm_till")} hint={tr("settings.confirm_till_text")}>
              {confirms(TILL)}
            </SettingsGroup>
            <SettingsGroup title={tr("settings.confirm_always")} hint={tr("settings.confirm_always_hint")}>
              <SettingLine name={tr("settings.confirm_always_list")} summary={tr("settings.confirm_always_short")}>
                <SettingHint>{tr("settings.confirm_always_text")}</SettingHint>
              </SettingLine>
              <SettingLine name={tr("settings.confirm_no_right")} summary={tr("settings.confirm_no_right_short")}>
                <SettingHint>{tr("settings.confirm_no_right_text")}</SettingHint>
              </SettingLine>
            </SettingsGroup>
          </>
        }
        right={<SettingsGroup title={tr("settings.confirm_stock")} hint={tr("settings.confirm_stock_text")}>
              {confirms(STOCK)}
            </SettingsGroup>}
      />
      )}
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
          </>
        }
      />
      )}
    </>
  );
}
