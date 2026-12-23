import { useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  currencySign,
  ErrorBanner,
  NOTIFY_SECTIONS,
  NotifyEventGroup,
  NotifyEventRow,
  NotifyThreshold,
  PickList,
  SettingsCard,
  SettingsDock,
  SettingsNote,
  SettingsRow,
  SettingsScreen,
  Skeleton,
  StatusPill,
  useLeaveGuard,
} from "@retail/ui-kit";
import { api, RequestError, type NotifyEventSetting, type NotifySettings, type TelegramCode } from "../../api/client";
import { SettingsTabs } from "../settings/tabs";
import { parseThreshold, parseTime, thresholdInput, thresholdText, thresholdUnit, timeText } from "./settings";
import { tr } from "../../i18n";

const LEVELS: [string, string][] = [
  ["error", tr("kit.error")],
  ["warning", tr("notify.warning")],
  ["info", tr("notify.info")],
];

/** Правка события на экране: порог — текстом поля. */
type Draft = NotifyEventSetting & { text: string };

interface Mine {
  desktop: boolean;
  from: string;
  to: string;
}

const toDrafts = (s: NotifySettings): Draft[] => s.events.map((e) => ({ ...e, text: thresholdText(e.unit, e.threshold) }));
const toMine = (s: NotifySettings): Mine => ({ desktop: s.mine.desktop, from: timeText(s.mine.quiet_from), to: timeText(s.mine.quiet_to) });

/**
 * «Настройки › Уведомления» (макет SetNotify; ADR-0046 п. 7): выбор роли сверху — без права «Настройки уведомлений»
 * только своя; разделы сворачиваются; порог и уровень едины для всех ролей, «Получает» и каналы — для роли. Системную
 * ошибку получают все роли, «Ошибка» в программе и в Telegram не отключается, у «Смена закрыта с расхождением» и «Нет
 * связи» уровень закреплён. «Мои каналы» — личные.
 */
export function NotifySettingsPage({ session, company, roles, onLock }: { session: string; company: boolean; roles: boolean; onLock: (reason: string | null) => void }) {
  const [data, setData] = useState<NotifySettings | null>(null);
  const [events, setEvents] = useState<Draft[]>([]);
  const [mine, setMine] = useState<Mine>({ desktop: true, from: "22:00", to: "08:00" });
  const [role, setRole] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({ pos: true });
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const adopt = (s: NotifySettings) => {
    setData(s);
    setEvents(toDrafts(s));
    setMine(toMine(s));
    setErrors({});
  };
  const load = () => {
    setError(null);
    api
      .notifySettings(session, role)
      .then(adopt)
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof Error ? e.message : tr("notify.settings_load_failed"));
      });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [session, role]);
  const changed = Boolean(
    data && (JSON.stringify(events) !== JSON.stringify(toDrafts(data)) || JSON.stringify(mine) !== JSON.stringify(toMine(data))),
  );
  useLeaveGuard(changed);
  const edit = (code: string, p: Partial<Draft>) => {
    setDone(false);
    setEvents((list) => list.map((e) => (e.code === code ? { ...e, ...p } : e)));
    setErrors((x) => ({ ...x, [code]: "" }));
  };
  const editMine = (p: Partial<Mine>) => {
    setDone(false);
    setMine((m) => ({ ...m, ...p }));
    setErrors((x) => ({ ...x, quiet: "" }));
  };
  const save = async (): Promise<boolean> => {
    if (!data) return false;
    const errs: Record<string, string> = {};
    const out = events.map((e) => {
      const t = e.unit && data.can_manage ? parseThreshold(e.unit, e.text) : e.threshold;
      if (typeof t === "string") errs[e.code] = t;
      return { code: e.code, threshold: typeof t === "number" ? t : e.threshold, level: e.level, receive: e.receive, in_app: e.in_app, desktop: e.desktop, telegram: e.telegram };
    });
    const from = parseTime(mine.from);
    const to = parseTime(mine.to);
    if (from === null || to === null) errs.quiet = tr("notify.time_range_error");
    setErrors(errs);
    if (Object.values(errs).some(Boolean) || from === null || to === null) {
      // К первому полю с ошибкой — его видно, даже если раздел ниже (замечание 333).
      window.setTimeout(() => {
        const bad = document.querySelector<HTMLElement>('.uk-nset-table [aria-invalid="true"], .uk-nset-time [aria-invalid="true"]');
        bad?.scrollIntoView({ block: "center" });
        bad?.focus({ preventScroll: true });
      });
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      adopt(await api.saveNotifySettings(session, { role_id: data.role_id, events: out, mine: { desktop: mine.desktop, quiet_from: from, quiet_to: to } }));
      setDone(true);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
      return false;
    } finally {
      setBusy(false);
    }
  };
  // Сменили роль с несохранёнными правками — «Сохранить изменения?», а не молча потерять их (замечание 335).
  const [askRole, setAskRole] = useState<string | null>(null);
  const pickRole = (v: string) => {
    if (changed) return setAskRole(v);
    setDone(false);
    setRole(v);
  };
  // Тихие часы: неверное время — поле красное и ошибка под полями сразу (замечание 337).
  const badFrom = mine.from.trim() !== "" && parseTime(mine.from) === null;
  const badTo = mine.to.trim() !== "" && parseTime(mine.to) === null;
  const currency = currencySign();
  return (
    <SettingsScreen
      tabs={<SettingsTabs current="notify" company={company} roles={roles} />}
      lead={tr("notify.lead")}
    >
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data ? (
        <SettingsCard>
          <Skeleton />
        </SettingsCard>
      ) : (
        <>
          <SettingsCard>
            <SettingsRow label={tr("common.role")} hint={tr("notify.only_own_role")}>
              <PickList
                label={tr("common.role")}
                value={data.role_id}
                options={data.roles.map((r): [string, string] => [r.id, r.name])}
                disabled={!data.can_manage}
                onChange={pickRole}
              />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard title={tr("notify.event_params")} wide>
            <SettingsNote>{tr("notify.event_params_hint")}</SettingsNote>
            {NOTIFY_SECTIONS.map(([section, title]) => {
              const rows = events.filter((e) => e.section === section);
              if (rows.length === 0) return null;
              return (
                <NotifyEventGroup
                  key={section}
                  title={title}
                  summary={tr("notify.receives_of", { receive: rows.filter((e) => e.receive).length, rows: rows.length })}
                  open={Boolean(open[section])}
                  onToggle={() => setOpen((o) => ({ ...o, [section]: !o[section] }))}
                >
                  {rows.map((e) => {
                    const error = e.level === "error";
                    const locked = error && e.receive;
                    return (
                      <NotifyEventRow
                        key={e.code}
                        name={e.label}
                        cells={[
                          e.unit ? (
                            data.can_manage ? (
                              <NotifyThreshold
                                label={tr("notify.event_threshold", { e: e.label })}
                                value={e.text}
                                unit={thresholdUnit(e.unit, e.threshold, currency)}
                                error={errors[e.code] || null}
                                onChange={(v) => {
                                  const text = thresholdInput(e.unit, v);
                                  edit(e.code, { text });
                                  // Ошибка — у поля сразу при наборе, а не после «Сохранить» (замечание 333).
                                  const r = text.trim() ? parseThreshold(e.unit, text) : null;
                                  if (typeof r === "string") setErrors((x) => ({ ...x, [e.code]: r }));
                                }}
                              />
                            ) : (
                              `${e.text} ${thresholdUnit(e.unit, e.threshold, currency)}`.trim()
                            )
                          ) : (
                            "—"
                          ),
                          e.pinned || !data.can_manage ? (
                            <StatusPill kind={error ? "warn" : e.level === "info" ? "mute" : "info"}>{LEVELS.find(([k]) => k === e.level)?.[1] ?? e.level}</StatusPill>
                          ) : (
                            <PickList label={tr("notify.event_level", { e: e.label })} value={e.level} options={LEVELS} onChange={(v) => edit(e.code, { level: v })} />
                          ),
                          <Checkbox
                            label={tr("notify.event_role_receives", { e: e.label })}
                            checked={e.receive}
                            disabled={e.receive_locked}
                            onChange={() => edit(e.code, { receive: !e.receive, in_app: !e.receive, telegram: !e.receive && e.telegram })}
                          />,
                          <Checkbox label={tr("notify.event_in_app", { e: e.label })} checked={e.receive && (locked || e.in_app)} disabled={locked || !e.receive} onChange={() => edit(e.code, { in_app: !e.in_app })} />,
                          <Checkbox label={tr("notify.event_on_computer", { e: e.label })} checked={e.receive && e.desktop} disabled={!e.receive} onChange={() => edit(e.code, { desktop: !e.desktop })} />,
                          <Checkbox label={tr("notify.event_in_telegram", { e: e.label })} checked={e.receive && (locked || e.telegram)} disabled={locked || !e.receive} onChange={() => edit(e.code, { telegram: !e.telegram })} />,
                        ]}
                      />
                    );
                  })}
                </NotifyEventGroup>
              );
            })}
            <SettingsNote>
              {tr("notify.footnote")}
            </SettingsNote>
          </SettingsCard>
          <SettingsCard title={tr("notify.my_channels")}>
            <SettingsNote>{tr("notify.my_channels_hint")}</SettingsNote>
            <SettingsRow label={tr("notify.system_notifications")} hint={tr("notify.system_notifications_hint")}>
              <Checkbox label={tr("notify.system_notifications")} checked={mine.desktop} onChange={() => editMine({ desktop: !mine.desktop })} />
            </SettingsRow>
            <TelegramRow session={session} mine={data.mine} onChanged={() =>
                api.notifySettings(session, role).then((x) => {
                  setData((d) => (d ? { ...d, mine: { ...d.mine, telegram: x.mine.telegram } } : x));
                  return x.mine.telegram;
                })
              }
            />
            <SettingsRow
              label={tr("notify.telegram_quiet_hours")}
              hint={tr("notify.quiet_hours_hint")}
              error={badFrom || badTo ? tr("notify.time_range_error") : errors.quiet || null}
              reserve
            >
              <span className="uk-nset-time">
                {tr("kit.from_time")}
                <input className="uk-fp__input" aria-label={tr("notify.quiet_from")} aria-invalid={badFrom || undefined} value={mine.from} onChange={(ev) => editMine({ from: ev.target.value })} />
                {tr("common.to_time")}
                <input className="uk-fp__input" aria-label={tr("notify.quiet_to")} aria-invalid={badTo || undefined} value={mine.to} onChange={(ev) => editMine({ to: ev.target.value })} />
              </span>
            </SettingsRow>
          </SettingsCard>
          {/* «Отменить · Сохранить» — закреплённой полосой внизу экрана, как в «Ролях и правах» (замечание 336). */}
          {(changed || done) && (
            <SettingsDock>
              {done && !changed && <span aria-live="polite">{tr("notify.settings_saved")}</span>}
              <Button variant="secondary" disabled={!changed || busy} onClick={() => adopt(data)}>
                {tr("common.revert")}
              </Button>
              <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
                {tr("kit.save")}
              </Button>
            </SettingsDock>
          )}
          {askRole && (
            <ConfirmDialog
              title={tr("notify.save_changes_question")}
              text={tr("notify.role_changes_unsaved", { roleId: data.roles.find((r) => r.id === data.role_id)?.name ?? "" })}
              okLabel={tr("kit.save")}
              danger={false}
              pin={false}
              other={{
                label: tr("notify.do_not_save"),
                onClick: () => {
                  const next = askRole;
                  setAskRole(null);
                  setDone(false);
                  setRole(next);
                },
              }}
              onConfirm={async () => {
                const next = askRole;
                setAskRole(null);
                if (await save()) setRole(next);
              }}
              onClose={() => setAskRole(null)}
            />
          )}
        </>
      )}
    </SettingsScreen>
  );
}

/**
 * «Мои каналы › Telegram» (макет SetNotify): «Не подключён» → «Подключить» → код привязки на 10 минут (отправить боту)
 * → «Готово» → «Подключён: имя» и «Отвязать». Токена бота в программе нет — код выдаёт сервер (ADR-0046 п. 10).
 */
function TelegramRow({ session, mine, onChanged }: { session: string; mine: NotifySettings["mine"]; onChanged: () => Promise<string | null> }) {
  const [code, setCode] = useState<TelegramCode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("notify.failed_try_again"));
    } finally {
      setBusy(false);
    }
  };
  const hint = mine.bot ? tr("notify.bot_link", { bot: mine.bot }) : tr("notify.telegram_not_configured");
  return (
    <SettingsRow label="Telegram" hint={hint} error={error}>
      {mine.telegram !== null ? (
        <span className="uk-nset-tg">
          <span>{tr("notify.connected_as")} {mine.telegram}</span>
          {note && <span aria-live="polite">{note}</span>}
          <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
            await api.telegramUnlink(session);
            await onChanged();
          })}>
            {tr("common.unlink")}
          </Button>
        </span>
      ) : code ? (
        <span className="uk-nset-tg">
          <span className="uk-nset-tg__code" aria-label={tr("notify.link_code")}>
            <small>{tr("notify.link_code")}</small>
            <b>{`${code.code.slice(0, 3)} ${code.code.slice(3)}`}</b>
            <small>{tr("notify.valid_for")} {code.minutes} {tr("notify.minutes_short")}</small>
          </span>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if ((await onChanged()) === null) {
                  setError(tr("notify.code_not_received"));
                  return;
                }
                setCode(null);
                setNote(tr("notify.telegram_connected"));
              })
            }
          >
            {tr("common.done")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setCode(null)}>
            {tr("kit.cancel")}
          </Button>
        </span>
      ) : (
        <span className="uk-nset-tg">
          <span>{tr("notify.not_connected")}</span>
          <Button variant="secondary" disabled={busy || !mine.bot} onClick={() => void run(async () => setCode(await api.telegramCode(session)))}>
            {tr("notify.connect")}
          </Button>
          {note && <span aria-live="polite">{note}</span>}
        </span>
      )}
    </SettingsRow>
  );
}
