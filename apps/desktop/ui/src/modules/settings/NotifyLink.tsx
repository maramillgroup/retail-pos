import { SettingLine } from "@retail/ui-kit";
import { NOTIFY_SETTINGS_HASH } from "../notify/notify";
import { tr } from "../../i18n";

/** Кому приходит уведомление, задаётся в «Уведомлениях»: строка со ссылкой туда. */
export function NotifyLink({ name }: { name: string }) {
  return (
    <SettingLine
      name={name}
      summary={
        <a className="uk-set-link" href={NOTIFY_SETTINGS_HASH}>
          {tr("settings.set_in_notify")}
        </a>
      }
    />
  );
}
