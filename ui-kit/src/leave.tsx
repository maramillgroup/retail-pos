import { useEffect, useState } from "react";
import { ConfirmDialog } from "./confirm";
import { tr } from "./i18n";

/**
 * Уход со страницы с несохранёнными изменениями (замечание 6 к b1.4): переход по ссылке — вкладка, раздел меню,
 * путь — сначала спрашивает «Изменения не сохранены. Уйти?». Страница с формой включает `useLeaveGuard(dirty)`,
 * каркас окна держит один `LeaveGuardHost`.
 */
const guards = new Set<symbol>();

export function useLeaveGuard(dirty: boolean): void {
  useEffect(() => {
    if (!dirty) return;
    const g = Symbol("leave");
    guards.add(g);
    return () => {
      guards.delete(g);
    };
  }, [dirty]);
}

/** На экране есть несохранённые изменения. */
export const hasUnsaved = (): boolean => guards.size > 0;

let ask: ((run: () => void) => void) | null = null;

/** Уход не по ссылке (создать документ из общего поиска): несохранённого нет — сразу, иначе с тем же вопросом. */
export function confirmLeave(run: () => void): void {
  if (guards.size === 0 || !ask) run();
  else ask(run);
}

export function LeaveGuardHost() {
  const [leave, setLeave] = useState<{ run: () => void } | null>(null);
  useEffect(() => {
    ask = (run) => setLeave({ run });
    const onClick = (e: MouseEvent) => {
      if (guards.size === 0 || e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]");
      const href = a?.getAttribute("href");
      if (!href || !href.startsWith("#") || href === window.location.hash) return;
      e.preventDefault();
      e.stopPropagation();
      setLeave({ run: () => (window.location.hash = href) });
    };
    document.addEventListener("click", onClick, true);
    return () => {
      ask = null;
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  if (leave === null) return null;
  return (
    <ConfirmDialog
      title={tr("kit.changes_unsaved")}
      text={tr("kit.leave_question")}
      okLabel={tr("kit.leave")}
      noLabel={tr("kit.keep_editing")}
      pin={false}
      onConfirm={async () => {
        guards.clear();
        setLeave(null);
        leave.run();
      }}
      onClose={() => setLeave(null)}
    />
  );
}
