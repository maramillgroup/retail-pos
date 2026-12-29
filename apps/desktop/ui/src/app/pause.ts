import { useCallback, useEffect, useState } from "react";

/** «4:32» — сколько осталось. */
export function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Пауза после неверных PIN-кодов: своя у каждого сотрудника, остальные входят как обычно. Сколько ждать, сообщает
 * сервер (`retry_after`), здесь — только обратный отсчёт.
 */
export function usePause(who: string | null): { left: number; start: (seconds: number) => void } {
  const [until, setUntil] = useState<Record<string, number>>({});
  const [now, setNow] = useState(Date.now);
  const end = who === null ? 0 : (until[who] ?? 0);
  const left = Math.max(0, Math.ceil((end - now) / 1000));
  const waits = left > 0;
  useEffect(() => {
    if (!waits) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [waits]);
  const start = useCallback(
    (seconds: number) => {
      if (who === null) return;
      setNow(Date.now());
      setUntil((u) => ({ ...u, [who]: Date.now() + seconds * 1000 }));
    },
    [who],
  );
  // Выбрали другого и вернулись: отсчёт идёт от текущего времени.
  useEffect(() => setNow(Date.now()), [who]);
  return { left, start };
}
