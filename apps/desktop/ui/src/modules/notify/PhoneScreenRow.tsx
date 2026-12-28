import { useState } from "react";
import { SettingHint, SettingLine, SettingSwitch, usePhone } from "@retail/ui-kit";
import { RequestError, type NotifyMine } from "../../api/client";
import { prefs } from "../../app/prefs";
import { tr } from "../../i18n";
import { disablePush, enablePush, pushAllowed, PushDenied, pushSupport } from "./push";

/** «На заблокированном экране» (ADR-0104) — только на телефоне и только когда у сервера есть ключ. */
export function PhoneScreenRow({ session, mine, onChanged }: { session: string; mine: NotifyMine; onChanged: () => Promise<unknown> }) {
  const phone = usePhone() !== null;
  const [warning, setWarning] = useState<string | null>(null);
  const { push_key: key } = mine;
  if (!phone || !key || "__TAURI_INTERNALS__" in window) return null;
  // Заблокированный экран общего телефона видят все (ADR-0107).
  if (!mine.own_device)
    return (
      <SettingLine name={tr("notify.push")} summary={tr("kit.switched_off")}>
        <SettingHint>{tr("notify.push_shared")}</SettingHint>
      </SettingLine>
    );
  const support = pushSupport();
  if (support !== "yes")
    return (
      <SettingLine name={tr("notify.push")} summary={tr("kit.switched_off")}>
        <SettingHint>{tr(support === "icon" ? "notify.push_from_icon" : "notify.push_old")}</SettingHint>
      </SettingLine>
    );
  const save = async (on: boolean) => {
    setWarning(null);
    try {
      if (on) await enablePush(session, key, prefs.lastUser() ?? "");
      else await disablePush(session);
    } catch (e) {
      if (e instanceof PushDenied) setWarning(tr("notify.push_denied"));
      else return e instanceof RequestError ? e.message : tr("notify.push_failed");
    }
    await onChanged();
    return null;
  };
  // Включено, а телефон потом запретил: уведомлений не будет, пока их не разрешат.
  const blocked = mine.push_here && !pushAllowed() ? tr("notify.push_denied") : null;
  return <SettingSwitch name={tr("notify.push")} hint={tr("notify.push_hint")} on={mine.push_here && !blocked} warning={warning ?? blocked} onSave={save} />;
}
