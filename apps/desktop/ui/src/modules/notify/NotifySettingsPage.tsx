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

const LEVELS: [string, string][] = [
  ["error", "Ошибка"],
  ["warning", "Предупреждение"],
  ["info", "Информация"],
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
        setError(e instanceof Error ? e.message : "Не удалось загрузить настройки уведомлений");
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
    if (from === null || to === null) errs.quiet = "Время — от 00:00 до 23:59";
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
      setError(e instanceof Error ? e.message : "Не удалось сохранить");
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
      lead="Получатели уведомлений по ролям, каналы доставки, пороги срабатывания и уровень событий"
    >
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data ? (
        <SettingsCard>
          <Skeleton />
        </SettingsCard>
      ) : (
        <>
          <SettingsCard>
            <SettingsRow label="Роль" hint="Без права «Настройки уведомлений» доступна только своя роль">
              <PickList
                label="Роль"
                value={data.role_id}
                options={data.roles.map((r): [string, string] => [r.id, r.name])}
                disabled={!data.can_manage}
                onChange={pickRole}
              />
            </SettingsRow>
          </SettingsCard>
          <SettingsCard title="Параметры событий" wide>
            <SettingsNote>Перечень событий задан в программе. Порог и уровень едины для всех ролей; «Получает» и каналы — для выбранной роли</SettingsNote>
            {NOTIFY_SECTIONS.map(([section, title]) => {
              const rows = events.filter((e) => e.section === section);
              if (rows.length === 0) return null;
              return (
                <NotifyEventGroup
                  key={section}
                  title={title}
                  summary={`Получает ${rows.filter((e) => e.receive).length} из ${rows.length}`}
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
                                label={`${e.label}: порог`}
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
                            <PickList label={`${e.label}: уровень`} value={e.level} options={LEVELS} onChange={(v) => edit(e.code, { level: v })} />
                          ),
                          <Checkbox
                            label={`${e.label}: получает роль`}
                            checked={e.receive}
                            disabled={e.receive_locked}
                            onChange={() => edit(e.code, { receive: !e.receive, in_app: !e.receive, telegram: !e.receive && e.telegram })}
                          />,
                          <Checkbox label={`${e.label}: в программе`} checked={e.receive && (locked || e.in_app)} disabled={locked || !e.receive} onChange={() => edit(e.code, { in_app: !e.in_app })} />,
                          <Checkbox label={`${e.label}: на компьютере`} checked={e.receive && e.desktop} disabled={!e.receive} onChange={() => edit(e.code, { desktop: !e.desktop })} />,
                          <Checkbox label={`${e.label}: в Telegram`} checked={e.receive && (locked || e.telegram)} disabled={locked || !e.receive} onChange={() => edit(e.code, { telegram: !e.telegram })} />,
                        ]}
                      />
                    );
                  })}
                </NotifyEventGroup>
              );
            })}
            <SettingsNote>
              Системные ошибки получают все роли. Уведомления уровня «Ошибка» у получающей роли не отключаются: в программе и в Telegram доставляются всегда. У событий «Смена
              закрыта с расхождением» и «Нет связи» уровень закреплён. Без права «Настройки уведомлений» доступна только своя роль
            </SettingsNote>
          </SettingsCard>
          <SettingsCard title="Мои каналы">
            <SettingsNote>Личные для каждого сотрудника, от роли не зависят</SettingsNote>
            <SettingsRow label="Системные уведомления" hint="Windows и macOS; показываются, когда программа свёрнута">
              <Checkbox label="Системные уведомления" checked={mine.desktop} onChange={() => editMine({ desktop: !mine.desktop })} />
            </SettingsRow>
            <TelegramRow session={session} mine={data.mine} onChanged={() =>
                api.notifySettings(session, role).then((x) => {
                  setData((d) => (d ? { ...d, mine: { ...d.mine, telegram: x.mine.telegram } } : x));
                  return x.mine.telegram;
                })
              }
            />
            <SettingsRow
              label="Тихие часы Telegram"
              hint="В этот интервал доставляются только ошибки, остальное — одним сообщением после окончания"
              error={badFrom || badTo ? "Время — от 00:00 до 23:59" : errors.quiet || null}
              reserve
            >
              <span className="uk-nset-time">
                с
                <input className="uk-fp__input" aria-label="Тихие часы: с" aria-invalid={badFrom || undefined} value={mine.from} onChange={(ev) => editMine({ from: ev.target.value })} />
                до
                <input className="uk-fp__input" aria-label="Тихие часы: до" aria-invalid={badTo || undefined} value={mine.to} onChange={(ev) => editMine({ to: ev.target.value })} />
              </span>
            </SettingsRow>
          </SettingsCard>
          {/* «Отменить · Сохранить» — закреплённой полосой внизу экрана, как в «Ролях и правах» (замечание 336). */}
          {(changed || done) && (
            <SettingsDock>
              {done && !changed && <span aria-live="polite">Настройки уведомлений сохранены</span>}
              <Button variant="secondary" disabled={!changed || busy} onClick={() => adopt(data)}>
                Отменить
              </Button>
              <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
                Сохранить
              </Button>
            </SettingsDock>
          )}
          {askRole && (
            <ConfirmDialog
              title="Сохранить изменения?"
              text={`Изменения для роли «${data.roles.find((r) => r.id === data.role_id)?.name ?? ""}» не сохранены.`}
              okLabel="Сохранить"
              danger={false}
              pin={false}
              other={{
                label: "Не сохранять",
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
      setError(e instanceof Error ? e.message : "Не удалось — попробуйте ещё раз");
    } finally {
      setBusy(false);
    }
  };
  const hint = mine.bot ? `Бот ${mine.bot}; привязка по одноразовому коду` : "Telegram на сервере ещё не настроен";
  return (
    <SettingsRow label="Telegram" hint={hint} error={error}>
      {mine.telegram !== null ? (
        <span className="uk-nset-tg">
          <span>Подключён: {mine.telegram}</span>
          {note && <span aria-live="polite">{note}</span>}
          <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
            await api.telegramUnlink(session);
            await onChanged();
          })}>
            Отвязать
          </Button>
        </span>
      ) : code ? (
        <span className="uk-nset-tg">
          <span className="uk-nset-tg__code" aria-label="Код привязки">
            <small>Код привязки</small>
            <b>{`${code.code.slice(0, 3)} ${code.code.slice(3)}`}</b>
            <small>действует {code.minutes} мин</small>
          </span>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if ((await onChanged()) === null) {
                  setError("Бот ещё не получил код — отправьте его боту и нажмите «Готово»");
                  return;
                }
                setCode(null);
                setNote("Telegram подключён");
              })
            }
          >
            Готово
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setCode(null)}>
            Отмена
          </Button>
        </span>
      ) : (
        <span className="uk-nset-tg">
          <span>Не подключён</span>
          <Button variant="secondary" disabled={busy || !mine.bot} onClick={() => void run(async () => setCode(await api.telegramCode(session)))}>
            Подключить
          </Button>
          {note && <span aria-live="polite">{note}</span>}
        </span>
      )}
    </SettingsRow>
  );
}
