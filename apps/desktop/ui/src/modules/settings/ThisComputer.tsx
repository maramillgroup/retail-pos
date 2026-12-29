import { useState } from "react";
import { Button, ConfirmDialog, SettingHint, SettingLine, SettingsGroup } from "@retail/ui-kit";
import { api } from "../../api/client";
import { tr } from "../../i18n";

/** «Этот компьютер»: «Отвязать» — PIN-кодом владельца (замечание 62 к b1.6). На телефоне это в «Этом телефоне». */
export function ThisComputer({ session, storeName, onUnlink }: { session: string; storeName: string; onUnlink: () => void }) {
  const [ask, setAsk] = useState(false);
  return (
    <SettingsGroup title={tr("settings.this_computer")} hint={tr("settings.computer_linked")}>
      <SettingLine name={tr("settings.store")} summary={storeName} />
      <SettingLine name={tr("settings.unlink_line")} summary={tr("settings.unlink_line_text")}>
        <span className="uk-set-acts">
          <Button variant="danger" onClick={() => setAsk(true)}>
            {tr("settings.unlink_computer")}
          </Button>
        </span>
        <SettingHint>{tr("settings.link_again")}</SettingHint>
      </SettingLine>
      {ask && (
        <ConfirmDialog
          anyone
          right="owner"
          variant="pin"
          title={tr("settings.unlink_computer_question")}
          text={tr("settings.unlink_computer_text", { storeName })}
          okLabel={tr("common.unlink")}
          onConfirm={async (by) => {
            await api.unlinkDeviceByOwner(session, by);
            onUnlink();
          }}
          onClose={() => setAsk(false)}
        />
      )}
    </SettingsGroup>
  );
}
