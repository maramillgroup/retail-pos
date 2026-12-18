import { SelectBox } from "./components";
import { Dialog } from "./components";

/** Поле программы, в которое загружается столбец файла. */
export interface ColumnMapField {
  key: string;
  title: string;
  required?: boolean;
}

/** Значение «пропустить»: столбец не загружается. */
export const COLUMN_SKIP = "skip";

/**
 * Окно «ваш столбец → поле программы» (загрузка прихода из Excel, ADR-0028 п. 6, 10, 11; в макете ImportExcel его
 * нет — показано на витрине ui-kit). Строка — столбец файла: заголовок, пример значения из первой строки и выбор поля;
 * «— пропустить —» — столбец не загружается. Одно поле — одному столбцу; `custom` («Своя характеристика») — любому
 * числу столбцов, кроме узнанных полей шаблона (`customFor`). Без обязательных полей проверка недоступна.
 * `unknown` — сколько столбцов программа не узнала; 0 — окно открыто, чтобы поправить запомненный выбор.
 */
export function ColumnMapDialog({
  fileName,
  headers,
  samples,
  fields,
  value,
  unknown,
  custom,
  customFor,
  onChange,
  onApply,
  onClose,
}: {
  fileName: string;
  headers: string[];
  /** Значения первой строки данных — «например: 3712». */
  samples: string[];
  fields: ColumnMapField[];
  /** Поле для каждого столбца файла; `null` — не выбрано (не загружается), `skip` — пропустить. */
  value: (string | null)[];
  unknown: number;
  custom?: ColumnMapField;
  /** Каким столбцам можно выбрать `custom`. */
  customFor?: boolean[];
  onChange: (value: (string | null)[]) => void;
  onApply: () => void;
  onClose: () => void;
}) {
  const missing = fields.filter((f) => f.required && !value.includes(f.key));
  return (
    <Dialog title="Сопоставьте столбцы" onClose={onClose}>
      <p className="uk-cm__sub">
        {fileName} ·{" "}
        {unknown > 0
          ? `программа не узнала ${unknown} ${unknown === 1 ? "столбец" : unknown < 5 ? "столбца" : "столбцов"}. Выберите, что в каждом из них, или пропустите лишние.`
          : "все столбцы узнаны. Поменяйте, если программа поняла столбец неверно."}{" "}
        Выбор запоминается для следующих файлов.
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
              <SelectBox
                className="uk-fp__input"
                aria-label={`Поле для столбца «${h || i + 1}»`}
                value={value[i] === COLUMN_SKIP ? "" : (value[i] ?? "")}
                onChange={(e) => {
                  const f = e.target.value || COLUMN_SKIP;
                  // Поле шаблона — одному столбцу: у прежнего столбца выбор снимается.
                  onChange(value.map((v, k) => (k === i ? f : v === f && f !== custom?.key && f !== COLUMN_SKIP ? null : v)));
                }}
              >
                <option value="">— пропустить —</option>
                {custom && (customFor?.[i] ?? true) && <option value={custom.key}>{custom.title}</option>}
                {fields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.title}
                    {f.required ? " *" : ""}
                  </option>
                ))}
              </SelectBox>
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
