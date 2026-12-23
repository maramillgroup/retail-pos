import { useState } from "react";
import { Button, ConfirmDialog, Segmented, SettingsCard, SettingsFoot, SettingsNote, SettingsRow, SettingsScreen, ThemePicker } from "@retail/ui-kit";
import { applyLook, prefs, type MenuMode, type Scale, type Theme } from "../../app/prefs";
import { SettingsTabs } from "./tabs";
import { tr } from "../../i18n";

export const LOOK_HASH = "#/settings/look";

const SCALES: [Scale, string][] = [
  [90, "90 %"],
  [100, "100 %"],
  [115, "115 %"],
];

const MODES: [MenuMode, string][] = [
  ["full", tr("settings.menu_full")],
  ["icons", tr("settings.menu_icons")],
  ["hidden", tr("settings.menu_hidden")],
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
    <SettingsScreen tabs={<SettingsTabs current="look" company={company} roles={roles} />} lead={tr("settings.look_lead")}>
      {/* Карточки — на всю ширину (замечание 371). */}
      <SettingsCard title={tr("settings.look")} wide>
        <SettingsNote>{tr("settings.look_hint")}</SettingsNote>
        {/* Плитки — на всю ширину блока, подпись над ними (замечание 414). */}
        <SettingsRow label={tr("kit.theme")} stack>
          <ThemePicker value={theme} onChange={(v) => look(v, scale)} />
        </SettingsRow>
        <SettingsRow label={tr("settings.text_size")}>
          <Segmented label={tr("settings.scale")} value={scale} options={SCALES} onChange={(v) => look(theme, v)} noDirty />
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title={tr("settings.my_tables")} wide>
        <SettingsNote>{tr("settings.my_tables_hint")}</SettingsNote>
        <SettingsFoot>
          {resetDone && <span aria-live="polite">{tr("settings.tables_reset")}</span>}
          <Button variant="secondary" data-no-dirty onClick={() => setAskReset(true)}>
            {tr("settings.reset_tables")}
          </Button>
        </SettingsFoot>
      </SettingsCard>
      <SettingsCard title={tr("settings.menu")} wide>
        <SettingsRow label={tr("settings.menu_left")} hint={tr("settings.menu_hint")}>
          <Segmented label={tr("settings.menu_left")} value={menuMode} options={MODES} onChange={onMenuMode} noDirty />
        </SettingsRow>
      </SettingsCard>
      {askReset && (
        <ConfirmDialog
          title={tr("settings.reset_tables_question")}
          text={tr("settings.reset_tables_text")}
          okLabel={tr("kit.reset")}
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
