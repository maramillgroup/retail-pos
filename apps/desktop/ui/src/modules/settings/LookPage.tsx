import { useState } from "react";
import { Button, ConfirmDialog, Segmented, SettingsCard, SettingsFoot, SettingsNote, SettingsRow, SettingsScreen, ThemePicker } from "@retail/ui-kit";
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
 * «Настройки › Внешний вид» (макет SetLook; ТЗ 1.11, §8.2; ADR-0045, замечания 330 / 349) — у каждого сотрудника (право
 * `self.look` есть у всех ролей). По решениям владельца вместо «Светлая / Тёмная» макета — девять тем плитками, вместо
 * «Обычный / Крупный» — 90 / 100 / 115 %; выбор применяется сразу (без «Сохранить») и хранится на сервере за
 * сотрудником — на любом компьютере магазина он тот же.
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
    <SettingsScreen tabs={<SettingsTabs current="look" company={company} roles={roles} />} lead="Личные настройки оформления: тема, размер текста, вид таблиц и меню">
      {/* Карточки — на всю ширину (замечание 371). */}
      <SettingsCard title="Оформление" wide>
        <SettingsNote>Действует только для вас, на любом компьютере. Применяется сразу; печать и PDF — всегда чёрным на белом</SettingsNote>
        <SettingsRow label="Тема">
          <ThemePicker value={theme} onChange={(v) => look(v, scale)} />
        </SettingsRow>
        <SettingsRow label="Размер текста">
          <Segmented label="Масштаб" value={scale} options={SCALES} onChange={(v) => look(theme, v)} noDirty />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title="Мои настройки таблиц" wide>
        <SettingsNote>Столбцы, их порядок, фильтры и сортировка сохраняются у каждого сотрудника отдельно</SettingsNote>
        <SettingsFoot>
          {resetDone && <span aria-live="polite">Настройки таблиц сброшены</span>}
          <Button variant="secondary" data-no-dirty onClick={() => setAskReset(true)}>
            Вернуть все таблицы к виду по умолчанию
          </Button>
        </SettingsFoot>
      </SettingsCard>
      <SettingsCard title="Меню" wide>
        <SettingsRow label="Меню слева" hint="На узком окне меню сворачивается само">
          <Segmented label="Меню слева" value={menuMode} options={MODES} onChange={onMenuMode} noDirty />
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
