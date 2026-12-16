import { Dialog } from "./components";

/** Поле программы, в которое загружается столбец файла. */
export interface ColumnMapField {
  key: string;
  title: string;
  required?: boolean;
}

/**
 * Окно «ваш столбец → поле программы» (загрузка прихода из Excel, ADR-0028 п. 6; в макете ImportExcel его нет —
 * показано на витрине ui-kit). Строка — столбец файла: заголовок, пример значения из первой строки и выбор поля;
 * «— пропустить —» — столбец не загружается. Одно поле — одному столбцу. Без обязательных полей проверка недоступна.
 */
export function ColumnMapDialog({
  fileName,
  headers,
  samples,
  fields,
  value,
  onChange,
  onApply,
  onClose,
}: {
  fileName: string;
  headers: string[];
  /** Значения первой строки данных — «например: 3712». */
  samples: string[];
  fields: ColumnMapField[];
  /** Поле для каждого столбца файла; `null` — пропустить. */
  value: (string | null)[];
  onChange: (value: (string | null)[]) => void;
  onApply: () => void;
  onClose: () => void;
}) {
  const unknown = headers.filter((_, i) => value[i] === null).length;
  const missing = fields.filter((f) => f.required && !value.includes(f.key));
  return (
    <Dialog title="Сопоставьте столбцы" onClose={onClose}>
      <p className="uk-cm__sub">
        {fileName} · программа не узнала {unknown} {unknown === 1 ? "столбец" : unknown < 5 ? "столбца" : "столбцов"}. Выберите, что в каждом из них, или пропустите лишние.
      </p>
      <div className="uk-cm__list" role="table" aria-label="Столбцы файла">
        <div className="uk-cm__row uk-cm__row--head" role="row">
          <span role="columnheader">Ваш столбец</span>
          <span role="columnheader">Поле программы</span>
        </div>
        {headers.map((h, i) => (
          <div key={i} className="uk-cm__row" role="row" data-unknown={value[i] === null ? "true" : undefined}>
            <span role="cell" className="uk-cm__col">
              <b>{h || `Столбец ${i + 1}`}</b>
              {samples[i] && <small>например: {samples[i]}</small>}
            </span>
            <span role="cell">
              <select
                className="uk-fp__input"
                aria-label={`Поле для столбца «${h || i + 1}»`}
                value={value[i] ?? ""}
                onChange={(e) => onChange(value.map((v, k) => (k === i ? e.target.value || null : v === e.target.value ? null : v)))}
              >
                <option value="">— пропустить —</option>
                {fields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.title}
                    {f.required ? " *" : ""}
                  </option>
                ))}
              </select>
            </span>
          </div>
        ))}
      </div>
      {missing.length > 0 && (
        <p className="uk-cm__warn" role="status">
          Нет столбца для обязательных полей: {missing.map((f) => f.title).join(", ")}
        </p>
      )}
      <div className="uk-dialog__actions">
        <button type="button" className="uk-btn48 uk-btn48--grey" onClick={onClose}>
          Отмена
        </button>
        <button type="button" className="uk-btn48 uk-btn48--primary" disabled={missing.length > 0} onClick={onApply}>
          Проверить строки
        </button>
      </div>
    </Dialog>
  );
}
