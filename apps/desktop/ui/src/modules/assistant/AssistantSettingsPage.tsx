import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  ErrorBanner,
  PickList,
  Segmented,
  SettingsCard,
  SettingsDock,
  SettingsNote,
  SettingsRow,
  SettingsScreen,
  Skeleton,
  useLeaveGuard,
} from "@retail/ui-kit";
import { api, RequestError, type AssistantSettings, type AssistantSettingsView } from "../../api/client";
import { SettingsTabs } from "../settings/tabs";
import { tr } from "../../i18n";

/** «Настройки › Помощник» — вкладка раздела «Настройки» (право `settings.assistant`). */
export const ASSISTANT_SETTINGS_HASH = "#/settings/assist";

const MAX_DAY = 1000;
const KEEP: [string, string][] = [
  ["30", tr("assistant.keep_30")],
  ["90", tr("assistant.keep_90")],
  ["365", tr("assistant.keep_365")],
  ["0", tr("assistant.keep_forever")],
];
const dollars = (cents: number) => `$${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

/** Первое число следующего месяца — когда расход обнулится. */
function nextMonth(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `01.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

/**
 * «Настройки › Помощник» (макет SetAssist; ТЗ §9.9): вопросы в день, что делать у предела, черновики, вопросы о данных,
 * язык и хранение. Модель, ключи и месячный предел магазина — настройки сервера, здесь их только видно.
 */
export function AssistantSettingsPage({ session, company, roles, onLock }: { session: string; company: boolean; roles: boolean; onLock: (reason: string | null) => void }) {
  const [data, setData] = useState<AssistantSettingsView | null>(null);
  const [form, setForm] = useState<AssistantSettings | null>(null);
  const [day, setDay] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const adopt = (s: AssistantSettings) => {
    setForm(s);
    setDay(String(s.limit_per_user_day));
  };
  const load = useCallback(() => {
    setError(null);
    api
      .assistantSettings(session)
      .then((d) => {
        setData(d);
        adopt(d.settings);
      })
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof Error ? e.message : tr("notify.settings_load_failed"));
      });
  }, [session, onLock]);
  useEffect(load, [load]);
  const limit = /^\d+$/.test(day.trim()) ? Number(day) : 0;
  const badDay = limit < 1 || limit > MAX_DAY;
  const changed = Boolean(data && form && (day !== String(data.settings.limit_per_user_day) || JSON.stringify(form) !== JSON.stringify(data.settings)));
  useLeaveGuard(changed);
  const edit = (p: Partial<AssistantSettings>) => {
    setDone(false);
    setForm((f) => f && { ...f, ...p });
  };
  const save = async () => {
    if (!form || !data || badDay) return;
    const next = { ...form, limit_per_user_day: limit };
    setBusy(true);
    setError(null);
    try {
      await api.saveAssistantSettings(session, next);
      setData({ ...data, settings: next });
      adopt(next);
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
    } finally {
      setBusy(false);
    }
  };
  const budget = data?.budget;
  const percents = [...new Set([50, 80, 90, form?.notify_at_pct ?? 80])].sort((a, b) => a - b);
  return (
    <SettingsScreen tabs={<SettingsTabs current="assist" company={company} roles={roles} />} lead={tr("assistant.set_lead")}>
      {error && <ErrorBanner message={error} onRetry={form ? undefined : load} />}
      {!data || !form ? (
        <SettingsCard>
          <Skeleton />
        </SettingsCard>
      ) : (
        <>
          <SettingsCard title={tr("assistant.set_limits")}>
            <SettingsRow label={tr("assistant.set_spent")} hint={tr("assistant.set_spent_hint", { count: data.requests, date: nextMonth() })}>
              <b>{budget ? tr("assistant.set_spent_of", { spent: dollars(budget.spent_cents), limit: dollars(budget.limit_cents) }) : tr("assistant.set_no_link")}</b>
            </SettingsRow>
            {budget && !budget.ready && <SettingsNote>{tr("assistant.not_ready")}</SettingsNote>}
            <SettingsRow label={tr("assistant.set_day")} hint={tr("assistant.set_day_hint")} error={badDay ? tr("assistant.set_day_error", { max: MAX_DAY }) : null}>
              <input
                className="uk-fp__input"
                inputMode="numeric"
                aria-label={tr("assistant.set_day")}
                aria-invalid={badDay || undefined}
                value={day}
                onChange={(e) => {
                  setDone(false);
                  setDay(e.target.value);
                }}
              />
            </SettingsRow>
            <SettingsRow label={tr("assistant.set_on_limit")}>
              <Segmented
                label={tr("assistant.set_on_limit")}
                value={form.on_limit}
                options={[
                  ["block", tr("assistant.set_block")],
                  ["ask_owner", tr("assistant.set_ask_owner")],
                ]}
                onChange={(v) => edit({ on_limit: v })}
              />
            </SettingsRow>
            <SettingsRow label={tr("assistant.set_warn")} hint={tr("assistant.set_warn_hint")}>
              <PickList
                label={tr("assistant.set_warn")}
                value={String(form.notify_at_pct)}
                options={percents.map((n): [string, string] => [String(n), `${n} %`])}
                onChange={(v) => edit({ notify_at_pct: Number(v) })}
              />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard title={tr("assistant.set_work")}>
            <SettingsNote>{tr("assistant.set_work_note")}</SettingsNote>
            <SettingsRow label={tr("assistant.set_drafts")} hint={tr("assistant.set_drafts_hint")}>
              <Checkbox label={tr("assistant.set_drafts")} checked={form.drafts_enabled} onChange={() => edit({ drafts_enabled: !form.drafts_enabled })} />
            </SettingsRow>
            <SettingsRow label={tr("assistant.set_data")} hint={tr("assistant.set_data_hint")}>
              <Checkbox label={tr("assistant.set_data")} checked={form.data_enabled} onChange={() => edit({ data_enabled: !form.data_enabled })} />
            </SettingsRow>
            <SettingsRow label={tr("assistant.set_lang")}>
              <Segmented
                label={tr("assistant.set_lang")}
                value={form.answer_lang}
                options={[
                  ["app", tr("assistant.set_lang_app")],
                  ["ru", tr("assistant.set_lang_ru")],
                  ["kk", tr("assistant.set_lang_kk")],
                ]}
                onChange={(v) => edit({ answer_lang: v })}
              />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard title={tr("assistant.set_keep")}>
            <SettingsRow label={tr("assistant.set_keep_for")} hint={tr("assistant.set_keep_hint")}>
              <PickList label={tr("assistant.set_keep_for")} value={String(form.dialog_retention_days)} options={KEEP} onChange={(v) => edit({ dialog_retention_days: Number(v) })} />
            </SettingsRow>
          </SettingsCard>
          {(changed || done) && (
            <SettingsDock>
              {done && !changed && <span aria-live="polite">{tr("notify.settings_saved")}</span>}
              <Button variant="secondary" disabled={!changed || busy} onClick={() => adopt(data.settings)}>
                {tr("common.revert")}
              </Button>
              <Button variant="primary" disabled={!changed || busy || badDay} onClick={() => void save()}>
                {tr("kit.save")}
              </Button>
            </SettingsDock>
          )}
        </>
      )}
    </SettingsScreen>
  );
}
