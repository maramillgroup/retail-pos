import { useEffect, useId, useRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { Icon } from "./icons";
import { tr } from "./i18n";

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

/** Выбор одного из 2–4 вариантов кнопками вместо выпадающего списка: источник оплаты, доставка. */
export function PillRow({ label, value, options, disabled, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; disabled?: boolean; onChange: (v: string) => void }) {
  return (
    <div className="uk-pillrow" role="radiogroup" aria-label={label}>
      {options.map(([v, t]) => (
        <Pill key={v} radio selected={v === value} disabled={disabled} onClick={() => onChange(v)}>
          {t}
        </Pill>
      ))}
    </div>
  );
}

/** Плитка выбора (ADR-0036 п. 1): «Вид этикетки» — название, размер и описание; вид инвентаризации — без размера. */
export function ChoiceTile({
  title,
  meta,
  desc,
  selected,
  disabled,
  hint,
  onClick,
}: {
  title: string;
  meta?: string;
  desc: string;
  selected: boolean;
  disabled?: boolean;
  /** Почему недоступна — подсказка при наведении. */
  hint?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" role="radio" aria-checked={selected} aria-label={title} className="uk-tile" disabled={disabled} title={hint} onClick={onClick}>
      <span className="uk-tile__title">{title}</span>
      {meta && <span className="uk-tile__meta">{meta}</span>}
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
  [tr("kit.home"), "primary", tr("kit.b_primary_ex")],
  [tr("kit.b_secondary"), "secondary", tr("kit.b_secondary_ex")],
  [tr("kit.b_danger"), "danger", tr("kit.b_danger_ex")],
  [tr("kit.b_text"), "text", tr("kit.b_text_ex")],
  [tr("kit.b_icon"), "icon", tr("kit.b_icon_ex")],
  [tr("kit.b_segments"), "segmented", tr("kit.b_segments_ex")],
  [tr("kit.b_pill"), "pill", tr("kit.b_pill_ex")],
  [tr("kit.b_tile"), "tile", tr("kit.b_tile_ex")],
] as const;

/** Выбор одного из нескольких с пояснением у каждого: «С разрешением — каждый раз». */
export function RadioList<K extends string>({ label, value, options, onChange }: { label: string; value: K; options: readonly { key: K; title: string; text?: string; disabled?: boolean }[]; onChange: (v: K) => void }) {
  const name = useId();
  return (
    <div className="uk-sh__field" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.key} className="uk-sh__check uk-sh__check--two" data-off={o.disabled ? true : undefined}>
          <input type="radio" name={name} aria-label={o.title} checked={o.key === value} disabled={o.disabled} onChange={() => onChange(o.key)} />
          <span>
            <b>{o.title}</b>
            {o.text && <small>{o.text}</small>}
          </span>
        </label>
      ))}
    </div>
  );
}
