import { useEffect, useState } from "react";
import { ConfirmDialog, openSupportChat } from "@retail/ui-kit";
import { api } from "@desktop/api/client";
import { journalText } from "@desktop/app/journal";
import { prefs } from "@desktop/app/prefs";
import { useEnv } from "../app/env";
import { phonePlatform } from "../app/phone";
import { tr } from "../i18n";
import { Line } from "../ui/parts";
import { say } from "../lists/actions";

/** «Отправить журнал» и «Написать в поддержку» — те же, что в «Справке» на компьютере; чат — когда номер задан на сервере. */
export function SupportLines() {
  const env = useEnv();
  const device = prefs.deviceToken();
  const [phone, setPhone] = useState<string | null>(null);
  useEffect(() => {
    if (device) void api.supportInfo(device).then((i) => setPhone(i.whatsapp), () => undefined);
  }, [device]);
  if (!device) return null;
  const send = () =>
    env.show((close) => (
      <ConfirmDialog
        title={tr("app.send_journal_question")}
        text={tr("app.send_journal_note")}
        okLabel={tr("app.send")}
        pin={false}
        danger={false}
        onConfirm={async () => {
          close();
          try {
            await api.sendJournal(device, { app_version: __APP_VERSION__, platform: phonePlatform(navigator.userAgent), body: await journalText() });
            env.toast(tr("app.journal_sent"));
          } catch (e) {
            say(env, e, tr("app.journal_not_sent"));
          }
        }}
        onClose={close}
      />
    ));
  return (
    <>
      <Line title={tr("app.send_journal")} onClick={send} />
      {phone && <Line title={tr("app.write_support")} onClick={() => void openSupportChat(phone).catch(() => env.toast(tr("app.write_whatsapp", { supportPhone: phone })))} />}
    </>
  );
}
