import type { ReactNode } from "react";
import { DisclosureHead } from "./buttons";
import { tr } from "./i18n";

/**
 * «Настройки › Уведомления» (макет SetNotify; ADR-0046 п. 7): раздел реестра сворачивается, в заголовке — «Получает N
 * из M»; столбцы: Событие · Порог · Уровень · Получает · В программе · На компьютере · В Telegram.
 */
export const NOTIFY_SETTING_COLUMNS = [tr("kit.event"), tr("kit.threshold"), tr("kit.level"), tr("kit.receives"), tr("kit.in_app"), tr("kit.on_computer"), tr("kit.in_telegram")];

export function NotifyEventGroup({
  title,
  summary,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="uk-nset-group">
      <DisclosureHead open={open} onToggle={onToggle} aside={<span className="uk-nset-group__sum">{summary}</span>}>
        {title}
      </DisclosureHead>
      {open && (
        <div className="uk-nset-scroll">
          <table className="uk-nset-table" role="table" aria-label={title}>
            <thead role="rowgroup">
              <tr role="row">
                {NOTIFY_SETTING_COLUMNS.map((c) => (
                  <th key={c} scope="col" role="columnheader">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup">{children}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/**
 * Строка события: название и ячейки по столбцам. На узком экране таблица складывается: название — строкой во всю ширину,
 * под ним поля со своими подписями (замечание 416); роли заданы явно — таблица остаётся таблицей для чтения с экрана.
 */
export function NotifyEventRow({ name, cells }: { name: string; cells: [ReactNode, ReactNode, ReactNode, ReactNode, ReactNode, ReactNode] }) {
  return (
    <tr role="row">
      <th scope="row" role="rowheader">{name}</th>
      {cells.map((c, i) => (
        <td key={i} role="cell" data-check={i >= 2 ? "true" : undefined}>
          <span className="uk-nset-label" aria-hidden="true">
            {NOTIFY_SETTING_COLUMNS[i + 1]}
          </span>
          {c}
        </td>
      ))}
    </tr>
  );
}

/** Порог события: поле справа с единицей («20 000 ₸», «23:00», «2 пары»); ошибка — у поля. */
export function NotifyThreshold({
  label,
  value,
  unit,
  error,
  onChange,
}: {
  label: string;
  value: string;
  unit: string;
  error?: string | null;
  onChange: (v: string) => void;
}) {
  return (
    <span className="uk-nset-th">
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
