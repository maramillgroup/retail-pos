import { useState } from "react";
import {
  ConfirmDialog,
  PanelSection,
  FormPanel,
  Button,
  Segmented,
} from "@retail/ui-kit";
import { ChangePinForm } from "./ChangePin";
import { applyLook, prefs, type MenuMode, type Scale, type Theme } from "./prefs";

const THEMES: [Theme, string][] = [
  ["light", "Светлая"],
  ["dark", "Тёмная"],
  ["system", "Как в системе"],
];
const SCALES: [Scale, string][] = [
  [90, "90 %"],
  [100, "100 %"],
  [115, "115 %"],
];

const MODES: [MenuMode, string][] = [
  ["full", "Полное"],
  ["icons", "Значки"],
  ["hidden", "Скрытое"],
];

/**
 * «Мой профиль» из меню магазина — у всех сотрудников, и у продавца без «Настроек» (замечание 139 к b1.6): смена
 * своего PIN-кода и внешний вид (меню, свои настройки таблиц — право `self.look` есть у всех).
 */
export function ProfilePanel({
  session,
  name,
  role,
  menuMode,
  onMenuMode,
  onClose,
}: {
  session: string;
  name: string;
  role: string;
  menuMode: MenuMode;
  onMenuMode: (m: MenuMode) => void;
  onClose: () => void;
}) {
  const [pinKey, setPinKey] = useState(0);
  const [pinDone, setPinDone] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [askReset, setAskReset] = useState(false);
  const [theme, setTheme] = useState<Theme>(prefs.theme());
  const [scale, setScale] = useState<Scale>(prefs.scale());
  const look = (t: Theme, n: Scale) => {
    setTheme(t);
    setScale(n);
    prefs.saveTheme(t);
    prefs.saveScale(n);
    applyLook(t, n);
  };
  const [resetDone, setResetDone] = useState(false);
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
        {/* Тема и масштаб §8.2 — применяются сразу. */}
        <div className="uk-sp__row">
          <span className="uk-sp__label">Тема</span>
          <Segmented label="Тема" value={theme} options={THEMES} onChange={(v) => look(v, scale)} noDirty />
        </div>
        <div className="uk-sp__row">
          <span className="uk-sp__label">Масштаб</span>
          <Segmented label="Масштаб" value={scale} options={SCALES} onChange={(v) => look(theme, v)} noDirty />
        </div>
        <div className="uk-sp__row">
          <span className="uk-sp__label">Меню слева</span>
          {/* Применяется сразу — не «несохранённая правка» панели. */}
          <Segmented label="Меню слева" value={menuMode} options={MODES} onChange={onMenuMode} noDirty />
        </div>
        <div className="uk-sp__row">
          <span className="uk-sp__label">Таблицы</span>
          <Button variant="secondary" data-no-dirty onClick={() => setAskReset(true)}>
            Сбросить мои настройки таблиц
          </Button>
        </div>
        <span className="uk-sp__note">Столбцы, фильтры и сортировка всех списков вернутся к виду по умолчанию — только у вас.</span>
        {resetDone && (
          <span className="uk-sp__note" aria-live="polite">
            Настройки таблиц сброшены
          </span>
        )}
      </PanelSection>
      {askReset && (
        <ConfirmDialog
          title="Сбросить мои настройки таблиц?"
          text="Столбцы, фильтры и сортировка всех списков вернутся к виду по умолчанию. У других сотрудников ничего не изменится."
          okLabel="Сбросить"
          pin={false}
          danger={false}
          onConfirm={async () => {
            prefs.resetMyTables();
            setResetDone(true);
            setAskReset(false);
          }}
          onClose={() => setAskReset(false)}
        />
      )}
    </FormPanel>
  );
}
