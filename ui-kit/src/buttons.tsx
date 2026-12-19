import { useEffect, useRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { Icon } from "./icons";

/**
 * Сегменты (§8.3, ADR-0036 п. 1): выбор одного из 2–4 вариантов — тема, масштаб, меню, «С ошибками / Все»,
 * цена на этикетке, «свои / все» в ролях.
 */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  noDirty,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, ReactNode])[];
  onChange: (v: T) => void;
  disabled?: boolean;
  /** Применяется сразу — не «несохранённое изменение» панели. */
  noDirty?: boolean;
}) {
  return (
    <div className="uk-seg2" role="radiogroup" aria-label={label} data-no-dirty={noDirty || undefined}>
      {options.map(([v, t]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={value === v} className="uk-seg2__opt" disabled={disabled} onClick={() => onChange(v)}>
          {t}
        </button>
      ))}
    </div>
  );
}

/**
 * Таблетка (§8.3, ADR-0036 п. 1): размер, причина списания или переоценки. `selected` — выбрана (для выбора одного —
 * `role="radio"`, иначе — нажатая кнопка).
 */
export function Pill({
  selected,
  radio,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "style" | "role" | "aria-checked" | "aria-pressed"> & {
  selected?: boolean;
  /** Выбор одного из ряда (причина): `role="radio"`. */
  radio?: boolean;
}) {
  return (
    <button
      type="button"
      className="uk-pillbtn"
      role={radio ? "radio" : undefined}
      aria-checked={radio ? Boolean(selected) : undefined}
      aria-pressed={!radio && selected !== undefined ? selected : undefined}
      {...rest}
    />
  );
}

/** Плитка выбора (ADR-0036 п. 1) — только «Вид этикетки»: название, размер и описание. */
export function ChoiceTile({ title, meta, desc, selected, onClick }: { title: string; meta: string; desc: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" role="radio" aria-checked={selected} className="uk-tile" onClick={onClick}>
      <span className="uk-tile__title">{title}</span>
      <span className="uk-tile__meta">{meta}</span>
      <span className="uk-tile__desc">{desc}</span>
    </button>
  );
}

/** Флажок с третьим состоянием «частично» (весь раздел прав). */
export function Checkbox({
  checked,
  mixed,
  onChange,
  label,
  disabled,
  id,
}: {
  id?: string;
  checked: boolean;
  mixed?: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(mixed);
  }, [mixed]);
  return <input ref={ref} id={id} type="checkbox" className="uk-check" aria-label={label} checked={checked && !mixed} disabled={disabled} onChange={onChange} />;
}

/** Раскрывающийся раздел: заголовок-кнопка со стрелкой; `aside` — справа (счётчик). */
export function DisclosureHead({
  open,
  onToggle,
  children,
  aside,
}: {
  open: boolean;
  onToggle: (e: MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <button type="button" className="uk-disc-head" aria-expanded={open} onClick={onToggle}>
      <span className="uk-disc-head__main">{children}</span>
      {aside}
      <Icon name="chevronDown" size={18} strokeWidth={2} className="uk-disc-head__chev" data-open={open ? "true" : undefined} />
    </button>
  );
}

/** Все виды кнопок — для витрины и проверки стилей (ADR-0036 п. 1). */
export const BUTTON_KINDS = [
  ["Главная", "primary", "«Провести», «Сохранить», «Добавить в приход», «+»"],
  ["Вторичная", "secondary", "«Отмена», «Закрыть», «Изменить», «Этикетки»"],
  ["Опасная", "danger", "«Удалить», «Отменить проведение», «Убрать из документа», «Отвязать»"],
  ["Текстовая", "text", "«Сбросить фильтры», «Снять выбор», «+ Добавить характеристику», «Отменить» в полосе «Удалено»"],
  ["Значок", "icon", "⚙, «Поделиться», «⋯», «×» у строки, «Назад / Вперёд»"],
  ["Сегменты", "segmented", "тема, масштаб, меню, «С ошибками / Все», цена на этикетке, «свои / все»"],
  ["Таблетка", "pill", "размеры, причины списания и переоценки"],
  ["Плитка выбора", "tile", "только «Вид этикетки»"],
] as const;
