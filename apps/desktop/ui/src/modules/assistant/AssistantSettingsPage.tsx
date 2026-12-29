import { useCallback } from "react";
import { ErrorBanner, SettingHint, SettingLine, SettingPick, SettingsColumns, SettingsGroup, SettingsScreen, SettingSwitch, SettingText, Skeleton, type SettingOption } from "@retail/ui-kit";
import { api, RequestError, type AssistantSettingsView } from "../../api/client";
import { SettingsTabs } from "../settings/tabs";
import { useSetting } from "../settings/useSetting";
import { OwnAi } from "./OwnAi";
import { tr } from "../../i18n";

/** «Настройки › Помощник» — вкладка раздела «Настройки» (право `settings.assistant`). */
export const ASSISTANT_SETTINGS_HASH = "#/settings/assist";

const MAX_DAY = 1000;
const KEEP: SettingOption[] = [
  ["30", tr("assistant.keep_30")],
  ["90", tr("assistant.keep_90")],
  ["365", tr("assistant.keep_365")],
  ["0", tr("assistant.keep_forever")],
];
const ON_LIMIT: SettingOption[] = [
  ["block", tr("assistant.set_block")],
  ["ask_owner", tr("assistant.set_ask_owner")],
];
const LANGS: SettingOption[] = [
  ["app", tr("assistant.set_lang_app")],
  ["ru", tr("assistant.set_lang_ru")],
  ["kk", tr("assistant.set_lang_kk")],
];
const dayError = (v: string) => (/^\d+$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= MAX_DAY ? null : tr("assistant.set_day_error", { max: MAX_DAY }));
const dollars = (cents: number) => `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, "0")}\u00a0$`;

/** Первое число следующего месяца — когда расход обнулится. */
function nextMonth(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  return `01.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`;
}

/**
 * «Настройки › Помощник» (ТЗ §9.9; ADR-0069, 0086): вопросы в день, что делать у предела, черновики, вопросы о данных,
 * язык и хранение. Модель, ключи и месячный предел магазина — настройки сервера, здесь их только видно.
 */
export function AssistantSettingsPage({ session, company, roles, onLock }: { session: string; company: boolean; roles: boolean; onLock: (reason: string | null) => void }) {
  const load = useCallback(async () => {
    try {
      return await api.assistantSettings(session);
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) onLock(null);
      throw e;
    }
  }, [session, onLock]);
  const save = useCallback(
    async (v: AssistantSettingsView) => {
      await api.saveAssistantSettings(session, v.settings);
      return v;
    },
    [session],
  );
  const { value: data, error, reload, put } = useSetting(load, save);
  const s = data?.settings;
  const set = (p: Partial<AssistantSettingsView["settings"]>) => (data ? put({ settings: { ...data.settings, ...p } }) : Promise.resolve(null));
  const budget = data?.budget;
  const percents = [...new Set([50, 80, 90, s?.notify_at_pct ?? 80])].sort((a, b) => a - b);
  return (
    <SettingsScreen tabs={<SettingsTabs current="assist" company={company} roles={roles} />}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {!data || !s ? (
        !error && <Skeleton />
      ) : (
        <SettingsColumns
          left={
            <>
              <SettingsGroup title={tr("assistant.set_limits")} hint={tr("assistant.set_limits_hint")}>
                <SettingLine
                  name={tr("assistant.set_spent")}
                  summary={budget ? tr("assistant.set_spent_of", { spent: dollars(budget.spent_cents), limit: dollars(budget.limit_cents) }) : tr("assistant.set_no_link")}
                >
                  <SettingHint>{tr("assistant.set_spent_hint", { count: data.requests, date: nextMonth() })}</SettingHint>
                  {budget && !budget.ready && <SettingHint>{tr("assistant.not_ready")}</SettingHint>}
                </SettingLine>
                <SettingText
                  name={tr("assistant.set_day")}
                  value={String(s.limit_per_user_day)}
                  numeric
                  hint={tr("assistant.set_day_hint")}
                  check={dayError}
                  onSave={(v) => set({ limit_per_user_day: Number(v) })}
                />
                <SettingPick name={tr("assistant.set_on_limit")} value={s.on_limit} options={ON_LIMIT} onSave={(on_limit) => set({ on_limit })} />
                <SettingPick
                  name={tr("assistant.set_warn")}
                  value={String(s.notify_at_pct)}
                  options={percents.map((n): SettingOption => [String(n), `${n} %`])}
                  summary={tr("assistant.set_warn_at", { n: s.notify_at_pct })}
                  hint={tr("assistant.set_warn_hint")}
                  onSave={(v) => set({ notify_at_pct: Number(v) })}
                />
              </SettingsGroup>
              <OwnAi session={session} />
            </>
          }
          right={
            <>
              <SettingsGroup title={tr("assistant.set_work")} hint={tr("assistant.set_work_note")}>
                <SettingSwitch name={tr("assistant.set_drafts")} hint={tr("assistant.set_drafts_hint")} on={s.drafts_enabled} onSave={(drafts_enabled) => set({ drafts_enabled })} />
                <SettingSwitch name={tr("assistant.set_data")} hint={tr("assistant.set_data_hint")} on={s.data_enabled} onSave={(data_enabled) => set({ data_enabled })} />
                <SettingPick name={tr("assistant.set_lang")} value={s.answer_lang} options={LANGS} onSave={(answer_lang) => set({ answer_lang })} />
              </SettingsGroup>
              <SettingsGroup title={tr("assistant.set_keep")} hint={tr("assistant.set_keep_hint")}>
                <SettingPick name={tr("assistant.set_keep_for")} value={String(s.dialog_retention_days)} options={KEEP} onSave={(v) => set({ dialog_retention_days: Number(v) })} />
              </SettingsGroup>
            </>
          }
        />
      )}
    </SettingsScreen>
  );
}
