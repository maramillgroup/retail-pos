import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

/**
 * Порядок перетаскиванием на событиях указателя (мышь, перо, палец): одинаково в WKWebView (macOS), WebView2 (Windows)
 * и на сенсорном экране. HTML5 drag-and-drop здесь не годится: Safari/WKWebView не начинает перетаскивание без
 * `dataTransfer.setData`, а на сенсорных экранах его нет вовсе.
 *
 * Элементы списка помечаются `data-reorder="<ключ>"`; на элемент (или его ручку) вешается `onPointerDown={start(ключ)}`.
 * Пока тянут — `drag` (что тянут) и `over` (над чем отпустят); отпустили над другим элементом — `onMove(from, to)`.
 */
export function useReorder(onMove: (from: string, to: string) => void, canDrop: (key: string) => boolean = () => true) {
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const overRef = useRef<string | null>(null);
  const start = (key: string) => (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    // Нажатие на флажок, кнопку или поле внутри элемента — это не перетаскивание.
    // Кнопка сортировки в шапке — тоже ручка: столбец тянут за заголовок (замечание 21 к b1.2).
    if ((e.target as Element).closest("input, select, textarea, a, button:not(.uk-photos__open):not(.uk-sort)")) return;
    e.preventDefault();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let moving = false;
    const onPointerMove = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      if (!moving) {
        moving = true;
        setDrag(key);
        // Текст под указателем не выделяется, и в WebKit тоже (замечание 22 к b1.2).
        document.body.classList.add("uk-dragging");
      }
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-reorder]");
      const k = el?.dataset.reorder ?? null;
      const next = k && k !== key && canDrop(k) ? k : null;
      overRef.current = next;
      setOver(next);
    };
    const finish = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
      document.body.classList.remove("uk-dragging");
      const to = overRef.current;
      overRef.current = null;
      setDrag(null);
      setOver(null);
      if (moving && to) onMove(key, to);
      // После перетаскивания отпускание — не щелчок (не сортировать столбец, над которым отпустили).
      // Только этот щелчок: снимается сразу, иначе съел бы следующий настоящий (замечание 20 к b1.2).
      if (moving) {
        const stop = (ev: MouseEvent) => ev.stopPropagation();
        window.addEventListener("click", stop, { capture: true });
        window.setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 0);
      }
    };
    const cancel = () => {
      overRef.current = null;
      finish();
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
  };
  return { drag, over, start };
}
