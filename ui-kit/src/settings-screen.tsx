import type { ReactNode } from "react";
import { tr } from "./i18n";

/**
 * Шаблон экрана настроек (§8.3; решение заказчика к b1.7): вкладки, описание, карточки с заголовком, строки
 * «подпись — поле — пояснение» и кнопки внизу карточки. На узком окне строка — в столбик. Своего оформления у экрана нет.
 */
export function SettingsScreen({ tabs, lead, label, children, after }: { tabs?: ReactNode; lead?: ReactNode; label?: string; children: ReactNode; after?: ReactNode }) {
  return (
    <section className="uk-scr-page uk-scr-page--set" aria-label={label}>
      {tabs}
      {lead && <p className="uk-scr-page__lead">{lead}</p>}
      {children}
      {after}
    </section>
  );
}

export function SettingsCard({ title, busy, foot, wide, children }: { title?: string; busy?: boolean; foot?: ReactNode; wide?: boolean; children: ReactNode }) {
  // `wide` — карточка с таблицей во всю ширину экрана (замечание 331).
  return (
    <div className={wide ? "uk-card uk-set-card uk-set-card--wide" : "uk-card uk-set-card"} aria-busy={busy || undefined}>
      {title && <h2 className="uk-set-card__title">{title}</h2>}
      {children}
      {foot && <div className="uk-set-card__foot">{foot}</div>}
    </div>
  );
}

/**
 * Строка настройки: подпись слева, поле справа, пояснение или ошибка под полем. `htmlFor` — подпись связана с полем;
 * `reserve` — место под ошибку есть заранее, строка не прыгает; `stack` — поле под подписью, во всю ширину карточки.
 */
export function SettingsRow({
  label,
  htmlFor,
  hint,
  error,
  reserve,
  stack,
  children,
}: {
  label?: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string | null;
  reserve?: boolean;
  stack?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={error ? "uk-set-row uk-field--err" : "uk-set-row"} data-stack={stack || undefined}>
      {label !== undefined &&
        (htmlFor ? (
          <label className="uk-set-row__label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="uk-set-row__label">{label}</span>
        ))}
      {children}
      {error ? (
        <span className="uk-set-row__hint uk-sp__err" role="alert">
          {error}
        </span>
      ) : (
        (hint || reserve) && <span className="uk-set-row__hint">{hint}</span>
      )}
    </div>
  );
}

/** Полоса внизу экрана настроек, закреплённая при прокрутке: «Отменить · Сохранить» — как в «Ролях и правах» (замечание 336). */
export function SettingsDock({ children }: { children: ReactNode }) {
  return <div className="uk-set-dock">{children}</div>;
}

/** Кнопки внизу карточки настроек: «Сохранено», «Сохранить». */
export function SettingsFoot({ children }: { children: ReactNode }) {
  return <div className="uk-set-card__foot">{children}</div>;
}

/** Пояснение в карточке настроек без поля. */
export function SettingsNote({ children }: { children: ReactNode }) {
  return <p className="uk-set-row__hint">{children}</p>;
}

/**
 * Шаблон экрана входа (§8.3): заголовок, строка под ним и карточка — регистрация компьютера, вход по бейджу или
 * PIN-коду, смена временного PIN-кода. Знак — только когда магазин известен (`store`): логотип, а без него первая буква
 * названия (ADR-0089).
 */
export function EntryScreen({ title, lead, store, card, children }: { title: string; lead?: ReactNode; /** Чей знак показать над заголовком. */ store?: { name: string; logo?: string | null }; /** Всё в одной карточке с этим названием области: экран входа (ADR-0118). */ card?: string; children: ReactNode }) {
  const body = (
    <>
      {store && (
        <div className="uk-brand-mark" data-logo={store.logo ? "true" : undefined} aria-hidden="true">
          {store.logo ? <img src={store.logo} alt="" draggable={false} /> : (store.name.trim()[0] ?? tr("kit.app_letter")).toUpperCase()}
        </div>
      )}
      <h1 className="uk-screen-title">{title}</h1>
      {lead && <p className="uk-screen-lead">{lead}</p>}
      {children}
    </>
  );
  return (
    <div className="uk-center-screen">
      <main className="uk-scr-narrow">
        {card ? (
          <section className="uk-card uk-lock-card" aria-label={card}>
            {body}
          </section>
        ) : (
          body
        )}
      </main>
    </div>
  );
}
