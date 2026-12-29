import { useContext, useState } from "react";
import { Button, ConfirmDialog, SettingLine, SettingPick, SettingsColumns, SettingsGroup, SettingsPages, SettingsScreen, ThemePicker, type SettingOption } from "@retail/ui-kit";
import { applyLook, prefs, type MenuMode, type Scale, type Theme } from "../../app/prefs";
import { HomeBlocksCard } from "./HomeBlocks";
import { StartCard, type StoreStart } from "./StartCard";
import { SettingsAccess, SettingsTabs } from "./tabs";
import { tr } from "../../i18n";

export const LOOK_HASH = "#/settings/look";

const SCALES: SettingOption[] = ["90", "100", "115"].map((n): SettingOption => [n, `${n} %`]);

const MODES: SettingOption[] = [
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
  store,
}: {
  company: boolean;
  roles: boolean;
  menuMode: MenuMode;
  onMenuMode: (m: MenuMode) => void;
  /** «Запуск программы» — общий для магазина, меняет только сотрудник с правом «Компания» (ADR-0112). */
  store: StoreStart;
}) {
  // У телефона меню своё, выдвижное.
  const phone = useContext(SettingsPages) !== null;
  const [theme, setTheme] = useState<Theme>(prefs.theme());
  const [scale, setScale] = useState<Scale>(prefs.scale());
  const home = useContext(SettingsAccess).includes("home.view");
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
    <SettingsScreen tabs={<SettingsTabs current="look" company={company} roles={roles} />}>
      <SettingsColumns
        left={<SettingsGroup title={tr("kit.theme")} hint={tr("settings.look_hint")} foot={<ThemePicker value={theme} onChange={(v) => look(v, scale)} />} />}
        right={
          <>
            <SettingsGroup title={tr("settings.text_and_menu")} hint={tr("settings.only_for_you")}>
              <SettingPick
                name={tr("settings.text_size")}
                value={String(scale)}
                options={SCALES}
                onSave={(v) => {
                  look(theme, Number(v) as Scale);
                  return Promise.resolve(null);
                }}
              />
              {!phone && (
                <SettingPick
                  name={tr("settings.menu_left")}
                  value={menuMode}
                  options={MODES}
                  hint={tr("settings.menu_hint")}
                  onSave={(v) => {
                    onMenuMode(v as MenuMode);
                    return Promise.resolve(null);
                  }}
                />
              )}
            </SettingsGroup>
            {home && <HomeBlocksCard session={store.session} />}
            <SettingsGroup title={tr("settings.my_tables")} hint={tr("settings.my_tables_hint")}>
              <SettingLine name={tr("settings.tables_view")} summary={resetDone ? tr("settings.tables_reset") : tr("settings.tables_own")}>
                <span className="uk-set-acts">
                  <Button variant="secondary" data-no-dirty onClick={() => setAskReset(true)}>
                    {tr("settings.reset_tables")}
                  </Button>
                </span>
              </SettingLine>
            </SettingsGroup>
            {company && <StartCard {...store} />}
          </>
        }
      />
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
