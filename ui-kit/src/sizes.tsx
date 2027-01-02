import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useBackdropClose } from "./backdrop";
import { QtyInput } from "./fields";
import { useReorder } from "./reorder";
import { tr } from "./i18n";

// Панель товара по макету Receipt (02-add, 05-row-panel): таблица размеров со ступенькой «− N +», блок фото.

/** «− 2 +» — кнопки 36 × 36, число 17 px жирным (макет); число можно набрать цифрами (замечание 10 к b1.2).
 * Без `onChange` — только число. */
export function Stepper({
  value,
  onChange,
  onInvalid,
  onError,
  min = 0,
  max,
  label,
}: {
  value: number;
  onChange?: (v: number) => void;
  onInvalid?: (bad: boolean) => void;
  /** Текст ошибки показывает таблица — под собой, а не поверх соседнего столбца (замечание 169). */
  onError?: (message: string | null) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  // Неверное число в поле — «+» и «−» неактивны, пока его не исправят (замечание 39 к b1.6).
  const [bad, setBad] = useState(false);
  return (
    <div className="uk-stepper" role="group" aria-label={label}>
      {onChange && (
        <button type="button" className="uk-stepper__btn" aria-label={tr("kit.less")} disabled={bad || value <= min} onClick={() => onChange(value - 1)}>
          −
        </button>
      )}
      {onChange ? (
        <QtyInput className="uk-stepper__value uk-stepper__input" label={label} value={value} rules={{ decimals: 0, min, max: max ?? 999 }}
          onChange={onChange}
          onInvalid={(b) => {
            setBad(b);
            onInvalid?.(b);
          }}
          onError={onError}
        />
      ) : (
        <span className="uk-stepper__value">{value}</span>
      )}
      {onChange && (
        <button type="button" className="uk-stepper__btn" aria-label={tr("kit.more")} disabled={bad || value >= (max ?? 999)} onClick={() => onChange(value + 1)}>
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
  /** Количество набрано неверно (2,5, 1000) — итог по нему не считается (замечание 15 к b1.5). */
  onInvalid?: (bad: boolean) => void;
  max?: number;
  /** Размера нет на складе — строка серая (макет WriteoffDoc). */
  off?: boolean;
  /** Предупреждение под количеством: «Не хватает 2» (списание больше остатка, ADR-0019 п. 1). */
  warn?: string;
}

/** Таблица «Размер · На складе · Штрихкод · Количество» (макет Receipt). Строки с количеством подсвечены. */
export function SizeTable({
  rows,
  qtyHead = tr("kit.quantity"),
  showStock = true,
  showBarcode = true,
  showNtin = false,
  note,
}: {
  rows: SizeRow[];
  qtyHead?: string;
  showStock?: boolean;
  showBarcode?: boolean;
  showNtin?: boolean;
  /** Ошибка формы по размерам («Укажите количество хотя бы по одному размеру») — в той же строке под таблицей. */
  note?: string | null;
}) {
  // Ошибки количества и «Не хватает N» — одной строкой под таблицей: не наезжают на соседний столбец и не раздвигают
  // строку (замечания 169, 199). Место под строку есть заранее, пока количество можно менять, — форма не сдвигается;
  // об одной ошибке одна надпись (замечания 14, 16, 238).
  const [errors, setErrors] = useState<Record<string, string>>({});
  const setError = (key: string, m: string | null) =>
    setErrors((e) => {
      if ((e[key] ?? null) === m) return e;
      const next = Object.fromEntries(Object.entries(e).filter(([k]) => k !== key));
      return m ? { ...next, [key]: m } : next;
    });
  const notes = rows.filter((r) => errors[r.key] || r.warn);
  return (
    <div className="uk-szt-wrap" data-field-error={note ? "" : undefined}>
      <table className="uk-szt">
        <caption className="uk-visually-hidden">{tr("kit.sizes_and_qty")}</caption>
        <thead>
          <tr>
            <th scope="col">{tr("kit.size")}</th>
            {showStock && <th scope="col" className="uk-szt__stock">{tr("kit.in_stock_col")}</th>}
            {showBarcode && <th scope="col" className="uk-szt__code">{tr("kit.barcode")}</th>}
            {showNtin && <th scope="col" className="uk-szt__code">{tr("kit.ntin")}</th>}
            <th scope="col" className="uk-szt__qty">
              {qtyHead}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} data-on={r.qty > 0 && r.onQty ? "true" : undefined} data-off={r.off ? "true" : undefined} data-warn={r.warn ? "true" : undefined}>
              <td className="uk-szt__size">
                <SizePills sizes={[{ label: r.size }]} />
              </td>
              {showStock && <td className={r.stock?.startsWith("−") ? "uk-szt__stock uk-szt__minus" : "uk-szt__stock"}>{r.stock ?? ""}</td>}
              {showBarcode && <td className="uk-szt__code" data-label={tr("kit.barcode")}>{r.barcode}</td>}
              {showNtin && <td className="uk-szt__code" data-label={tr("kit.ntin")}>{r.ntin}</td>}
              <td className="uk-szt__qty">
                <Stepper value={r.qty} onChange={r.onQty} onInvalid={r.onInvalid} onError={(m) => setError(r.key, m)} max={r.max} label={tr("kit.qty_size", { r: r.size })} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {(notes.length > 0 || note || rows.some((r) => r.onQty)) && (
        <div className="uk-szt__notes">
          {notes.map((r) =>
            errors[r.key] ? (
              <span key={r.key} className="uk-szt__err" role="alert">
                {tr("kit.size")} {r.size}: {errors[r.key]}
              </span>
            ) : (
              <span key={r.key} className="uk-szt__warn" role="status">
                {tr("kit.size")} {r.size}: {r.warn}
              </span>
            ),
          )}
          {note && (
            <span className="uk-szt__err" role="alert">
              {note}
            </span>
          )}
        </div>
      )}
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
  onOpen,
  onMove,
  input: outer,
}: {
  /** Адреса для показа; `null` — фото ещё грузится. */
  urls: (string | null)[];
  onAdd?: (file: File) => void;
  onRemove?: (index: number) => void;
  max?: number;
  busy?: boolean;
  /** Ряд равных миниатюр с подписью справа — фото брака (макет WriteoffDoc 05-row-panel). */
  caption?: string;
  /** Нажатие на фото — открыть крупно (`PhotoViewer`, ADR-0020 п. 3). */
  onOpen?: (index: number) => void;
  /** Порядок перетаскиванием (макет Product 05-edit): фото `from` встаёт на место `to`; первое — главное. */
  onMove?: (from: number, to: number) => void;
  /** Выбор файла снаружи: кнопка «Фото» внизу экрана телефона. */
  input?: RefObject<HTMLInputElement>;
}) {
  const own = useRef<HTMLInputElement>(null);
  const input = outer ?? own;
  const reorder = useReorder((from, to) => onMove?.(Number(from), Number(to)));
  const row = caption !== undefined;
  return (
    <div className={row ? "uk-photos uk-photos--row" : "uk-photos"}>
      {!row && urls.length === 0 && <span role="img" aria-label={tr("kit.product_photo")} className="uk-photos__main" />}
      {urls.map((u, i) => (
        <span
          key={i}
          className={i === 0 && !row ? "uk-photos__main" : "uk-photos__thumb"}
          data-photo={i + 1}
          data-reorder={onMove ? String(i) : undefined}
          data-over={reorder.over === String(i) ? "true" : undefined}
          data-dragging={reorder.drag === String(i) ? "true" : undefined}
          onPointerDown={onMove ? reorder.start(String(i)) : undefined}
        >
          {u && onOpen ? (
            <button type="button" className="uk-photos__open" aria-label={tr("kit.open_large", { caption: row ? caption : tr("kit.photo_word"), i: i + 1 })} onClick={() => onOpen(i)}>
              <img src={u} alt={row ? `${caption} ${i + 1}` : i === 0 ? tr("kit.product_photo") : tr("kit.photo_no", { i: i + 1 })} />
            </button>
          ) : (
            u && <img src={u} alt={row ? `${caption} ${i + 1}` : i === 0 ? tr("kit.product_photo") : tr("kit.photo_no", { i: i + 1 })} />
          )}
          {onRemove && (
            <button type="button" className="uk-photos__x" aria-label={tr("kit.remove_photo", { i: i + 1 })} onClick={() => onRemove(i)}>
              ×
            </button>
          )}
        </span>
      ))}
      {onAdd && urls.length < max && (
        <>
          <button type="button" className="uk-photos__add" aria-label={tr("kit.add_photo")} disabled={busy} onClick={() => input.current?.click()}>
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

/**
 * Фото крупно (ADR-0020 п. 3): окно поверх экрана, «Закрыть» и Esc; несколько фото — «‹ ›», клавиши ← → и «1 из 3».
 */
export function PhotoViewer({ urls, start = 0, title, onClose }: { urls: (string | null)[]; start?: number; title: string; onClose: () => void }) {
  const [i, setI] = useState(start);
  const n = urls.length;
  const go = (d: number) => setI((x) => (x + d + n) % n);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && n > 1) go(-1);
      else if (e.key === "ArrowRight" && n > 1) go(1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // go зависит только от n.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, n]);
  const u = urls[i];
  const backdrop = useBackdropClose(onClose);
  return (
    <div className="uk-pv-bg" {...backdrop}>
      <div className="uk-pv" role="dialog" aria-modal="true" aria-label={title}>
        <div className="uk-pv__head">
          <b>{title}</b>
          {n > 1 && (
            <span className="uk-pv__count" aria-live="polite">
              {i + 1} {tr("kit.of")} {n}
            </span>
          )}
          <button type="button" className="uk-pv__close" onClick={onClose}>
            {tr("kit.close")}
          </button>
        </div>
        <div className="uk-pv__body">
          {n > 1 && (
            <button type="button" className="uk-pv__nav" aria-label={tr("kit.prev_photo")} onClick={() => go(-1)}>
              ‹
            </button>
          )}
          <div className="uk-pv__img">{u && <img src={u} alt={`${title} ${i + 1}`} />}</div>
          {n > 1 && (
            <button type="button" className="uk-pv__nav" aria-label={tr("kit.next_photo")} onClick={() => go(1)}>
              ›
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Таблетки размеров — одна деталь на все экраны (ответ заказчика 8 к b1.4): список товаров, строки документов,
 * поиск товара. В одну строку, не помещаются — «+N» с подсказкой остальных. `off` — размера нет на складе
 * (зачёркнут, серый), `minus` — остаток меньше нуля (красный, замечание 436).
 */
export function SizePills({ sizes, max = 6 }: { sizes: { label: string; off?: boolean; minus?: boolean; title?: string }[]; max?: number }) {
  if (sizes.length === 0) return <span className="uk-szp__none">—</span>;
  const shown = sizes.length > max ? sizes.slice(0, max - 1) : sizes;
  const rest = sizes.slice(shown.length);
  return (
    <span className="uk-szp">
      {shown.map((z, i) => (
        <span key={`${z.label}-${i}`} className={z.off ? "uk-szp__p uk-szp__p--off" : z.minus ? "uk-szp__p uk-szp__p--minus" : "uk-szp__p"} title={z.title}>
          {z.label}
        </span>
      ))}
      {rest.length > 0 && (
        <span className="uk-szp__p uk-szp__p--more" data-tip={rest.map((z) => z.label).join(", ")}>
          +{rest.length}
        </span>
      )}
    </span>
  );
}
