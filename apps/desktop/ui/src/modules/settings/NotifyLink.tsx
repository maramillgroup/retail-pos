import { SettingLine } from "@retail/ui-kit";
import { notifySettingsHref } from "../notify/notify";
import { tr } from "../../i18n";

/** Кому приходит уведомление, задаётся в «Уведомлениях»: ссылка открывает там это событие (замечание 581). */
export function NotifyLink({ name, event }: { name: string; event: string }) {
  return (
    <SettingLine
      name={name}
      summary={
        <a className="uk-set-link" href={notifySettingsHref(event)}>
          {tr("settings.set_in_notify")}
        </a>
      }
    />
  );
}
