import { useCallback, useEffect, useState } from "react";
import { Toast } from "@retail/ui-kit";

let show: ((text: string) => void) | null = null;

/** Строка вверху экрана: «Сохранено» или «Не сохранено: …» — для настроек, которые сохраняются без кнопки. */
export const note = (text: string) => show?.(text);

/** Место этой строки — одно, в каркасе окна: виден и тот итог, что пришёл после ухода с экрана. */
export function SaveNoteHost() {
  const [text, setText] = useState<string | null>(null);
  const clear = useCallback(() => setText(null), []);
  useEffect(() => {
    show = setText;
    return () => {
      show = null;
    };
  }, []);
  return text ? <Toast top message={text} onDone={clear} /> : null;
}
