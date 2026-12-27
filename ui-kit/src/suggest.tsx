import { useLayoutEffect, useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { fold } from "./format";
import { boxInWindow, type BoxInWindow } from "./place";

const KEYS = ["left", "top", "bottom", "width", "height"] as const;

/**
 * Поле с подсказками (тип товара, цвет, бренд, место…) вместо `<datalist>`: окно программы на Mac (WKWebView) рисует
 * список `datalist` без фона, и текст под ним просвечивает (замечание 11 к сборке b1.1). Свой список — поверх всего,
 * с фоном; до 8 вариантов по введённому тексту, ↑↓ и Enter, щелчок, Esc — закрыть.
 */
export function SuggestInput({
  options,
  value,
  onChange,
  onFocus,
  onBlur,
  onKeyDown,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "list"> & { options: string[]; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const ref = useRef<HTMLInputElement>(null);
  const q = fold(value.trim());
  const shown = useMemo(() => options.filter((o) => fold(o) !== q && (!q || fold(o).includes(q))).slice(0, 8), [options, q]);
  const visible = open && shown.length > 0 && !rest.disabled && !rest.readOnly;
  // Список едет за полем, что бы его ни сдвинуло: прокрутка, размер окна, строка, появившаяся выше поля (замечания 54
  // к b1.2 и 408) — место сверяется каждый кадр, пока список открыт.
  const [box, setBox] = useState<BoxInWindow | null>(null);
  useLayoutEffect(() => {
    if (!visible) return;
    let frame = 0;
    const follow = () => {
      const now = ref.current && boxInWindow(ref.current);
      setBox((was) => (was && now && KEYS.every((k) => was[k] === now[k]) ? was : now));
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [visible]);
  // Вниз — всегда, когда помещаются хотя бы две подсказки: список ложится поверх кнопок панели, укорачивается и
  // прокручивается. Вверх — только когда внизу окна места нет совсем: выше поля — «Цена продажи», её не закрывать
  // (замечания 76, 212, 252).
  const height = Math.min(280, shown.length * 36 + 8);
  // Клавиатура iPhone ложится поверх окна, не уменьшая его: место под ней — не место для списка.
  const view = window.visualViewport;
  const keyboard = view && view.scale <= 1.01 ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
  const below = box ? box.height - box.bottom - 12 - keyboard : 0;
  const above = box ? box.top - 12 : 0;
  const up = below < Math.min(height, 76) && above > below;
  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setActive(-1);
  };
  return (
    <>
      <input
        {...rest}
        ref={ref}
        type="text"
        value={value}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={visible}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={(e) => {
          setOpen(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setOpen(false);
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (visible && e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, shown.length - 1));
          } else if (visible && e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (visible && e.key === "Enter" && active >= 0) {
            e.preventDefault();
            pick(shown[active]);
          } else if (visible && e.key === "Escape") {
            // Esc закрывает подсказки, а не панель.
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setOpen(false);
          }
          onKeyDown?.(e);
        }}
      />
      {visible &&
        box &&
        createPortal(
          <ul className="uk-suggest" role="listbox" style={up ? { left: box.left, bottom: box.height - box.top + 4, width: box.width, maxHeight: Math.min(280, above) } : { left: box.left, top: box.bottom + 4, width: box.width, maxHeight: Math.max(76, Math.min(280, below)) }}>
            {shown.map((o, i) => (
              <li
                key={o}
                role="option"
                aria-selected={i === active}
                // Щелчок не уводит фокус из поля (иначе список закрылся бы раньше выбора).
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(o);
                }}
              >
                {o}
              </li>
            ))}
          </ul>,
          document.body,
        )}
    </>
  );
}
