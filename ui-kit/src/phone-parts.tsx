import type { ReactNode } from "react";
import { tr } from "./i18n";
import { Icon, type IconName } from "./icons";

/** Вкладки документа и длинной формы на телефоне: «Товары 3» и «Данные» (ADR-0149). */
export function FormTabs<T extends string>({ label, value, items, onChange }: { label: string; value: T; items: [T, string, number?][]; onChange: (v: T) => void }) {
  return (
    <nav className="uk-ftabs" aria-label={label}>
      {items.map(([key, name, count]) => (
        <button key={key} type="button" aria-current={key === value ? "step" : undefined} onClick={() => onChange(key)}>
          {name}
          {count ? <span>{count}</span> : null}
        </button>
      ))}
    </nav>
  );
}

/** Действие строкой на телефоне: круглый значок и подпись — «Добавить товар», «Закрыть месяц» (ADR-0149). */
export function ActionRow({ icon, big, disabled, onClick, children }: { icon: IconName; /** Документ пуст: крупно посередине. */ big?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={big ? "uk-addrow uk-addrow--big" : "uk-addrow"} disabled={disabled} onClick={onClick}>
      <i>
        <Icon name={icon} size={big ? 34 : 22} />
      </i>
      {children}
    </button>
  );
}

/** Частые проценты круглыми кнопками под полем. */
export function QuickPercents({ value, items, onPick }: { value: string; items: readonly number[]; onPick: (v: string) => void }) {
  return (
    <div className="uk-gp__quick">
      {items.map((n) => (
        <button key={n} type="button" aria-pressed={value === String(n)} onClick={() => onPick(String(n))}>
          {n} %
        </button>
      ))}
    </div>
  );
}

/** «Выбрать все» над списком товаров. */
export function PickAll({ on, label, count, onClick }: { on: boolean; label: string; count: string; onClick: () => void }) {
  return (
    <button type="button" className="uk-gp__all" aria-pressed={on} onClick={onClick}>
      <span>{label}</span>
      <small>{count}</small>
    </button>
  );
}

export interface StateRow {
  key: string;
  title: string;
  value?: ReactNode;
  sub?: string;
  /** Состояние справа: `StatusPill`. */
  state: ReactNode;
  onClick?: () => void;
}

/** Строки с состоянием: места инвентаризации и расхождения. */
export function StateRows({ label, rows }: { label: string; rows: StateRow[] }) {
  return (
    <ul className="uk-inv-places" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" disabled={!r.onClick} onClick={r.onClick}>
            <b>{r.title}</b>
            <span>{r.value}</span>
            <small>{r.sub}</small>
            <em>{r.state}</em>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Сколько посчитано: «−», число, «+»; у одной единицы вместо «−» — корзина. */
export function CountStepper({ label, qty, removeLabel, onLess, onMore }: { label: string; qty: number; removeLabel: string; onLess: () => void; onMore: () => void }) {
  return (
    <span className="uk-stepper" role="group" aria-label={label}>
      <button type="button" className="uk-stepper__btn" aria-label={qty > 1 ? tr("kit.less") : removeLabel} onClick={onLess}>
        {qty > 1 ? "−" : <Icon name="trash" size={18} />}
      </button>
      <span className="uk-stepper__value">{qty}</span>
      <button type="button" className="uk-stepper__btn" aria-label={tr("kit.more")} onClick={onMore}>
        +
      </button>
    </span>
  );
}
