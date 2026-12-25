import { useEffect, useState } from "react";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  currencySign,
  ErrorBanner,
  NotifyChips,
  NotifyColumns,
  NotifyEventLine,
  NotifyField,
  NotifySectionTabs,
  NotifyThreshold,
  NotifyTypeCard,
  PickList,
  SettingsCard,
  SettingsDock,
  SettingsNote,
  SettingsRow,
  SettingsScreen,
  Skeleton,
  useLeaveGuard,
  type NotifySection,
} from "@retail/ui-kit";
import { api, RequestError, type NotifyEventSetting, type NotifySettings, type TelegramCode } from "../../api/client";
import { SettingsTabs } from "../settings/tabs";
import { eventSummary, freqLabel, PLACES, parseThreshold, parseTime, placeLabel, thresholdInput, thresholdLabel, thresholdText, thresholdUnit, thresholdWord, timeText, type Place } from "./settings";
import { tr } from "../../i18n";

/** Правка события на экране: порог — текстом поля. */
type Draft = NotifyEventSetting & { text: string };

interface Mine {
  desktop: boolean;
  from: string;
  to: string;
}

const toDrafts = (s: NotifySettings): Draft[] => s.events.map((e) => ({ ...e, text: thresholdText(e.unit, e.threshold) }));
const toMine = (s: NotifySettings): Mine => ({ desktop: s.mine.desktop, from: timeText(s.mine.quiet_from), to: timeText(s.mine.quiet_to) });

/** Карточки типов по колонкам: слева то, что требует внимания, справа — контроль и сведения. */
const LEFT = ["error", "warning", "confirm"];
const RIGHT = ["control", "info"];

/** Время сводок на экране: время — текстом поля. */
interface Digest {
  time: string;
  weekday: string;
}
const toDigest = (s: NotifySettings): Digest => ({ time: timeText(s.digest.minute), weekday: String(s.digest.weekday) });

/**
 * «Настройки › Уведомления» (ADR-0084): роль — сверху, разделы — вкладками, внутри — карточки типов. У события —
 * переключатель и строка с итогом, настройка раскрывается нажатием. Порог и время сводок едины для всех ролей,
 * периодичность и места показа — для роли. «Мои каналы» — личные, отдельной карточкой.
 */
export function NotifySettingsPage({ session, company, roles, onLock }: { session: string; company: boolean; roles: boolean; onLock: (reason: string | null) => void }) {
  const [data, setData] = useState<NotifySettings | null>(null);
  const [events, setEvents] = useState<Draft[]>([]);
  const [mine, setMine] = useState<Mine>({ desktop: true, from: "22:00", to: "08:00" });
  const [role, setRole] = useState<string | null>(null);
  const [digest, setDigest] = useState<Digest>({ time: "09:00", weekday: "1" });
  const [section, setSection] = useState<NotifySection>("pos");
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const adopt = (s: NotifySettings) => {
    setData(s);
    setEvents(toDrafts(s));
    setMine(toMine(s));
    setDigest(toDigest(s));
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
    data &&
      (JSON.stringify(events) !== JSON.stringify(toDrafts(data)) ||
        JSON.stringify(mine) !== JSON.stringify(toMine(data)) ||
        JSON.stringify(digest) !== JSON.stringify(toDigest(data))),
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
  const editDigest = (p: Partial<Digest>) => {
    setDone(false);
    setDigest((d) => ({ ...d, ...p }));
    setErrors((x) => ({ ...x, digest: "" }));
  };
  const toggle = (e: Draft) => {
    if (e.freq !== "off") return edit(e.code, { freq: "off" });
    const was = data?.events.find((x) => x.code === e.code)?.freq;
    // Включили — с прежней периодичностью; мест нет — в программе.
    edit(e.code, { freq: was && was !== "off" ? was : e.freqs[0], in_app: e.in_app || !PLACES.some((p) => e[p]) });
  };
  // Сняли последнее место — показывать негде, событие выключается.
  const togglePlace = (e: Draft, p: Place) => edit(e.code, e[p] && PLACES.every((x) => x === p || !e[x]) ? { freq: "off" } : { [p]: !e[p] });
  const save = async (): Promise<boolean> => {
    if (!data) return false;
    const errs: Record<string, string> = {};
    const out = events.map((e) => {
      const t = e.unit && data.can_manage ? parseThreshold(e.unit, e.text) : e.threshold;
      if (typeof t === "string") errs[e.code] = t;
      return { code: e.code, threshold: typeof t === "number" ? t : e.threshold, freq: e.freq, in_app: e.in_app, till: e.till, desktop: e.desktop, telegram: e.telegram };
    });
    const from = parseTime(mine.from);
    const to = parseTime(mine.to);
    if (from === null || to === null) errs.quiet = tr("notify.time_range_error");
    const at = parseTime(digest.time);
    if (at === null) errs.digest = tr("notify.time_range_error");
    setErrors(errs);
    if (Object.values(errs).some(Boolean) || from === null || to === null || at === null) {
      // Ошибка в свёрнутом событии или в другом разделе — открыть его.
      const wrong = events.find((e) => errs[e.code]);
      if (wrong) {
        setSection(wrong.section as NotifySection);
        setOpen(wrong.code);
      }
      // К первому полю с ошибкой — его видно, даже если раздел ниже (замечание 333).
      window.setTimeout(() => {
        const bad = document.querySelector<HTMLElement>('.uk-nset-ev [aria-invalid="true"], .uk-nset-time [aria-invalid="true"]');
        bad?.scrollIntoView({ block: "center" });
        bad?.focus({ preventScroll: true });
      });
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      adopt(await api.saveNotifySettings(session, { role_id: data.role_id, events: out, digest: { minute: at, weekday: Number(digest.weekday) }, mine: { desktop: mine.desktop, quiet_from: from, quiet_to: to } }));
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
  const badDigest = digest.time.trim() !== "" && parseTime(digest.time) === null;
  const currency = currencySign();
  const card = (level: string) => {
    const rows = events.filter((e) => e.section === section && e.level === level);
    if (!data || rows.length === 0) return null;
    return (
      <NotifyTypeCard key={level} level={level}>
        {rows.map((e) => (
          <NotifyEventLine
            key={e.code}
            name={e.name}
            summary={eventSummary(e, currency)}
            on={e.freq !== "off"}
            open={open === e.code}
            onToggle={() => setOpen((o) => (o === e.code ? null : e.code))}
            onSwitch={() => toggle(e)}
          >
            {e.unit && (
              <NotifyField label={thresholdLabel(e.unit)}>
                {data.can_manage ? (
                  <NotifyThreshold
                    label={`${e.name}: ${thresholdLabel(e.unit).toLowerCase()}`}
                    word={thresholdWord(e.unit)}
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
                  <span>{`${thresholdWord(e.unit)} ${e.text} ${thresholdUnit(e.unit, e.threshold, currency)}`.trim()}</span>
                )}
              </NotifyField>
            )}
            {e.freqs.length > 1 && (
              <NotifyField label={tr("notify.frequency")}>
                <NotifyChips radio options={e.freqs.map((f): [string, string] => [f, freqLabel(f, e.freqs)])} selected={[e.freq]} onPick={(f) => edit(e.code, { freq: f })} />
              </NotifyField>
            )}
            <NotifyField label={tr("notify.where")}>
              <NotifyChips
                options={PLACES.filter((p) => p !== "till" || e.till_allowed).map((p): [string, string] => [p, placeLabel(p)])}
                selected={PLACES.filter((p) => e[p])}
                onPick={(p) => togglePlace(e, p as Place)}
              />
            </NotifyField>
          </NotifyEventLine>
        ))}
      </NotifyTypeCard>
    );
  };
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
          <NotifySectionTabs value={section} onChange={setSection} />
          <NotifyColumns left={LEFT.map(card)} right={RIGHT.map(card)} />
          <SettingsCard title={tr("notify.digest_time")}>
            <SettingsNote>{tr("notify.digest_hint")}</SettingsNote>
            <SettingsRow label={tr("notify.once_a_day")} error={badDigest ? tr("notify.time_range_error") : errors.digest || null} reserve>
              <span className="uk-nset-time">
                {tr("notify.at")}
                <input className="uk-fp__input" aria-label={tr("notify.digest_time")} aria-invalid={badDigest || undefined} disabled={!data.can_manage} value={digest.time} onChange={(ev) => editDigest({ time: ev.target.value })} />
              </span>
            </SettingsRow>
            <SettingsRow label={tr("notify.once_a_week")}>
              <PickList
                label={tr("notify.weekday")}
                value={digest.weekday}
                options={["1", "2", "3", "4", "5", "6", "7"].map((d): [string, string] => [d, tr(`common.weekday_${d}` as "common.weekday_1")])}
                disabled={!data.can_manage}
                onChange={(weekday) => editDigest({ weekday })}
              />
            </SettingsRow>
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
