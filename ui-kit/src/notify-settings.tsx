import { type ReactNode } from "react";
import { Pill } from "./buttons";
import { SectionTabs } from "./frame";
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

/** Категории в «Моих устройствах»: типы событий и сводки (ADR-0103). */
export const NOTIFY_CATEGORIES: [string, string][] = [...["error", "warning", "control", "confirm", "info"].map((k): [string, string] => [k, NOTIFY_TYPES.find(([t]) => t === k)?.[1] ?? k]), ["digest", tr("kit.digests")]];

export type SettingsArea = "sales" | "stock" | "staff" | "system";

/** Крупные группы разделов — одни в «Ролях и правах» и в «Уведомлениях» (ADR-0086 п. 8). */
export const SETTINGS_AREAS: [SettingsArea, string][] = [
  ["sales", tr("kit.till_and_sales")],
  ["stock", tr("kit.stock")],
  ["staff", tr("kit.staff_and_money")],
  ["system", tr("kit.system")],
];

/** Группы «Ролей и прав»: ещё «Контрагенты», уведомлений у них нет (ADR-0143). */
export type RoleArea = SettingsArea | "partners";
const ROLE_AREAS: [RoleArea, string][] = [...SETTINGS_AREAS.slice(0, 2), ["partners", tr("kit.partners")], ...SETTINGS_AREAS.slice(2)];

/** Группа, в которой показывается раздел уведомлений. */
export const notifyArea = (section: string): SettingsArea => (section === "pos" || section === "orders" ? "sales" : section === "stock" || section === "staff" ? section : "system");

/** Группы разделов — той же лентой с прокруткой влево и вправо, что и остальные вкладки. */
export function AreaTabs({ label, value, onChange }: { label: string; value: RoleArea; onChange: (a: RoleArea) => void }) {
  return <SectionTabs sub label={label} current={value} tabs={ROLE_AREAS.map(([key, title]) => ({ key, label: title }))} onSelect={(key) => onChange(key as RoleArea)} />;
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

/** Выбор таблетками: одна (`radio`, периодичность) или несколько (категории); `fixed` — отмечены всегда. */
export function NotifyChips({ options, selected, fixed = [], radio, disabled, onPick }: { options: [string, string][]; selected: string[]; fixed?: string[]; radio?: boolean; disabled?: boolean; onPick: (key: string) => void }) {
  return (
    <span className="uk-nset-chips">
      {options.map(([k, label]) => (
        <Pill key={k} radio={radio} disabled={disabled || fixed.includes(k)} selected={fixed.includes(k) || selected.includes(k)} onClick={() => onPick(k)}>
          {label}
        </Pill>
      ))}
    </span>
  );
}
