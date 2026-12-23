import { useEffect, useState } from "react";
import {
  Button,
} from "@retail/ui-kit";
import { tr } from "../../i18n";

/**
 * «Удалено · Отменить» после × у строки документа (замечание 18 к сборке b1.1): строка убирается сразу, 10 с можно
 * вернуть всё как было (10 с, замечание 14 к b1.2). Один и тот же вид во всех документах.
 */
export function useUndoRemove<L>(setLines: (lines: L[]) => void, touch: () => void) {
  const [undo, setUndo] = useState<{ before: L[]; text: string } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 10_000);
    return () => window.clearTimeout(t);
  }, [undo]);
  const remove = (before: L[], after: L[], text: string) => {
    setLines(after);
    touch();
    setUndo({ before, text });
  };
  const bar = undo && (
    <div className="uk-undo" role="status">
      <span>{tr("stock.deleted_label")} {undo.text}</span>
      <Button
        variant="text"
        onClick={() => {
          setLines(undo.before);
          touch();
          setUndo(null);
        }}
      >
        {tr("common.revert")}
      </Button>
    </div>
  );
  return { remove, bar };
}
