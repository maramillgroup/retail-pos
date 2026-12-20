import { useState } from "react";
import { Button, ConfirmDialog, Segmented, SettingsCard, SettingsNote, SettingsRow, SettingsScreen, ThemePicker } from "@retail/ui-kit";
import { applyLook, prefs, type MenuMode, type Scale, type Theme } from "../../app/prefs";
import { SettingsTabs } from "./tabs";

export const LOOK_HASH = "#/settings/look";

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
 * «Настройки › Внешний вид» (ТЗ 1.11, §8.2; ADR-0045, замечания 330 / 349) — у каждого сотрудника (право `self.look`
 * есть у всех ролей): 7 тем плитками, масштаб 90 / 100 / 115 %, меню слева, сброс своих настроек таблиц. Выбор
 * применяется сразу и хранится на сервере за сотрудником — на любом компьютере магазина он тот же.
 */
export function LookPage({
  company,
  roles,
  menuMode,
  onMenuMode,
}: {
  company: boolean;
  roles: boolean;
  menuMode: MenuMode;
  onMenuMode: (m: MenuMode) => void;
}) {
  const [theme, setTheme] = useState<Theme>(prefs.theme());
  const [scale, setScale] = useState<Scale>(prefs.scale());
  const [askReset, setAskReset] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const look = (t: Theme, n: Scale) => {
    // Сохраняется только то, что поменяли.
    if (t !== theme) prefs.saveTheme(t);
    if (n !== scale) prefs.saveScale(n);
    setTheme(t);
    setScale(n);
    applyLook(t, n);
  };
  return (
    <SettingsScreen tabs={<SettingsTabs current="look" company={company} roles={roles} />} lead="Ваши личные настройки: на любом компьютере магазина — те же">
      <SettingsCard title="Тема">
        <SettingsNote>Применяется сразу. Печать и PDF — всегда чёрным на белом</SettingsNote>
        <ThemePicker value={theme} onChange={(v) => look(v, scale)} />
      </SettingsCard>
      <SettingsCard title="Размер и меню">
        <SettingsRow label="Масштаб" hint="Размер текста и элементов во всей программе">
          <Segmented label="Масштаб" value={scale} options={SCALES} onChange={(v) => look(theme, v)} noDirty />
        </SettingsRow>
        <SettingsRow label="Меню слева" hint="На узком окне меню сворачивается само">
          <Segmented label="Меню слева" value={menuMode} options={MODES} onChange={onMenuMode} noDirty />
        </SettingsRow>
        <SettingsRow label="Таблицы" hint="Столбцы, фильтры и сортировка всех списков вернутся к виду по умолчанию — только у вас">
          <Button variant="secondary" data-no-dirty onClick={() => setAskReset(true)}>
            Сбросить мои настройки таблиц
          </Button>
          {resetDone && <span aria-live="polite">Настройки таблиц сброшены</span>}
        </SettingsRow>
      </SettingsCard>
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
    </SettingsScreen>
  );
}
