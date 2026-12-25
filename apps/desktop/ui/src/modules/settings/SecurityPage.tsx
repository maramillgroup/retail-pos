import { useCallback } from "react";
import { Button, Checkbox, ErrorBanner, PickList, SettingsCard, SettingsDock, SettingsNote, SettingsRow, SettingsScreen, Skeleton } from "@retail/ui-kit";
import { api, type SecuritySettings } from "../../api/client";
import { CONFIRM_GROUPS, type ConfirmGroup } from "../../app/security";
import { NOTIFY_SETTINGS_HASH } from "../notify/notify";
import { SettingsTabs } from "./tabs";
import { useSaved } from "./useSaved";
import { tr } from "../../i18n";

const ACTIONS: Record<ConfirmGroup, string> = {
  unpost: tr("settings.confirm_unpost"),
  return: tr("settings.confirm_return"),
  cash: tr("settings.confirm_cash"),
  discount: tr("settings.confirm_discount"),
  remove_line: tr("settings.confirm_remove_line"),
  shift: tr("settings.confirm_shift"),
  receipt: tr("settings.confirm_receipt"),
  writeoff: tr("settings.confirm_writeoff"),
  inventory: tr("settings.confirm_inventory"),
  price: tr("settings.confirm_price"),
};

const AUTOLOCK: [string, string][] = [
  ...[5, 15, 30].map((m): [string, string] => [String(m), tr("settings.minutes", { m })]),
  ["60", tr("settings.one_hour")],
  ["0", tr("settings.autolock_off")],
];

/** «попыток / минут паузы» — сервер принимает только эти пары. */
const PAUSES: [string, string][] = [
  [3, 5],
  [5, 5],
  [10, 15],
].map(([n, m]) => [`${n}/${m}`, tr("settings.pin_pause", { n, m })]);

/** «Настройки › PIN и защита» (макет SetSecurity; ТЗ 4.3, 9.9; ADR-0068): право «PIN и защита», есть у владельца. */
export function SecurityPage({ session, company, roles, onSecurity }: { session: string; company: boolean; roles: boolean; onSecurity: (s: SecuritySettings) => void }) {
  const load = useCallback(() => api.security(session), [session]);
  const save = useCallback(
    async (s: SecuritySettings) => {
      const now = await api.saveSecurity(session, s);
      onSecurity(now);
      return now;
    },
    [session, onSecurity],
  );
  const { value: s, set, error, busy, changed, done, reload, revert, submit } = useSaved(load, save);
  const toggle = (g: ConfirmGroup) => s && set({ confirm: s.confirm.includes(g) ? s.confirm.filter((x) => x !== g) : [...s.confirm, g] });
  return (
    <SettingsScreen tabs={<SettingsTabs current="security" company={company} roles={roles} />} lead={tr("settings.security_lead")}>
      {error && <ErrorBanner message={error} onRetry={s ? undefined : reload} />}
      <SettingsCard title={tr("settings.sign_in_how")}>
        <SettingsNote>{tr("settings.sign_in_how_text")}</SettingsNote>
        <SettingsNote>{tr("settings.lost_badge_text")}</SettingsNote>
      </SettingsCard>
      {!s ? (
        !error && <Skeleton />
      ) : (
        <>
          <SettingsCard title={tr("settings.autolock")}>
            <SettingsNote>{tr("settings.autolock_text")}</SettingsNote>
            <SettingsRow label={tr("settings.autolock_after")}>
              <PickList label={tr("settings.autolock_after")} value={String(s.autolock_min)} options={AUTOLOCK} onChange={(v) => set({ autolock_min: Number(v) })} />
            </SettingsRow>
            <SettingsRow label={tr("settings.lock_after_shift")} htmlFor="sec-shift">
              <Checkbox id="sec-shift" label={tr("settings.lock_after_shift")} checked={s.lock_after_shift} onChange={() => set({ lock_after_shift: !s.lock_after_shift })} />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard title={tr("settings.wrong_pin")}>
            <SettingsRow label={tr("settings.wrong_pin_after")} hint={tr("settings.wrong_pin_hint")}>
              <PickList
                label={tr("settings.wrong_pin_after")}
                value={`${s.pin_attempts}/${s.pin_pause_min}`}
                options={PAUSES}
                onChange={(v) => {
                  const [n, m] = v.split("/").map(Number);
                  set({ pin_attempts: n, pin_pause_min: m });
                }}
              />
            </SettingsRow>
            <SettingsRow label={tr("settings.tell_owner")}>
              <a className="uk-btn uk-btn--text" href={NOTIFY_SETTINGS_HASH}>
                {tr("settings.set_in_notify")}
              </a>
            </SettingsRow>
          </SettingsCard>
          <SettingsCard title={tr("settings.confirm_actions")}>
            <SettingsNote>{tr("settings.confirm_actions_text")}</SettingsNote>
            {CONFIRM_GROUPS.map((g) => (
              <SettingsRow key={g} label={ACTIONS[g]} htmlFor={`sec-${g}`}>
                <Checkbox id={`sec-${g}`} label={ACTIONS[g]} checked={s.confirm.includes(g)} onChange={() => toggle(g)} />
              </SettingsRow>
            ))}
            <SettingsNote>{tr("settings.confirm_no_right")}</SettingsNote>
            <SettingsNote>{tr("settings.confirm_always")}</SettingsNote>
          </SettingsCard>
          {(changed || done) && (
            <SettingsDock>
              {done && <span aria-live="polite">{tr("settings.saved")}</span>}
              <Button variant="secondary" disabled={!changed || busy} onClick={revert}>
                {tr("common.revert")}
              </Button>
              <Button variant="primary" disabled={!changed || busy} onClick={() => void submit()}>
                {tr("kit.save")}
              </Button>
            </SettingsDock>
          )}
        </>
      )}
    </SettingsScreen>
  );
}
