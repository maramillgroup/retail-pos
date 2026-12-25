import { SelectBox } from "./components";
import { Button, Dialog } from "./components";
import { tr } from "./i18n";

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
    <Dialog title={tr("kit.match_columns")} onClose={onClose}>
      <p className="uk-cm__sub">
        {fileName} ·{" "}
        {unknown > 0
          ? tr("kit.columns_unknown", { unknown, unknown2: unknown === 1 ? tr("kit.column_one") : unknown < 5 ? tr("kit.column_few") : tr("kit.column_many") })
          : tr("kit.columns_known")}{" "}
        {tr("kit.choice_remembered")}
      </p>
      <div className="uk-cm__list" role="table" aria-label={tr("kit.file_columns")}>
        <div className="uk-cm__row uk-cm__row--head" role="row">
          <span role="columnheader">{tr("kit.your_column")}</span>
          <span role="columnheader">{tr("kit.program_field")}</span>
        </div>
        {headers.map((h, i) => (
          <div key={i} className="uk-cm__row" role="row" data-unknown={value[i] === null ? "true" : undefined}>
            <span role="cell" className="uk-cm__col">
              <b>{h || tr("kit.column_no", { i: i + 1 })}</b>
              {samples[i] && <small>{tr("kit.example_label")} {samples[i]}</small>}
            </span>
            <span role="cell">
              <SelectBox
                className="uk-fp__input"
                aria-label={tr("kit.field_for_column", { i: h || i + 1 })}
                value={value[i] === COLUMN_SKIP ? "" : (value[i] ?? "")}
                onChange={(e) => {
                  const f = e.target.value || COLUMN_SKIP;
                  // Поле шаблона — одному столбцу: у прежнего столбца выбор снимается.
                  onChange(value.map((v, k) => (k === i ? f : v === f && f !== custom?.key && f !== COLUMN_SKIP ? null : v)));
                }}
              >
                <option value="">{tr("kit.skip")}</option>
                {custom && (customFor?.[i] ?? true) && <option value={custom.key}>{custom.title}</option>}
                {fields.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.title}
                    {f.required ? ` (${tr("kit.required")})` : ""}
                  </option>
                ))}
              </SelectBox>
            </span>
          </div>
        ))}
      </div>
      {missing.length > 0 && (
        <p className="uk-cm__warn" role="status">
          {tr("kit.required_missing")} {missing.map((f) => f.title).join(", ")}
        </p>
      )}
      <div className="uk-dialog__actions">
        <Button variant="secondary" size="lg" onClick={onClose}>
          {tr("kit.cancel")}
        </Button>
        <Button variant="primary" size="lg" disabled={missing.length > 0} onClick={onApply}>
          {tr("kit.check_rows")}
        </Button>
      </div>
    </Dialog>
  );
}
