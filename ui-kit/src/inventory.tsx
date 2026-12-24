import type { ReactNode } from "react";
import { tr } from "./i18n";

/**
 * Части экрана «Инвентаризация № 8» (макет InventoryDoc, ADR-0052): шаги документа, порядок счёта, плитки мест и
 * шапка текущего места. Данных здесь нет — только вид и нажатия.
 */

export interface StepItem {
  key: string;
  label: string;
  /** Шаг ещё недоступен; `hint` — почему. */
  disabled?: boolean;
  hint?: string;
}

/** Шаги документа — нумерованные таблетки. */
export function StepNav({ items, current, onStep }: { items: StepItem[]; current: string; onStep: (key: string) => void }) {
  return (
    <nav className="uk-steps" aria-label={tr("kit.steps")}>
      {items.map((s, i) => (
        <button key={s.key} type="button" className="uk-steps__item" aria-current={s.key === current ? "step" : undefined} disabled={s.disabled} title={s.hint} onClick={() => onStep(s.key)}>
          <span className="uk-steps__num" aria-hidden="true">
            {i + 1}
          </span>
          {s.label}
        </button>
      ))}
    </nav>
  );
}

export interface GuideStep {
  key: string;
  title: string;
  /** Что сделать или что уже сделано: «Ответственный: Айгерим». */
  note: string;
  state: "done" | "active" | "later";
  onClick?: () => void;
}

/** Порядок счёта: «бейдж → метка места → товары»; текущее действие выделено. */
export function GuideCards({ label, items }: { label: string; items: GuideStep[] }) {
  return (
    <section className={items.length === 4 ? "uk-guide uk-guide--four" : "uk-guide"} aria-label={label}>
      {items.map((g, i) => (
        <button
          key={g.key}
          type="button"
          className={`uk-guide__card uk-guide__card--${g.state}`}
          aria-current={g.state === "active" ? "step" : undefined}
          disabled={!g.onClick}
          onClick={g.onClick}
        >
          <span className="uk-guide__num" aria-hidden="true">
            {g.state === "done" ? "✓" : i + 1}
          </span>
          <span className="uk-guide__text">
            <b>{g.title}</b>
            <small>{g.note}</small>
          </span>
        </button>
      ))}
    </section>
  );
}

export interface PlaceTile {
  key: string;
  code: string;
  note: string;
  state: "todo" | "done" | "current" | "busy";
  onClick?: () => void;
}

/** Плитки мест: готово, считаете сейчас, считает другой сотрудник, не начато. */
export function PlaceTiles({ items }: { items: PlaceTile[] }) {
  return (
    <div className="uk-ptiles">
      {items.map((p) => (
        <button key={p.key} type="button" className={`uk-ptile uk-ptile--${p.state}`} disabled={!p.onClick} onClick={p.onClick}>
          <b>{p.code}</b>
          <span>{p.note}</span>
        </button>
      ))}
    </div>
  );
}

/** Полоса «готово N из M». */
export function ProgressBar({ value, max, label }: { value: number; max: number; label: string }) {
  return <progress className="uk-progress" aria-label={label} value={value} max={Math.max(1, max)} />;
}

/** «Место A2 · считает Айгерим · 4 пары»: код крупно — его видно от стеллажа. */
export function CurrentPlace({ label, code, note, tools, children }: { label: string; code: string; note: string; tools?: ReactNode; children: ReactNode }) {
  return (
    <section className="uk-ds" aria-label={label}>
      <div className="uk-ds__head">
        <div className="uk-curplace">
          <span>{tr("kit.place")}</span>
          <b>{code}</b>
          <span>{note}</span>
        </div>
        {tools && <div className="uk-ds__tools">{tools}</div>}
      </div>
      {children}
    </section>
  );
}

/** Единственный следующий шаг внутри раздела: что сделать, пояснение и кнопка для тех, у кого нет сканера. */
export function NextStep({ title, note, children }: { title: string; note: string; children?: ReactNode }) {
  return (
    <div className="uk-nextstep">
      <b>{title}</b>
      <span className="uk-text-soft">{note}</span>
      {children}
    </div>
  );
}

/** Полоса внутри карточки раздела: поиск, фильтры или кнопки; `foot` — нижняя, с кнопкой справа. */
export function SectionBar({ foot, children }: { foot?: boolean; children: ReactNode }) {
  return <div className={foot ? "uk-dsbar uk-dsbar--foot" : "uk-dsbar"}>{children}</div>;
}

/** Нижняя строка шага: пояснение и кнопки справа. */
export function StepFoot({ children }: { children: ReactNode }) {
  return <div className="uk-stepfoot">{children}</div>;
}
