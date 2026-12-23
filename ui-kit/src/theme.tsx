import { tr } from "./i18n";

/** Девять цветовых тем (ТЗ §8.2, ревизия 247; ADR-0045; «Роза» и «Полночь» — решение владельца 23.12.2026): значения — в themes.css, выбор — атрибут `data-theme` корня. */
// Сначала светлые, потом тёмные (замечание 371).
export const THEMES = [
  ["classic", tr("kit.kind_classic")],
  ["sea", tr("kit.theme_marine")],
  ["caramel", tr("kit.theme_caramel")],
  ["lilac", tr("kit.theme_lilac")],
  ["forest", tr("kit.theme_forest")],
  ["rose", tr("kit.theme_rose")],
  ["graphite", tr("kit.theme_graphite")],
  ["dusk", tr("kit.theme_dusk")],
  ["midnight", tr("kit.theme_midnight")],
] as const;

export type ThemeId = (typeof THEMES)[number][0];

export const DEFAULT_THEME: ThemeId = "classic";

/** Сохранённое значение → тема; прежние «светлая / как в системе» — «Классика», «тёмная» — «Графит». */
export function themeOf(v: unknown): ThemeId {
  if (v === "dark") return "graphite";
  return THEMES.some(([id]) => id === v) ? (v as ThemeId) : DEFAULT_THEME;
}

/**
 * Выбор темы плитками (ADR-0045): на каждой — маленький образец в цветах своей темы (меню, строка, кнопка); выбор
 * применяется сразу — это не «несохранённая правка» панели (`data-no-dirty`).
 */
export function ThemePicker({ value, onChange }: { value: ThemeId; onChange: (t: ThemeId) => void }) {
  return (
    <div className="uk-themes" role="radiogroup" aria-label={tr("kit.theme")} data-no-dirty>
      {THEMES.map(([id, name]) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} className="uk-themes__tile" onClick={() => onChange(id)}>
          <span className="uk-theme-sample" data-theme={id} aria-hidden="true">
            <span className="uk-theme-sample__menu">
              <span className="uk-theme-sample__pos" />
              <span className="uk-theme-sample__item" />
              <span className="uk-theme-sample__item" />
            </span>
            <span className="uk-theme-sample__body">
              <span className="uk-theme-sample__row" />
              <span className="uk-theme-sample__row" data-selected="true" />
              <span className="uk-theme-sample__btn" />
            </span>
          </span>
          <span className="uk-themes__name">{name}</span>
        </button>
      ))}
    </div>
  );
}
