import { useState, type ReactNode } from "react";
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

/** Поле поиска: справа штрихкод — камера вместо сканера (ADR-0149). */
export function FindField({ label, value, onChange, onScan }: { label: string; value: string; onChange: (v: string) => void; onScan?: () => void }) {
  return (
    <div className="uk-gp__find">
      <input type="search" className="uk-gp__q" aria-label={label} placeholder={tr("kit.find_hint")} value={value} autoFocus onChange={(e) => onChange(e.target.value)} />
      {onScan && (
        <button type="button" aria-label={tr("kit.scan_barcode")} onClick={onScan}>
          <Icon name="barcode" size={24} />
        </button>
      )}
    </div>
  );
}

/** Часть документа, для которой ещё нет данных: что не сделано, что сделать и кнопка туда (ADR-0149). */
export function EmptyPart({ title, text, icon, action, onClick }: { title: string; text: string; icon: IconName; action: string; onClick?: () => void }) {
  return (
    <div className="uk-empty-part">
      <b>{title}</b>
      <p>{text}</p>
      {onClick && (
        <ActionRow big icon={icon} onClick={onClick}>
          {action}
        </ActionRow>
      )}
    </div>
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

/** Над списком: сколько строк и «Выбрать» — начать выбор нескольких (ADR-0149). */
export function PickHead({ text, onPick }: { text: string; onPick: () => void }) {
  return (
    <p className="uk-pickhead">
      <span>{text}</span>
      <button type="button" onClick={onPick}>
        {tr("kit.choose_rows")}
      </button>
    </p>
  );
}

/** Выбор нескольких строк: `null` — не идёт. Отмеченное, которого больше нет, не считается. */
export function useRowPick(keys: string[]) {
  const [set, setSet] = useState<Set<string> | null>(null);
  const on = set && keys.filter((k) => set.has(k));
  const all = on !== null && keys.length > 0 && on.length === keys.length;
  return {
    /** Отмеченные строки по порядку списка. */
    on,
    all,
    has: (k: string) => on?.includes(k) ?? false,
    start: (k?: string) => setSet(new Set(k === undefined ? [] : [k])),
    toggle: (k: string) =>
      setSet((s) => {
        const next = new Set(s);
        if (!next.delete(k)) next.add(k);
        return next;
      }),
    toggleAll: () => setSet((s) => (all ? new Set([...(s ?? [])].filter((k) => !keys.includes(k))) : new Set([...(s ?? []), ...keys]))),
    stop: () => setSet(null),
  };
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
