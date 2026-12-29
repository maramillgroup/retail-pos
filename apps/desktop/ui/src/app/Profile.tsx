import { useState } from "react";
import { PanelSection, FormPanel, Button } from "@retail/ui-kit";
import { ChangePinForm } from "./ChangePin";
import { tr } from "../i18n";

/**
 * «Мой профиль» из меню магазина — у всех сотрудников, и у продавца без «Настроек» (замечание 139 к b1.6): смена
 * своего PIN-кода; внешний вид — ссылкой в «Настройки › Внешний вид» (замечание 349).
 */
export function ProfilePanel({
  session,
  name,
  role,
  onClose,
}: {
  session: string;
  name: string;
  role: string;
  onClose: () => void;
}) {
  const [pinDone, setPinDone] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  if (pinOpen)
    return (
      <FormPanel place="window" title={tr("app.pin_change")} onClose={() => setPinOpen(false)}>
        <ChangePinForm
          session={session}
          knownCurrent={null}
          forced={false}
          onDone={() => {
            setPinDone(true);
            setPinOpen(false);
          }}
          onCancel={() => setPinOpen(false)}
        />
      </FormPanel>
    );
  return (
    <FormPanel place="window" title={tr("app.my_profile")} subtitle={`${name} · ${role}`} onClose={onClose}>
      <PanelSection title={tr("app.change_own_pin")}>
        <Button
          onClick={() => {
            setPinDone(false);
            setPinOpen(true);
          }}
        >
          {tr("app.change_pin")}
        </Button>
        {pinDone && (
          <span className="uk-sp__note" aria-live="polite">
            {tr("app.pin_changed")}
          </span>
        )}
      </PanelSection>
      <PanelSection title={tr("common.appearance")}>
        {/* Тема, масштаб, меню и таблицы — одним экраном в «Настройках» (ТЗ 1.11, замечание 349). */}
        <a
          className="uk-sp__link"
          href="#/settings/look"
          onClick={() => {
            onClose();
          }}
        >
          {tr("app.appearance_link")}
        </a>
      </PanelSection>
    </FormPanel>
  );
}
