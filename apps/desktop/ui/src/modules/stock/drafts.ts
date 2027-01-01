import { useEffect, useRef } from "react";
import { api, RequestError, type DocKind, type DocumentView } from "../../api/client";
import { replaceHash } from "../../app/nav";
import { showNotice } from "../../app/notice";
import { tr } from "../../i18n";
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

/** Экраны телефона поверх документа: общий поиск и сканер. Закрыли их — снова документ. */
const OVER = /^#\/(search|scan)(\?|$)/;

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
      const drop = () => {
        const p = api.dropEmptyDraft(session, kind, id).catch(() => undefined);
        dropping.add(p);
        void p.finally(() => dropping.delete(p));
      };
      if (!OVER.test(window.location.hash)) return drop();
      // Открыли поиск: решает следующий экран. Вернулись в документ — черновик ещё нужен.
      const next = () => {
        if (OVER.test(window.location.hash)) return;
        window.removeEventListener("hashchange", next, true);
        if (!window.location.hash.startsWith(stockHref(kind, id))) drop();
      };
      // `true` — раньше экрана, который откроется: список должен дождаться удаления.
      window.addEventListener("hashchange", next, true);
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

const FOLLOW_MS = 5000;
const mark = (d: DocumentView) => JSON.stringify([d.version, d.status, d.editable, d.others]);

/**
 * Черновик открыт, и его сейчас не правят: изменённое на других устройствах показывается само (ADR-0137). Документ
 * удалили там — список с сообщением.
 */
export function useFollow(session: string, kind: DocKind, doc: DocumentView | null, quiet: boolean, onChange: (d: DocumentView) => void) {
  const seen = useRef(doc);
  seen.current = doc;
  const change = useRef(onChange);
  change.current = onChange;
  const id = doc?.status === "draft" ? doc.id : null;
  useEffect(() => {
    if (!id || !quiet) return;
    let alive = true;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      api.document(session, id, true).then(
        (d) => {
          if (alive && seen.current && mark(d) !== mark(seen.current)) change.current(d);
        },
        (e: unknown) => {
          if (!alive || deleted.has(id) || !(e instanceof RequestError) || e.status !== 404) return;
          replaceHash(stockHref(kind));
          showNotice(tr("doc.deleted_elsewhere"));
        },
      );
    }, FOLLOW_MS);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [session, kind, id, quiet]);
}
