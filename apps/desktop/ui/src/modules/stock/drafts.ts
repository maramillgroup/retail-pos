import { useEffect, useRef } from "react";
import { api, type DocKind } from "../../api/client";
import { stockHref } from "./kinds";

/** Черновики, которые уже удаляет кнопка: уход с их экрана не удаляет второй раз (замечание 1011). */
const deleted = new Set<string>();

/** Удалить черновик по нажатию. Не удалился — уход с пустого черновика снова попробует. */
export async function deleteDraft(session: string, kind: DocKind, id: string): Promise<void> {
  deleted.add(id);
  try {
    await api.deleteDocument(session, kind, id);
  } catch (e) {
    deleted.delete(id);
    throw e;
  }
}

/**
 * Пустой черновик (без строк) удаляется сам, когда с него уходят (ADR-0031 п. 6) — одинаково для всех документов:
 * «Переоценить», «+ Новый…», ушли не добавив товар — пустые черновики не копятся в списке.
 */
export function useDropEmptyDraft(session: string, kind: DocKind, id: string, empty: boolean | (() => boolean)) {
  const latest = useRef(empty);
  latest.current = empty;
  useEffect(
    () => () => {
      // Функция — проверка в момент ухода (загрузка из Excel только что добавила строки, а экран не перерисовался).
      if (!(typeof latest.current === "function" ? latest.current() : latest.current)) return;
      if (deleted.has(id)) return;
      // Со своего же экрана на свой: приёмка → «Загрузить из Excel» и обратно — черновик ещё нужен (замечание 1149).
      if (window.location.hash.startsWith(stockHref(kind, id))) return;
      const p = api.deleteDocument(session, kind, id).catch(() => undefined);
      dropping.add(p);
      void p.finally(() => dropping.delete(p));
    },
    [session, kind, id],
  );
}

/** Удаления пустых черновиков в пути. */
const dropping = new Set<Promise<unknown>>();

/** Список ждёт удаления пустого черновика, чтобы тот не мелькнул в нём (замечание 35 к b1.2). */
export async function whenDraftsDropped(): Promise<void> {
  await Promise.all([...dropping]);
}

/**
 * Открытый черновик сотрудника этого вида документа (самый свежий) — туда добавляется товар (ADR-0031 п. 6).
 * Документ с отменённым проведением — не «открытый черновик»: это проведённый раньше документ, его правят отдельно.
 * Пустой черновик, с которого только что ушли, уже удаляется: сначала ждём этого, иначе откроется удалённый.
 */
export async function openDraftOf(session: string, kind: DocKind, authorId: string): Promise<string | null> {
  await whenDraftsDropped();
  const list = await api.documents(session, kind, { status: "draft", author_id: authorId });
  for (const row of list.rows.slice(0, 5)) {
    const d = await api.document(session, row.id);
    if (!d.posted_at && !d.unposted_at) return row.id;
  }
  return null;
}
