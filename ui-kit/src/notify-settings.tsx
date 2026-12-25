import { useId, type ReactNode } from "react";
import { Checkbox, Pill, Segmented } from "./buttons";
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

/** Две колонки карточек; на узком экране — одна. */
export function NotifyColumns({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="uk-nset-cols">
      <div>{left}</div>
      <div>{right}</div>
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

/** Событие: название, строка с итогом настройки и переключатель; нажатие на название раскрывает настройку. */
export function NotifyEventLine({
  name,
  summary,
  on,
  open,
  onToggle,
  onSwitch,
  children,
}: {
  name: string;
  summary: string;
  on: boolean;
  open: boolean;
  onToggle: () => void;
  onSwitch: () => void;
  /** Настройка события: порог, периодичность, места показа. */
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="uk-nset-ev" data-off={on ? undefined : "true"}>
      <div className="uk-nset-ev__line">
        <button type="button" className="uk-nset-ev__name" aria-expanded={on && open} aria-controls={id} disabled={!on} onClick={onToggle}>
          <b>{name}</b>
          <small>{summary}</small>
        </button>
        <Checkbox label={name} checked={on} onChange={onSwitch} />
      </div>
      {on && open && (
        <div className="uk-nset-ev__set" id={id}>
          {children}
        </div>
      )}
    </div>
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

/** Порог события: слово, поле и единица («от 20 000 ₸», «в 21:30», «не больше 2 пар»); ошибка — у поля. */
export function NotifyThreshold({
  label,
  word,
  value,
  unit,
  error,
  onChange,
}: {
  label: string;
  word?: string;
  value: string;
  unit: string;
  error?: string | null;
  onChange: (v: string) => void;
}) {
  return (
    <span className="uk-nset-th">
      {word && <span className="uk-nset-th__word">{word}</span>}
      <input
        type="text"
        inputMode="numeric"
        className="uk-fp__input uk-nset-th__input"
        aria-label={label}
        aria-invalid={error ? true : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {unit && <span className="uk-nset-th__unit">{unit}</span>}
      {error && (
        <span className="uk-nset-th__err" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
