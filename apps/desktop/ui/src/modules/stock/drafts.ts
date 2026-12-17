import { useEffect, useRef } from "react";
import { api, type DocKind } from "../../api/client";

/**
 * Пустой черновик (без строк) удаляется сам, когда с него уходят (ADR-0031 п. 6) — одинаково для всех документов:
 * «Уценить», «+ Новый…», ушли не добавив товар — пустые черновики не копятся в списке.
 */
export function useDropEmptyDraft(session: string, kind: DocKind, id: string, empty: boolean) {
  const latest = useRef(empty);
  latest.current = empty;
  useEffect(
    () => () => {
      if (latest.current) void api.deleteDocument(session, kind, id).catch(() => undefined);
    },
    [session, kind, id],
  );
}

/**
 * Открытый черновик сотрудника этого вида документа (самый свежий) — туда добавляется товар (ADR-0031 п. 6).
 * Документ с отменённым проведением — не «открытый черновик»: это проведённый раньше документ, его правят отдельно.
 */
export async function openDraftOf(session: string, kind: DocKind, authorId: string): Promise<string | null> {
  const list = await api.documents(session, kind, { status: "draft", author_id: authorId });
  for (const row of list.rows.slice(0, 5)) {
    const d = await api.document(session, row.id);
    if (!d.posted_at && !d.unposted_at) return row.id;
  }
  return null;
}
