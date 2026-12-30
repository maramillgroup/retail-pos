import { useEffect, useState } from "react";
import { Button, NOTIFY_CATEGORIES, NotifyChips, NotifyField, osNotifyAllowed, SettingHint, SettingLine, SettingRange, SettingsGroup, SettingSwitch } from "@retail/ui-kit";
import { api, type NotifyDevice, type NotifyMine, type TelegramCode } from "../../api/client";
import { tr } from "../../i18n";
import { PhoneScreenRow } from "./PhoneScreenRow";
import { parseTime, timeText } from "./settings";

const rangeError = (from: string, to: string) => (parseTime(from) === null || parseTime(to) === null ? tr("notify.time_range_error") : null);

/** Выбранные категории словами: «Всё» или «Ошибки, Сводки». */
export function levelsText(levels: string[]): string {
  const on = NOTIFY_CATEGORIES.filter(([k]) => k === "error" || levels.includes(k));
  return on.length === NOTIFY_CATEGORIES.length ? tr("notify.all_categories") : on.map(([, t]) => t).join(", ");
}

/** Категории таблетками; «Ошибки» приходят всегда. */
function Categories({ label, hint, levels, onSave }: { label: string; hint: string; levels: string[]; onSave: (levels: string[]) => Promise<string | null> }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <NotifyField label={label}>
      <NotifyChips
        options={NOTIFY_CATEGORIES}
        selected={levels}
        fixed={["error"]}
        onPick={(k) => void onSave(NOTIFY_CATEGORIES.map(([c]) => c).filter((c) => c === "error" || (c === k) !== levels.includes(c))).then(setError)}
      />
      <SettingHint>{error ?? hint}</SettingHint>
    </NotifyField>
  );
}

/**
 * «Мои уведомления» (ADR-0103) — личное, от роли не зависит: что приходит, звук, тихие часы и Telegram. «Различные для
 * моих устройств» выключен — одинаково везде; включён — у каждого свои, и меняются они только на самом устройстве.
 */
export function MyDevices({ session, mine, flat, onSave, onChanged }: { session: string; mine: NotifyMine; flat?: boolean; onSave: (p: Partial<NotifyMine>) => Promise<string | null>; onChanged: () => Promise<string | null> }) {
  // Система запретила уведомления — на экране их не будет (замечание 640). Разрешили и вернулись — предупреждение ушло.
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const check = () => void osNotifyAllowed().then((ok) => setBlocked(ok === false), () => undefined);
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
  const { device } = mine;
  const put = (p: Partial<NotifyDevice>) => onSave({ device: { ...device, ...p } });
  return (
    <SettingsGroup title={tr("notify.my_devices")} hint={tr("notify.my_devices_hint")} flat={flat}>
      <SettingSwitch name={tr("notify.differ")} hint={mine.differ ? tr("notify.differ_on") : tr("notify.differ_off")} on={mine.differ} onSave={(differ) => onSave({ differ })} />
      <PhoneScreenRow session={session} mine={mine} onChanged={onChanged} />
      <SettingLine name={tr("notify.what_comes")} summary={levelsText(device.levels)} warning={blocked ? tr("notify.os_blocked") : null}>
        <Categories label={tr("notify.categories")} hint={tr("notify.rest_in_bell")} levels={device.levels} onSave={(levels) => put({ levels })} />
      </SettingLine>
      <SettingSwitch name={tr("notify.sound")} on={device.sound} onSave={(sound) => put({ sound })} />
      <SettingLine name={tr("notify.quiet_hours")} summary={`${timeText(device.quiet_from)}–${timeText(device.quiet_to)}`}>
        <SettingRange
          label={tr("notify.quiet_hours")}
          labels={[tr("notify.quiet_from"), tr("notify.quiet_to")]}
          from={timeText(device.quiet_from)}
          to={timeText(device.quiet_to)}
          check={rangeError}
          hint={tr("notify.quiet_hours_hint")}
          onSave={([from, to]) => put({ quiet_from: parseTime(from) ?? device.quiet_from, quiet_to: parseTime(to) ?? device.quiet_to })}
        />
      </SettingLine>
      <TelegramRow session={session} mine={mine} onLevels={(telegram_levels) => onSave({ telegram_levels })} onChanged={onChanged} />
    </SettingsGroup>
  );
}

/**
 * Telegram (макет SetNotify): «Не подключён» → «Подключить» → код привязки на 10 минут (отправить боту)
 * → «Готово» → «Подключён: имя» и «Отвязать». Токена бота в программе нет — код выдаёт сервер (ADR-0046 п. 10).
 */
function TelegramRow({ session, mine, onLevels, onChanged }: { session: string; mine: NotifyMine; onLevels: (levels: string[]) => Promise<string | null>; onChanged: () => Promise<string | null> }) {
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
      {mine.telegram !== null && <Categories label={tr("notify.what_to_telegram")} hint={tr("notify.errors_always")} levels={mine.telegram_levels} onSave={onLevels} />}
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
