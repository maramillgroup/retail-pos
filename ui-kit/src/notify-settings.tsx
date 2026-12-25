import { type ReactNode } from "react";
import { Pill, Segmented } from "./buttons";
import { NOTIFY_SECTIONS, type NotifySection } from "./notify";
import { tr } from "./i18n";

/**
 * «Настройки › Уведомления» (ADR-0084): разделы — вкладками, внутри раздела — карточки типов в две колонки: слева то,
 * что требует внимания, справа — контроль и сведения.
 */
export const NOTIFY_TYPES: [string, string, string][] = [
  ["error", tr("kit.errors"), tr("kit.errors_hint")],
  ["warning", tr("kit.warnings"), tr("kit.warnings_hint")],
  ["confirm", tr("kit.confirmations"), tr("kit.confirmations_hint")],
  ["control", tr("kit.control"), tr("kit.control_hint")],
  ["info", tr("kit.info"), tr("kit.info_hint")],
];

/** Разделы событий вкладками. */
export function NotifySectionTabs({ value, onChange }: { value: NotifySection; onChange: (s: NotifySection) => void }) {
  return (
    <div className="uk-nset-tabs">
      <Segmented label={tr("kit.sections")} value={value} options={NOTIFY_SECTIONS} onChange={onChange} noDirty />
    </div>
  );
}

/** Карточка типа: заголовок с цветной отметкой, пояснение и события. */
export function NotifyTypeCard({ level, children }: { level: string; children: ReactNode }) {
  const [, title, hint] = NOTIFY_TYPES.find(([k]) => k === level) ?? [level, level, ""];
  return (
    <section className="uk-card uk-nset-type" data-level={level} aria-label={title}>
      <h2 className="uk-nset-type__title">{title}</h2>
      <p className="uk-nset-type__hint">{hint}</p>
      {children}
    </section>
  );
}

/** Поле настройки события: подпись над ним. */
export function NotifyField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="uk-nset-field" role="group" aria-label={label}>
      <span className="uk-nset-field__label">{label}</span>
      {children}
    </div>
  );
}

/** Выбор таблетками: одна (`radio`, периодичность) или несколько (места показа). */
export function NotifyChips({ options, selected, radio, onPick }: { options: [string, string][]; selected: string[]; radio?: boolean; onPick: (key: string) => void }) {
  return (
    <span className="uk-nset-chips">
      {options.map(([k, label]) => (
        <Pill key={k} radio={radio} selected={selected.includes(k)} onClick={() => onPick(k)}>
          {label}
        </Pill>
      ))}
    </span>
  );
}
