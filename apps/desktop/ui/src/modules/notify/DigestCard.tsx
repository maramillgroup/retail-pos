import { ManyList, NotifyField, NOTIFY_TYPES, PickList, SettingField, SettingLine, SETTINGS_AREAS, SettingsGroup, notifyArea, plural } from "@retail/ui-kit";
import type { NotifyDigest, NotifyEventSetting, NotifySettings } from "../../api/client";
import { tr, trForms } from "../../i18n";
import { parseTime, timeText } from "./settings";

const DAYS = ["1", "2", "3", "4", "5", "6", "7"].map((d): [string, string] => [d, tr(`common.weekday_${d}` as "common.weekday_1")]);
const timeError = (v: string) => (parseTime(v) === null ? tr("notify.time_range_error") : null);

/**
 * «Сводки» (ADR-0103): время и что в них входит. Состав — та же периодичность события («Раз в день», «Раз в неделю»),
 * только списком: отметили — событие приходит сводкой, сняли — снова сразу.
 */
export function DigestCard({ data, onTime, onEvent }: { data: NotifySettings; onTime: (d: NotifyDigest) => Promise<string | null>; onEvent: (code: string, freq: string) => void }) {
  const { digest, whole } = data;
  const day = DAYS.find(([d]) => d === String(digest.weekday))?.[1] ?? "";
  const inside = (freq: string) => data.events.filter((e) => e.freq === freq);
  const count = (n: number) => (n === 0 ? tr("notify.digest_empty") : `${n} ${plural(n, trForms("notify.event_forms"))}`);
  const options = (freq: string) => {
    const other = (e: NotifyEventSetting) => (!e.editable ? tr("notify.not_your_role") : e.freq === "off" ? tr("notify.off").toLowerCase() : undefined);
    return SETTINGS_AREAS.flatMap(([area, title]) =>
      NOTIFY_TYPES.flatMap(([level]) => data.events.filter((e) => notifyArea(e.section) === area && e.level === level && e.freqs.includes(freq))).map((e) => ({ key: e.code, label: e.name, group: title, on: e.freq === freq, why: other(e) })),
    );
  };
  const content = (freq: "day" | "week") => (
    <NotifyField label={tr("notify.digest_content")}>
      <ManyList
        label={tr("notify.digest_content")}
        text={count(inside(freq).length)}
        options={options(freq)}
        onPick={(code) => {
          const e = data.events.find((x) => x.code === code);
          if (e) onEvent(code, e.freq === freq ? "now" : freq);
        }}
      />
    </NotifyField>
  );
  const time = (
    <SettingField label={tr("notify.digest_time")} numeric word={tr("notify.at")} value={timeText(digest.minute)} disabled={!whole} check={timeError} onSave={(v) => onTime({ ...digest, minute: parseTime(v) ?? digest.minute })} />
  );
  return (
    <SettingsGroup title={tr("kit.digests")} hint={tr("notify.digest_hint")}>
      <SettingLine name={tr("notify.once_a_day")} summary={`${timeText(digest.minute)} · ${count(inside("day").length)}`}>
        {time}
        {content("day")}
      </SettingLine>
      <SettingLine name={tr("notify.once_a_week")} summary={`${day}, ${timeText(digest.minute)} · ${count(inside("week").length)}`}>
        <NotifyField label={tr("notify.weekday")}>
          <PickList label={tr("notify.weekday")} value={String(digest.weekday)} options={DAYS} disabled={!whole} onChange={(d) => void onTime({ ...digest, weekday: Number(d) })} />
        </NotifyField>
        {content("week")}
      </SettingLine>
    </SettingsGroup>
  );
}
