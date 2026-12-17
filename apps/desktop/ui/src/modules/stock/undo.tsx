import { useEffect, useState } from "react";

/**
 * «Удалено · Отменить» после × у строки документа (замечание 18 к сборке b1.1): строка убирается сразу, 6 с можно
 * вернуть всё как было. Один и тот же вид во всех документах.
 */
export function useUndoRemove<L>(setLines: (lines: L[]) => void, touch: () => void) {
  const [undo, setUndo] = useState<{ before: L[]; text: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(t);
  }, [undo]);
  const remove = (before: L[], after: L[], text: string) => {
    setLines(after);
    touch();
    setUndo({ before, text });
  };
  const bar = undo && (
    <div className="uk-ds__toast uk-undo" role="status">
      <span>Удалено: {undo.text}</span>
      <button
        type="button"
        onClick={() => {
          setLines(undo.before);
          touch();
          setUndo(null);
        }}
      >
        Отменить
      </button>
    </div>
  );
  return { remove, bar };
}
