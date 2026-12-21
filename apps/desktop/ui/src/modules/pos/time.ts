/**
 * Время в кассе: «22:13» — сегодня; не сегодня — с датой, «20.12 22:13»: смена через полночь не путает
 * вчерашнее с сегодняшним (замечание 361).
 */
export function hhmm(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  const time = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return d.toDateString() === now.toDateString() ? time : `${p(d.getDate())}.${p(d.getMonth() + 1)} ${time}`;
}
