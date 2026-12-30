import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  currencySign,
  ErrorBanner,
  ManyList,
  NotifyChips,
  NotifyField,
  NotifyTypeCard,
  SectionTabs,
  SettingField,
  SettingHint,
  SettingLine,
  SETTINGS_AREAS,
  SettingsColumns,
  SettingsEntry,
  SettingsName,
  SettingsPages,
  SettingsScreen,
  Skeleton,
  notifyArea,
} from "@retail/ui-kit";
import { api, RequestError, type NotifyEventSetting, type NotifySettings } from "../../api/client";
import { SettingsTabs } from "../settings/tabs";
import { note } from "../settings/saveNote";
import { changed, useSetting } from "../settings/useSetting";
import { DigestCard } from "./DigestCard";
import { MyDevices } from "./MyDevices";
import { pickWho, whoOptions, whoText } from "./recipients";
import { eventSummary, freqLabel, parseThreshold, thresholdInput, thresholdLabel, thresholdText, thresholdUnit, thresholdWord } from "./settings";
import { tr } from "../../i18n";

/** Карточки типов по колонкам: слева то, что требует внимания, справа — операции и сведения. */
const LEFT = ["error", "warning", "confirm"];
const RIGHT = ["control", "info"];
/** Вкладки после разделов: сводки и личное. */
const DIGESTS = "digests";
const MINE = "mine";

/** `#/settings/notify?event=staff.wrong_pin`. */
const eventFromHash = () => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("event");
const inputOf = ({ code, threshold, freq, till, everyone, roles, users }: NotifyEventSetting) => ({ code, threshold, freq, till, everyone, roles, users });

/**
 * «Настройки › Уведомления» (ADR-0103): события магазина — один список по разделам, у каждого переключатель, «Кому»,
 * условие и когда приходит; «Сводки» — время и состав; «Мои уведомления» — личное. Без права «Настройки уведомлений»
 * видны только «Мои уведомления». Всё сохраняется сразу.
 */
export function NotifySettingsPage({ session, company, roles, onLock }: { session: string; company: boolean; roles: boolean; onLock: (reason: string | null) => void }) {
  // Телефон: сначала список разделов, внутри — события одного (ADR-0095).
  const pages = useContext(SettingsPages);
  const [tab, setTab] = useState<string>("sales");
  const [open, setOpen] = useState<string | null>(null);
  /** Периодичность до выключения: включили снова — та же. */
  const last = useRef<Record<string, string>>({});
  const load = useCallback(async () => {
    try {
      return await api.notifySettings(session);
    } catch (e) {
      if (e instanceof RequestError && e.status === 401) onLock(null);
      throw e;
    }
  }, [session, onLock]);
  const save = useCallback(
    (s: NotifySettings, was: NotifySettings) => {
      const old = new Map(was.events.map((e) => [e.code, e]));
      const { digest, mine } = changed({ digest: was.digest, mine: was.mine }, { digest: s.digest, mine: s.mine });
      return api.saveNotifySettings(session, {
        events: s.events
          .filter((e) => JSON.stringify(e) !== JSON.stringify(old.get(e.code)))
          // Порог не меняли — не отправляем, чтобы не вернуть прежний.
          .map((e) => ({ ...inputOf(e), threshold: e.threshold === old.get(e.code)?.threshold ? null : e.threshold })),
        digest: digest ? s.digest : null,
        mine: mine
          ? { differ: mine.differ ?? null, device: mine.device ? s.mine.device : null, telegram_levels: mine.telegram_levels ?? null }
          : null,
      });
    },
    [session],
  );
  const { value: data, error, reload, put } = useSetting(load, save);
  const edit = (code: string, p: Partial<NotifyEventSetting>) => put((cur) => ({ events: cur.events.map((e) => (e.code === code ? { ...e, ...p } : e)) }));
  /** Правка переключателем, списком и таблетками: отказ сервера — у строки события. */
  const [refused, setRefused] = useState<{ code: string; text: string } | null>(null);
  const change = async (code: string, p: Partial<NotifyEventSetting>) => {
    const text = await edit(code, p);
    setRefused(text === null ? null : { code, text });
  };
  // Открыли по ссылке на событие — его раздел и строка раскрыты (замечание 581).
  const [wanted, setWanted] = useState(eventFromHash);
  useEffect(() => {
    const on = () => setWanted(eventFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const target = data?.events.find((e) => e.code === wanted);
  const targetArea = target && notifyArea(target.section);
  useEffect(() => {
    if (!targetArea) return;
    setTab(targetArea);
    setOpen(wanted);
    setWanted(null);
  }, [targetArea, wanted]);
  const area = pages ? (pages.item ?? (eventFromHash() ? tab : null)) : tab;

  const toggle = (e: NotifyEventSetting) => {
    if (e.freq !== "off") {
      last.current[e.code] = e.freq;
      return void change(e.code, { freq: "off" });
    }
    // Включили — настройка открыта, периодичность прежняя; получателей не осталось — первая роль (Владелец).
    setOpen(e.code);
    const nobody = !e.everyone && e.roles.length + e.users.length === 0;
    void change(e.code, { freq: last.current[e.code] ?? e.freqs[0], ...(nobody && !e.personal && { roles: (data?.roles ?? []).slice(0, 1).map((r) => r.id) }) });
  };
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
        disabled={!e.editable}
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
  const row = (e: NotifyEventSetting, all: NotifySettings) => (
    <SettingLine
      key={e.code}
      name={e.name}
      summary={eventSummary({ ...e, text: thresholdText(e.unit, e.threshold) }, whoText(e, all.roles), currency)}
      on={e.freq !== "off"}
      open={open === e.code}
      onToggle={() => setOpen((o) => (o === e.code ? null : e.code))}
      // Об ошибке кто-то узнаёт всегда.
      disabled={!e.editable || e.level === "error"}
      error={refused?.code === e.code ? refused.text : null}
      onSwitch={() => toggle(e)}
    >
      <NotifyField label={tr("notify.to_whom")}>
        {e.personal ? (
          <SettingHint>{whoText(e, all.roles)}</SettingHint>
        ) : (
          <ManyList
            label={tr("notify.to_whom")}
            text={whoText(e, all.roles)}
            options={whoOptions(e, all)}
            onPick={(k) => {
              const to = pickWho(e, all.roles, k);
              if (typeof to === "string") note(to);
              else void change(e.code, to);
            }}
          />
        )}
      </NotifyField>
      {threshold(e)}
      {e.freqs.length > 1 && (
        <NotifyField label={tr("notify.when")}>
          <NotifyChips radio disabled={!e.editable} options={e.freqs.map((f): [string, string] => [f, freqLabel(f, e.freqs)])} selected={[e.freq]} onPick={(f) => void change(e.code, { freq: f })} />
        </NotifyField>
      )}
      {e.till_allowed && (
        <NotifyField label={tr("notify.till_too")}>
          <NotifyChips disabled={!e.editable} options={[["till", tr("notify.show_in_till")]]} selected={e.till ? ["till"] : []} onPick={() => void change(e.code, { till: !e.till })} />
        </NotifyField>
      )}
      {!e.editable && <SettingHint>{tr("notify.others_event")}</SettingHint>}
    </SettingLine>
  );
  const card = (level: string) => {
    const rows = data?.events.filter((e) => notifyArea(e.section) === area && e.level === level) ?? [];
    return data && rows.length > 0 && <NotifyTypeCard key={level} level={level}>{rows.map((e) => row(e, data))}</NotifyTypeCard>;
  };

  const boss = data?.can_manage ?? false;
  const devices = data && (
    <MyDevices session={session} mine={data.mine} flat={!boss} onSave={(p) => put((cur) => ({ mine: { ...cur.mine, ...p } }))} onChanged={async () => (await reload())?.mine.telegram ?? null} />
  );
  const digests = data && boss && <DigestCard data={data} onTime={(digest) => put({ digest })} onEvent={(code, freq) => void edit(code, { freq }).then((text) => text !== null && note(text))} />;
  const body = () => {
    if (!data) return !error && <Skeleton />;
    if (!boss) return pages ? devices : <SettingsColumns left={devices} right={null} />;
    if (pages && area === null) {
      return (
        <>
          {SETTINGS_AREAS.map(([key, title]) => (
            <SettingsEntry key={key} title={title} hint={tr("notify.area_hint")} onClick={() => pages.onItem(key)} />
          ))}
          {digests}
          {devices}
        </>
      );
    }
    if (area === DIGESTS) return <SettingsColumns left={digests} right={null} />;
    if (area === MINE) return <SettingsColumns left={devices} right={null} />;
    return <SettingsColumns left={LEFT.map(card)} right={RIGHT.map(card)} />;
  };
  const tabs = [...SETTINGS_AREAS, [DIGESTS, tr("kit.digests")] as const, [MINE, tr("notify.my_devices")] as const].map(([key, label]) => ({ key, label }));
  return (
    <SettingsScreen tabs={<SettingsTabs current="notify" company={company} roles={roles} />}>
      {error && <ErrorBanner message={error} onRetry={() => void reload()} />}
      {pages && area !== null && <SettingsName name={SETTINGS_AREAS.find(([k]) => k === area)?.[1]} />}
      {!pages && boss && (
        <SectionTabs
          sub
          label={tr("kit.sections")}
          current={tab}
          tabs={tabs}
          onSelect={(k) => {
            setTab(k);
            setOpen(null);
          }}
        />
      )}
      {body()}
    </SettingsScreen>
  );
}
