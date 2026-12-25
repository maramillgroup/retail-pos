import { useCallback, useRef, useState } from "react";
import {
  AreaTabs,
  Button,
  currencySign,
  ErrorBanner,
  NotifyChips,
  NotifyField,
  NotifyTypeCard,
  PickList,
  SettingField,
  SettingHint,
  SettingLine,
  SettingRange,
  SettingsColumns,
  SettingsGroup,
  SettingsScreen,
  SettingSwitch,
  Skeleton,
  notifyArea,
  type SettingsArea,
} from "@retail/ui-kit";
import { api, RequestError, type NotifyEventSetting, type NotifySettings, type TelegramCode } from "../../api/client";
import { SettingsTabs } from "../settings/tabs";
import { useSetting } from "../settings/useSetting";
import { eventSummary, freqLabel, PLACES, parseThreshold, parseTime, placeLabel, thresholdInput, thresholdLabel, thresholdText, thresholdUnit, thresholdWord, timeText, type Place } from "./settings";
import { tr } from "../../i18n";

/** Карточки типов по колонкам: слева то, что требует внимания, справа — контроль и сведения. */
const LEFT = ["error", "warning", "confirm"];
const RIGHT = ["control", "info"];

const DAYS = ["1", "2", "3", "4", "5", "6", "7"].map((d): [string, string] => [d, tr(`common.weekday_${d}` as "common.weekday_1")]);
const timeError = (v: string) => (parseTime(v) === null ? tr("notify.time_range_error") : null);
const rangeError = (from: string, to: string) => timeError(from) ?? timeError(to);

/**
 * «Настройки › Уведомления» (ADR-0084, 0086): роль — сверху, разделы — четырьмя группами, внутри — карточки типов. У события —
 * переключатель и строка с итогом, настройка раскрывается нажатием и сохраняется сразу. Порог и время сводок едины для
 * всех ролей, периодичность и места показа — для роли. «Мои каналы» — личные.
 */
export function NotifySettingsPage({ session, company, roles, onLock }: { session: string; company: boolean; roles: boolean; onLock: (reason: string | null) => void }) {
  const [role, setRole] = useState<string | null>(null);
  // Список ролей остаётся на экране, пока загружается другая роль.
  const [names, setNames] = useState<NotifySettings["roles"]>([]);
  const [area, setArea] = useState<SettingsArea>("sales");
  const [open, setOpen] = useState<string | null>(null);
  /** Периодичность до выключения: включили снова — та же. */
  const last = useRef<Record<string, string>>({});
  const load = useCallback(async () => {
    try {
      const s = await api.notifySettings(session, role);
      setNames(s.roles);
      return s;
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) onLock(null);
      throw e;
    }
  }, [session, role, onLock]);
  const save = useCallback(
    (s: NotifySettings) =>
      api.saveNotifySettings(session, {
        role_id: s.role_id,
        events: s.events.map(({ code, threshold, freq, in_app, till, desktop, telegram }) => ({ code, threshold, freq, in_app, till, desktop, telegram })),
        digest: s.digest,
        mine: { desktop: s.mine.desktop, quiet_from: s.mine.quiet_from, quiet_to: s.mine.quiet_to },
      }),
    [session],
  );
  const { value: data, error, reload, put } = useSetting(load, save);
  const edit = (code: string, p: Partial<NotifyEventSetting>) => (data ? put({ events: data.events.map((e) => (e.code === code ? { ...e, ...p } : e)) }) : Promise.resolve(null));
  const toggle = (e: NotifyEventSetting) => {
    if (e.freq !== "off") {
      last.current[e.code] = e.freq;
      return void edit(e.code, { freq: "off" });
    }
    // Включили — настройка открыта, периодичность прежняя; мест нет — в программе.
    setOpen(e.code);
    void edit(e.code, { freq: last.current[e.code] ?? e.freqs[0], in_app: e.in_app || !PLACES.some((p) => e[p]) });
  };
  // Сняли последнее место — показывать негде, событие выключается.
  const togglePlace = (e: NotifyEventSetting, p: Place) => void edit(e.code, e[p] && PLACES.every((x) => x === p || !e[x]) ? { freq: "off" } : { [p]: !e[p] });
  const currency = currencySign();
  const threshold = (e: NotifyEventSetting) =>
    e.unit && (
      <SettingField
        label={thresholdLabel(e.unit)}
        spoken={`${e.name}: ${thresholdLabel(e.unit).toLowerCase()}`}
        numeric
        word={thresholdWord(e.unit)}
        unit={thresholdUnit(e.unit, e.threshold, currency)}
        value={thresholdText(e.unit, e.threshold)}
        disabled={!data?.can_manage}
        clean={(v) => thresholdInput(e.unit, v)}
        // Ошибка — у поля сразу при наборе (замечание 333).
        check={(v) => {
          const r = parseThreshold(e.unit, v);
          return typeof r === "string" ? r : null;
        }}
        onSave={(v) => {
          const r = parseThreshold(e.unit, v);
          return typeof r === "string" ? Promise.resolve(r) : edit(e.code, { threshold: r });
        }}
      />
    );
  const card = (level: string) => {
    const rows = data?.events.filter((e) => notifyArea(e.section) === area && e.level === level) ?? [];
    if (rows.length === 0) return null;
    return (
      <NotifyTypeCard key={level} level={level}>
        {rows.map((e) => (
          <SettingLine
            key={e.code}
            name={e.name}
            summary={eventSummary({ ...e, text: thresholdText(e.unit, e.threshold) }, currency)}
            on={e.freq !== "off"}
            open={open === e.code}
            onToggle={() => setOpen((o) => (o === e.code ? null : e.code))}
            onSwitch={() => toggle(e)}
          >
            {threshold(e)}
            {e.freqs.length > 1 && (
              <NotifyField label={tr("notify.frequency")}>
                <NotifyChips radio options={e.freqs.map((f): [string, string] => [f, freqLabel(f, e.freqs)])} selected={[e.freq]} onPick={(f) => void edit(e.code, { freq: f })} />
              </NotifyField>
            )}
            <NotifyField label={tr("notify.where")}>
              <NotifyChips
                options={PLACES.filter((p) => p !== "till" || e.till_allowed).map((p): [string, string] => [p, placeLabel(p)])}
                selected={PLACES.filter((p) => e[p])}
                onPick={(p) => togglePlace(e, p as Place)}
              />
            </NotifyField>
          </SettingLine>
        ))}
      </NotifyTypeCard>
    );
  };
  const digest = data && (
    <SettingsGroup title={tr("notify.digest_time")} hint={tr("notify.digest_hint")}>
      <SettingLine name={tr("notify.once_a_day")} summary={timeText(data.digest.minute)}>
        <SettingField
          label={tr("notify.digest_time")}
          numeric
          word={tr("notify.at")}
          value={timeText(data.digest.minute)}
          disabled={!data.can_manage}
          check={timeError}
          onSave={(v) => put({ digest: { ...data.digest, minute: parseTime(v) ?? data.digest.minute } })}
        />
      </SettingLine>
      <SettingLine name={tr("notify.once_a_week")} summary={DAYS.find(([d]) => d === String(data.digest.weekday))?.[1]}>
        <PickList label={tr("notify.weekday")} value={String(data.digest.weekday)} options={DAYS} disabled={!data.can_manage} onChange={(d) => void put({ digest: { ...data.digest, weekday: Number(d) } })} />
      </SettingLine>
    </SettingsGroup>
  );
  const channels = data && (
    <SettingsGroup title={tr("notify.my_channels")} hint={tr("notify.my_channels_hint")}>
      <SettingSwitch name={tr("notify.system_notifications")} hint={tr("notify.system_notifications_hint")} on={data.mine.desktop} onSave={(desktop) => put({ mine: { ...data.mine, desktop } })} />
      <TelegramRow session={session} mine={data.mine} onChanged={async () => (await reload())?.mine.telegram ?? null} />
      <SettingLine name={tr("notify.telegram_quiet_hours")} summary={`${timeText(data.mine.quiet_from)}–${timeText(data.mine.quiet_to)}`}>
        <SettingRange
          label={tr("notify.telegram_quiet_hours")}
          labels={[tr("notify.quiet_from"), tr("notify.quiet_to")]}
          from={timeText(data.mine.quiet_from)}
          to={timeText(data.mine.quiet_to)}
          check={rangeError}
          hint={tr("notify.quiet_hours_hint")}
          onSave={([from, to]) => put({ mine: { ...data.mine, quiet_from: parseTime(from) ?? data.mine.quiet_from, quiet_to: parseTime(to) ?? data.mine.quiet_to } })}
        />
      </SettingLine>
    </SettingsGroup>
  );
  return (
    <SettingsScreen tabs={<SettingsTabs current="notify" company={company} roles={roles} />}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      <div className="uk-nset-bar">
        <PickList
          label={tr("common.role")}
          value={role ?? data?.role_id ?? ""}
          options={names.map((r): [string, string] => [r.id, r.name])}
          disabled={!data?.can_manage}
          onChange={(v) => {
            last.current = {};
            setRole(v);
          }}
        />
        {data && !data.can_manage && <span className="uk-set-hint">{tr("notify.only_own_role")}</span>}
      </div>
      <AreaTabs label={tr("kit.sections")} value={area} onChange={setArea} />
      {!data ? (
        !error && <Skeleton />
      ) : (
        <SettingsColumns
          left={
            <>
              {LEFT.map(card)}
              {digest}
            </>
          }
          right={
            <>
              {RIGHT.map(card)}
              {channels}
            </>
          }
        />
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
    <SettingLine name="Telegram" summary={mine.telegram !== null ? `${tr("notify.connected_as")} ${mine.telegram}` : tr("notify.not_connected")} error={error}>
      <SettingHint>{hint}</SettingHint>
      {mine.telegram !== null ? (
        <span className="uk-nset-tg">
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
          <Button variant="secondary" disabled={busy || !mine.bot} onClick={() => void run(async () => setCode(await api.telegramCode(session)))}>
            {tr("notify.connect")}
          </Button>
          {note && <span aria-live="polite">{note}</span>}
        </span>
      )}
    </SettingLine>
  );
}
