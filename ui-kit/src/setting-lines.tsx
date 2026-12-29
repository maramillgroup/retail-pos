import { Children, createContext, isValidElement, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Checkbox, Pill } from "./buttons";
import { Icon } from "./icons";
import { useLeaveGuard } from "./leave";
import { PickList } from "./picklist";
import { tr } from "./i18n";
import { NoBreak } from "./nobreak";

/**
 * «Настройки» по образцу «Уведомлений» (ADR-0086): вкладка — карточки по смыслу в две колонки, в карточке — строки
 * «название, текущее значение, переключатель», подробности раскрываются нажатием. Правка сохраняется сразу: `onSave`
 * возвращает `null` или текст ошибки, ошибка остаётся у своей строки.
 */
export type SaveSetting<T> = (v: T) => Promise<string | null>;

/** Две колонки карточек; на узком экране — одна. */
export function SettingsColumns({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="uk-nset-cols">
      <div>{left}</div>
      <div>{right}</div>
    </div>
  );
}

/**
 * «Настройки» по страницам — телефон (ADR-0095): карточки вкладки видны списком, внутри — только выбранная. `item` — роль
 * у «Ролей и прав» и «Уведомлений». Без него всё на одном экране, как на компьютере.
 */
export interface SettingsPager {
  item: string | null;
  open: string | null;
  onItem: (id: string | null) => void;
  onOpen: (title: string) => void;
  /** Название выбранной записи («Продавец») — в шапку телефона. */
  onName: (name: string | null) => void;
}
export const SettingsPages = createContext<SettingsPager | null>(null);

/** Название выбранной записи уходит в шапку телефона, на экране его нет. */
export function SettingsName({ name }: { name: string | undefined }) {
  const onName = useContext(SettingsPages)?.onName;
  useEffect(() => {
    onName?.(name ?? null);
    return () => onName?.(null);
  }, [onName, name]);
  return null;
}

/** Строка списка настроек телефона: нажатие открывает страницу. */
export function SettingsEntry({ title, hint, onClick }: { title: string; hint?: ReactNode; onClick: () => void }) {
  // Открыта другая страница — списка на экране нет.
  if (useContext(SettingsPages)?.open) return null;
  return (
    <button type="button" className="uk-set-entry" data-no-dirty onClick={onClick}>
      <b>{title}</b>
      {hint && <small>{hint}</small>}
    </button>
  );
}

/** На странице телефона одна строка — раскрыта сразу, второе нажатие не нужно (замечание 1415). */
const SoleLine = createContext(false);
const isSole = (children: ReactNode): boolean => {
  const [only, ...rest] = Children.toArray(children);
  return rest.length === 0 && isValidElement(only) && [SettingLine, SettingPick, SettingChips, SettingText].some((t) => t === only.type);
};

/** Карточка настроек: заголовок, пояснение, строки; `foot` — образец чека, темы. `flat` — видна и в списке телефона. */
export function SettingsGroup({ title, hint, children, foot, flat }: { title: string; hint?: ReactNode; children?: ReactNode; foot?: ReactNode; flat?: boolean }) {
  const pages = useContext(SettingsPages);
  if (pages && pages.open !== title) {
    if (pages.open !== null) return null;
    if (!flat) return <SettingsEntry title={title} hint={hint} onClick={() => pages.onOpen(title)} />;
  }
  return (
    <section className="uk-card uk-set-card uk-set-group" aria-label={title}>
      {!pages && <h2 className="uk-set-card__title">{title}</h2>}
      {hint && <p className="uk-set-group__hint">{hint}</p>}
      <SoleLine.Provider value={pages !== null && isSole(children)}>{children}</SoleLine.Provider>
      {foot && <div className="uk-set-group__foot">{foot}</div>}
    </section>
  );
}

/** Подписи столбцов над строками с «PIN-кодом». */
export function SettingHead({ first, second }: { first: string; second: string }) {
  return (
    <div className="uk-nset-head" aria-hidden="true">
      <span>{first}</span>
      <span>{second}</span>
    </div>
  );
}

/** Поле, в которое ставится курсор: текст или число; у таблеток, списков и только чтения его нет. */
const FIRST_FIELD = 'input[type="text"]:not(:disabled, [readonly]), input:not([type], :disabled, [readonly]), textarea:not(:disabled, [readonly])';

/**
 * Строка настройки. Без `onSwitch` — без переключателя, без `children` — нечего раскрывать. Выключенную тоже
 * можно раскрыть и посмотреть (замечание 583); включили — подробности открываются сами, выключили — закрываются.
 */
export function SettingLine({
  name,
  summary,
  on,
  onSwitch,
  disabled,
  pin,
  error,
  warning,
  open,
  onToggle,
  children,
}: {
  name: string;
  summary?: ReactNode;
  on?: boolean;
  onSwitch?: () => void;
  /** Переключатель недоступен. */
  disabled?: boolean;
  /** Второй столбец «PIN-код» (ADR-0119): переключатель, а `null` — кода у этой строки нет. */
  pin?: { label: string; on: boolean; onSwitch: () => void } | null;
  error?: string | null;
  warning?: string | null;
  /** Раскрытие снаружи; без него строка помнит его сама. */
  open?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
}) {
  const id = useId();
  const [own, setOwn] = useState(useContext(SoleLine));
  const off = on === false;
  const shown = open ?? own;
  // Строку раскрыли — курсор сразу в её первом поле, в конце набранного (замечание 558).
  const details = useRef<HTMLDivElement>(null);
  const jump = useRef(false);
  const inside = Boolean(children) && shown;
  useEffect(() => {
    if (!inside || !jump.current) return;
    jump.current = false;
    const field = details.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(FIRST_FIELD);
    field?.focus();
    field?.setSelectionRange(field.value.length, field.value.length);
  }, [inside]);
  const toggle = () => {
    jump.current = !shown;
    if (onToggle) onToggle();
    else setOwn(!own);
  };
  const text = (
    <>
      <b>
        <NoBreak text={name} />
      </b>
      {summary !== undefined && summary !== "" && <small>{summary}</small>}
    </>
  );
  return (
    <div className="uk-nset-ev" data-off={off ? "true" : undefined}>
      <div className="uk-nset-ev__line">
        {children ? (
          <button type="button" className="uk-nset-ev__name" data-no-dirty aria-expanded={shown} aria-controls={id} onClick={toggle}>
            {text}
          </button>
        ) : (
          <div className="uk-nset-ev__name">{text}</div>
        )}
        {onSwitch && (
          <Checkbox
            label={name}
            checked={on ?? false}
            disabled={disabled}
            onChange={() => {
              jump.current = off;
              setOwn(off);
              onSwitch();
            }}
          />
        )}
        {pin !== undefined && <span className="uk-nset-pin">{pin ? <Checkbox label={pin.label} checked={pin.on} onChange={pin.onSwitch} /> : <span aria-hidden="true">—</span>}</span>}
      </div>
      {error && (
        <p className="uk-set-err" role="alert">
          {error}
        </p>
      )}
      {warning && (
        <p className="uk-set-warn" role="status">
          {warning}
        </p>
      )}
      {children && shown && (
        <div className="uk-nset-ev__set" id={id} ref={details}>
          {children}
        </div>
      )}
    </div>
  );
}

/** Сохранение строки: ошибка сервера остаётся у неё до следующей правки. */
function useSaving<T>(onSave: SaveSetting<T>) {
  const [error, setError] = useState<string | null>(null);
  return {
    error,
    setError,
    run: async (v: T) => {
      setError(null);
      const e = await onSave(v);
      setError(e);
      return e === null;
    },
  };
}

/**
 * Набранное в поле: пока его правят или сервер отказал — остаётся как набрано; сохранилось — берётся то, что вернул
 * сервер (телефон с разрядами, IBAN без пробелов).
 */
function useDraft<T>(value: T, onSave: SaveSetting<T>, check?: (v: T) => string | null) {
  const [draft, setDraft] = useState(value);
  const [phase, setPhase] = useState<"synced" | "typing" | "saving">("synced");
  const { error, setError, run } = useSaving(onSave);
  const key = JSON.stringify(value);
  useEffect(() => {
    if (phase === "synced") setDraft(JSON.parse(key) as T);
  }, [key, phase]);
  const dirty = phase !== "synced" && JSON.stringify(draft) !== key;
  useLeaveGuard(dirty);
  const wrong = dirty ? (check?.(draft) ?? null) : null;
  return {
    draft,
    error: wrong ?? error,
    type: (v: T) => {
      setPhase("typing");
      setDraft(v);
      setError(null);
    },
    revert: () => {
      setPhase("synced");
      setError(null);
    },
    commit: async () => {
      if (!dirty || wrong) return;
      setPhase("saving");
      const ok = await run(draft);
      setPhase((p) => (p === "saving" ? (ok ? "synced" : "typing") : p));
    },
  };
}

/** Переключатель; `children` — подробности включённой настройки. */
export function SettingSwitch({
  name,
  hint,
  on,
  disabled,
  warning,
  onSave,
  children,
}: {
  name: string;
  hint?: ReactNode;
  on: boolean;
  disabled?: boolean;
  warning?: string | null;
  onSave: SaveSetting<boolean>;
  children?: ReactNode;
}) {
  const { error, run } = useSaving(onSave);
  return (
    <SettingLine name={name} summary={hint ?? (on ? tr("kit.switched_on") : tr("kit.switched_off"))} on={on} disabled={disabled} error={error} warning={warning} onSwitch={() => void run(!on)}>
      {children}
    </SettingLine>
  );
}

/** Вариант: значение, название и, если выбрать нельзя, — почему («скоро»). */
export type SettingOption = readonly [string, string, string?];

/** Выбор одного: до восьми вариантов — таблетками, больше — списком с поиском. */
export function SettingPick({
  name,
  value,
  options,
  summary,
  hint,
  warning,
  disabled,
  onSave,
  children,
}: {
  name: string;
  value: string;
  options: readonly SettingOption[];
  /** Итог в строке; без него — название выбранного. */
  summary?: ReactNode;
  hint?: ReactNode;
  /** Выбранное сработает не так, как ждут: видно и в закрытой строке. */
  warning?: string | null;
  disabled?: boolean;
  onSave: SaveSetting<string>;
  children?: ReactNode;
}) {
  const { error, run } = useSaving(onSave);
  return (
    <SettingLine name={name} summary={summary ?? options.find(([v]) => v === value)?.[1] ?? value} error={error} warning={warning}>
      {options.length > 8 ? (
        <PickList
          label={name}
          value={value}
          disabled={disabled}
          options={options.map(([v, t]): [string, string] => [v, t])}
          off={Object.fromEntries(options.flatMap(([v, , why]) => (why ? [[v, why]] : [])))}
          onChange={(v) => void run(v)}
        />
      ) : (
        <div className="uk-nset-chips" role="radiogroup" aria-label={name}>
          {options.map(([v, t, why]) => (
            <Pill key={v} radio selected={v === value} disabled={disabled || Boolean(why)} onClick={() => v !== value && void run(v)}>
              {why ? `${t} · ${why}` : t}
            </Pill>
          ))}
        </div>
      )}
      {hint && <p className="uk-set-hint">{hint}</p>}
      {children}
    </SettingLine>
  );
}

/** Выбор нескольких таблетками: поля этикетки, выходные. Третьим — «изменить нельзя». */
export function SettingChips({ label, options, selected, onSave }: { label: string; options: readonly (readonly [string, string, boolean?])[]; selected: string[]; onSave: SaveSetting<string[]> }) {
  const { error, run } = useSaving(onSave);
  return (
    <div className="uk-nset-field" role="group" aria-label={label}>
      <span className="uk-nset-field__label">{label}</span>
      <span className="uk-nset-chips">
        {options.map(([v, t, fixed]) => (
          <Pill key={v} selected={selected.includes(v)} disabled={fixed} onClick={() => void run(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])}>
            {t}
          </Pill>
        ))}
      </span>
      {error && (
        <p className="uk-set-err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Поле с сохранением при выходе из него или по Enter; Esc возвращает прежнее. Неверное значение не сохраняется: ошибка
 * у поля, уход с экрана спрашивает.
 */
export function SettingField({
  label,
  value,
  check,
  clean = (v) => v,
  hint,
  rows,
  word,
  unit,
  spoken,
  numeric,
  maxLength,
  placeholder,
  disabled,
  onDraft,
  onSave,
}: {
  label: string;
  value: string;
  /** Ошибка значения, видна при наборе. */
  check?: (v: string) => string | null;
  /** Правка набранного: разряды числа. */
  clean?: (v: string) => string;
  hint?: ReactNode;
  /** Несколько строк — многострочное поле, Enter в нём переносит строку. */
  rows?: number;
  /** Слово перед полем и единица после: «от 20 000 ₸». */
  word?: string;
  unit?: string;
  /** Имя поля для чтения с экрана, если подписи мало. */
  spoken?: string;
  numeric?: boolean;
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
  /** Набранное, до сохранения: образец чека. */
  onDraft?: (v: string) => void;
  onSave: SaveSetting<string>;
}) {
  const id = useId();
  const { draft, error, type, revert, commit } = useDraft(value, onSave, check);
  const put = (v: string) => {
    type(clean(v));
    onDraft?.(clean(v));
  };
  const common = {
    id,
    value: draft,
    maxLength,
    placeholder,
    disabled,
    "aria-label": spoken,
    "aria-invalid": error ? true : undefined,
    onBlur: () => void commit(),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === "Enter" && !rows) void commit();
      if (e.key === "Escape" && draft !== value) {
        e.stopPropagation();
        revert();
        onDraft?.(value);
      }
    },
  };
  return (
    <div className="uk-nset-field uk-set-field">
      <label className="uk-nset-field__label" htmlFor={id}>
        {label}
      </label>
      {rows ? (
        <textarea {...common} className="uk-sp__textarea" rows={rows} onChange={(e) => put(e.target.value)} />
      ) : (
        <span className={unit || numeric ? "uk-nset-th" : "uk-set-field__row"}>
          {word && <span className="uk-nset-th__word">{word}</span>}
          <input
            {...common}
            type="text"
            inputMode={numeric ? "decimal" : undefined}
            className={numeric ? "uk-fp__input uk-nset-th__input" : "uk-fp__input"}
            onChange={(e) => put(e.target.value)}
          />
          {unit && <span className="uk-nset-th__unit">{unit}</span>}
        </span>
      )}
      {error && (
        <p className="uk-set-err" role="alert">
          {error}
        </p>
      )}
      {hint && <p className="uk-set-hint">{hint}</p>}
    </div>
  );
}

/** Строка с одним полем: значение видно в строке, поле — по нажатию. */
export function SettingText({ name, summary, empty, ...field }: { name: string; summary?: ReactNode; empty?: string } & Omit<Parameters<typeof SettingField>[0], "label">) {
  return (
    <SettingLine name={name} summary={summary ?? (field.value.trim() ? field.value : (empty ?? tr("kit.not_filled")))}>
      <SettingField label={name} {...field} />
    </SettingLine>
  );
}

/** Время «с … до …»: сохраняется, когда оба времени верны. */
export function SettingRange({
  label,
  from,
  to,
  labels,
  check,
  hint,
  onSave,
}: {
  label: string;
  from: string;
  to: string;
  /** Имена полей для чтения с экрана: «Открывается в», «Закрывается в». */
  labels: [string, string];
  check: (from: string, to: string) => string | null;
  hint?: ReactNode;
  onSave: SaveSetting<[string, string]>;
}) {
  const { draft, error, type, revert, commit } = useDraft<[string, string]>([from, to], onSave, ([a, b]) => check(a, b));
  const input = (name: string, value: string, set: (v: string) => void) => (
    <input
      className="uk-fp__input"
      aria-label={name}
      aria-invalid={error ? true : undefined}
      value={value}
      maxLength={5}
      onChange={(e) => set(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === "Enter") void commit();
        if (e.key === "Escape" && (draft[0] !== from || draft[1] !== to)) {
          e.stopPropagation();
          revert();
        }
      }}
    />
  );
  return (
    <div className="uk-nset-field" role="group" aria-label={label}>
      <span className="uk-nset-field__label">{label}</span>
      <span className="uk-nset-time">
        {tr("kit.from_time")}
        {input(labels[0], draft[0], (v) => type([v, draft[1]]))}
        {tr("kit.to_time")}
        {input(labels[1], draft[1], (v) => type([draft[0], v]))}
      </span>
      {error && (
        <p className="uk-set-err" role="alert">
          {error}
        </p>
      )}
      {hint && <p className="uk-set-hint">{hint}</p>}
    </div>
  );
}

/** Пояснение в раскрытой строке. */
export function SettingHint({ children }: { children: ReactNode }) {
  return <p className="uk-set-hint">{children}</p>;
}

/** Список, который собирают сами: переключатель показывает строку, стрелки меняют её место — мышью, пальцем и с клавиатуры. */
export function SettingOrder({ items, onSwitch, onMove }: { items: readonly { key: string; title: string; on: boolean }[]; onSwitch: (key: string) => void; onMove: (key: string, by: -1 | 1) => void }) {
  return (
    <ul className="uk-set-order">
      {items.map((x, i) => (
        <li key={x.key} className="uk-nset-ev" data-off={x.on ? undefined : "true"}>
          <div className="uk-nset-ev__line">
            <div className="uk-nset-ev__name">
              <b>
                <NoBreak text={x.title} />
              </b>
            </div>
            <span className="uk-set-order__move">
              <button type="button" className="uk-icon-btn" data-no-dirty aria-label={tr("kit.move_up", { name: x.title })} disabled={i === 0} onClick={() => onMove(x.key, -1)}>
                <Icon name="chevronUp" />
              </button>
              <button type="button" className="uk-icon-btn" data-no-dirty aria-label={tr("kit.move_down", { name: x.title })} disabled={i === items.length - 1} onClick={() => onMove(x.key, 1)}>
                <Icon name="chevronDown" />
              </button>
            </span>
            <Checkbox label={x.title} checked={x.on} onChange={() => onSwitch(x.key)} />
          </div>
        </li>
      ))}
    </ul>
  );
}
