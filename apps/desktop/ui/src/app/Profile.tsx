import { useState } from "react";
import { PanelSection, FormPanel, Button } from "@retail/ui-kit";
import { ChangePinForm } from "./ChangePin";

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
  const [pinKey, setPinKey] = useState(0);
  const [pinDone, setPinDone] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  return (
    <FormPanel title="Мой профиль" subtitle={`${name} · ${role}`} onClose={onClose}>
      {/* Тема и масштаб применяются сразу; «Отмена · Сохранить» — только у формы PIN-кода, которая открывается
          кнопкой (замечание 175). */}
      <PanelSection title="Сменить свой PIN-код">
        {pinOpen ? (
          <ChangePinForm
            key={pinKey}
            session={session}
            knownCurrent={null}
            forced={false}
            onDone={() => {
              setPinDone(true);
              setPinOpen(false);
              setPinKey((k) => k + 1);
            }}
            onCancel={() => {
              setPinOpen(false);
              setPinKey((k) => k + 1);
            }}
          />
        ) : (
          <Button
            variant="secondary"
            onClick={() => {
              setPinDone(false);
              setPinOpen(true);
            }}
          >
            Сменить PIN-код
          </Button>
        )}
        {pinDone && (
          <span className="uk-sp__note" aria-live="polite">
            PIN-код изменён
          </span>
        )}
      </PanelSection>
      <PanelSection title="Внешний вид">
        {/* Тема, масштаб, меню и таблицы — одним экраном в «Настройках» (ТЗ 1.11, замечание 349). */}
        <a
          className="uk-sp__link"
          href="#/settings/look"
          onClick={() => {
            onClose();
          }}
        >
          Тема, масштаб и меню — в «Настройки › Внешний вид» ›
        </a>
      </PanelSection>
    </FormPanel>
  );
}
