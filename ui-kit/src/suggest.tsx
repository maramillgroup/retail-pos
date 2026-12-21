import { useEffect, useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { createPortal } from "react-dom";
import { fold } from "./format";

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
  // Панель прокрутили, окно изменили — список едет за полем (замечание 54 к b1.2).
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const move = () => setTick((t) => t + 1);
    window.addEventListener("scroll", move, true);
    window.addEventListener("resize", move);
    return () => {
      window.removeEventListener("scroll", move, true);
      window.removeEventListener("resize", move);
    };
  }, [visible]);
  const box = visible ? ref.current?.getBoundingClientRect() : undefined;
  // Внизу окна места нет (поле над кнопками панели) — список открывается вверх.
  const height = Math.min(280, shown.length * 36 + 8);
  // Вниз — всегда, когда помещаются хотя бы две подсказки: список ложится поверх кнопок панели, укорачивается и
  // прокручивается. Вверх — только когда внизу окна места нет совсем: выше поля — «Цена продажи», её не закрывать
  // (замечания 76, 212, 252).
  const below = box ? window.innerHeight - box.bottom - 12 : 0;
  const up = box ? below < Math.min(height, 76) && box.top > height + 8 : false;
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
      {box &&
        createPortal(
          <ul className="uk-suggest" role="listbox" style={up ? { left: box.left, bottom: window.innerHeight - box.top + 4, width: box.width } : { left: box.left, top: box.bottom + 4, width: box.width, maxHeight: Math.max(76, Math.min(280, below)) }}>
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
