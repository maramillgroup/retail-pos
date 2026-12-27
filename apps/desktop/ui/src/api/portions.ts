/** Список, который сервер отдаёт порциями: строки порции и сколько найдено всего. */
export interface Portion {
  rows: { id: string }[];
  count: number;
}

/**
 * Остальные порции длинного списка (замечание 1012): первая уже на экране, `show` получает список по мере загрузки и
 * отвечает, нужен ли он ещё. Пока грузилось, добавился документ — строка могла прийти дважды, повтор отбрасывается.
 */
export async function loadRest<L extends Portion>(first: L, next: (offset: number) => Promise<L>, show: (list: L) => boolean): Promise<L> {
  let all = first;
  let offset = first.rows.length;
  while (offset < all.count) {
    const part = await next(offset);
    if (part.rows.length === 0) break;
    offset += part.rows.length;
    const seen = new Set(all.rows.map((r) => r.id));
    all = { ...part, rows: [...all.rows, ...part.rows.filter((r) => !seen.has(r.id))] };
    if (!show(all)) break;
  }
  return all;
}
