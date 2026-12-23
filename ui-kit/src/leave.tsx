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

export function LeaveGuardHost() {
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (guards.size === 0 || e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]");
      const href = a?.getAttribute("href");
      if (!href || !href.startsWith("#") || href === window.location.hash) return;
      e.preventDefault();
      e.stopPropagation();
      setTo(href);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  if (to === null) return null;
  return (
    <ConfirmDialog
      title={tr("kit.changes_unsaved")}
      text={tr("kit.leave_question")}
      okLabel={tr("kit.leave")}
      pin={false}
      onConfirm={async () => {
        guards.clear();
        setTo(null);
        window.location.hash = to;
      }}
      onClose={() => setTo(null)}
    />
  );
}
