import { useRef, type ReactNode } from "react";

// Панель товара по макету Receipt (02-add, 05-row-panel): таблица размеров со ступенькой «− N +», блок фото.

/** «− 2 +» — кнопки 36 × 36, число 17 px жирным (макет). Без `onChange` — только число. */
export function Stepper({ value, onChange, min = 0, max, label }: { value: number; onChange?: (v: number) => void; min?: number; max?: number; label: string }) {
  return (
    <div className="uk-stepper" role="group" aria-label={label}>
      {onChange && (
        <button type="button" className="uk-stepper__btn" aria-label="Меньше" disabled={value <= min} onClick={() => onChange(value - 1)}>
          −
        </button>
      )}
      <span className="uk-stepper__value">{value}</span>
      {onChange && (
        <button type="button" className="uk-stepper__btn" aria-label="Больше" disabled={max !== undefined && value >= max} onClick={() => onChange(value + 1)}>
          +
        </button>
      )}
    </div>
  );
}

export interface SizeRow {
  key: string;
  size: string;
  /** «1 пара»; без него столбца «На складе» нет. */
  stock?: string;
  /** Штрихкод или поле заводского штрихкода. */
  barcode: ReactNode;
  /** Столбец НКТ (если включён в ⚙). */
  ntin?: ReactNode;
  qty: number;
  onQty?: (v: number) => void;
  max?: number;
  /** Размера нет на складе — строка серая (макет WriteoffDoc). */
  off?: boolean;
}

/** Таблица «Размер · На складе · Штрихкод · Количество» (макет Receipt). Строки с количеством подсвечены. */
export function SizeTable({
  rows,
  qtyHead = "Количество",
  showStock = true,
  showBarcode = true,
  showNtin = false,
}: {
  rows: SizeRow[];
  qtyHead?: string;
  showStock?: boolean;
  showBarcode?: boolean;
  showNtin?: boolean;
}) {
  return (
    <div className="uk-szt-wrap">
      <table className="uk-szt">
        <caption className="uk-visually-hidden">Размеры и количество</caption>
        <thead>
          <tr>
            <th scope="col">Размер</th>
            {showStock && <th scope="col">На складе</th>}
            {showBarcode && <th scope="col">Штрихкод</th>}
            {showNtin && <th scope="col">Код НКТ</th>}
            <th scope="col" className="uk-szt__qty">
              {qtyHead}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} data-on={r.qty > 0 && r.onQty ? "true" : undefined} data-off={r.off ? "true" : undefined}>
              <td className="uk-szt__size">{r.size}</td>
              {showStock && <td>{r.stock ?? ""}</td>}
              {showBarcode && <td className="uk-szt__code">{r.barcode}</td>}
              {showNtin && <td className="uk-szt__code">{r.ntin}</td>}
              <td className="uk-szt__qty">
                <Stepper value={r.qty} onChange={r.onQty} max={r.max} label={`Количество, размер ${r.size}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Фото товара (макет): первое — крупно 140 × 140, остальные — миниатюрами, «+» — добавить (до 4). */
export function PhotoPicker({
  urls,
  onAdd,
  onRemove,
  max = 4,
  busy,
  caption,
}: {
  /** Адреса для показа; `null` — фото ещё грузится. */
  urls: (string | null)[];
  onAdd?: (file: File) => void;
  onRemove?: (index: number) => void;
  max?: number;
  busy?: boolean;
  /** Ряд равных миниатюр с подписью справа — фото брака (макет WriteoffDoc 05-row-panel). */
  caption?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const row = caption !== undefined;
  return (
    <div className={row ? "uk-photos uk-photos--row" : "uk-photos"}>
      {!row && urls.length === 0 && <span role="img" aria-label="Фото товара" className="uk-photos__main" />}
      {urls.map((u, i) => (
        <span key={i} className={i === 0 && !row ? "uk-photos__main" : "uk-photos__thumb"}>
          {u && <img src={u} alt={row ? `${caption} ${i + 1}` : i === 0 ? "Фото товара" : `Фото ${i + 1}`} />}
          {onRemove && (
            <button type="button" className="uk-photos__x" aria-label={`Убрать фото ${i + 1}`} onClick={() => onRemove(i)}>
              ×
            </button>
          )}
        </span>
      ))}
      {onAdd && urls.length < max && (
        <>
          <button type="button" className="uk-photos__add" aria-label="Добавить фото" disabled={busy} onClick={() => input.current?.click()}>
            +
          </button>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onAdd(f);
              e.target.value = "";
            }}
          />
        </>
      )}
      {row && <span className="uk-photos__caption">{caption}</span>}
    </div>
  );
}
