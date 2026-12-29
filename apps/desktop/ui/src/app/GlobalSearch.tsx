import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TopBarSearch, confirmLeave, todayIso, type SearchSection } from "@retail/ui-kit";
import { RequestError, api, isLocalServer, type Me, type SearchResult } from "../api/client";
import { tr } from "../i18n";
import { KINDS, stockHref } from "../modules/stock/kinds";
import { showNotice } from "./notice";
import { prefs } from "./prefs";
import { findPages, keepsRecent, pagesOf, resultSections } from "./searchModel";

/**
 * Общий поиск в верхней полосе (ТЗ §9.10, замечание 423; ADR-0056) — на всех экранах, кроме кассы; Ctrl K / ⌘K.
 * Данные ищет сервер по правам роли, разделы и настройки — по меню, которое он прислал. Пустое поле — последние
 * запросы и быстрые действия; штрихкод открывает карточку сразу.
 */
export function GlobalSearch({ session, me, onOpen, onLock }: { session: string; me: Me; onOpen: () => void; onLock: (reason: string | null) => void }) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  /** Ответ и запрос, на который он пришёл. */
  const [answer, setAnswer] = useState<{ q: string; result: SearchResult | null; error?: string } | null>(null);
  const q = value.trim();
  const short = q.length < 2 && !/^\d$/.test(q);
  const lock = useRef(onLock);
  lock.current = onLock;

  const show = useCallback(() => {
    onOpen();
    setOpen(true);
  }, [onOpen]);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // По клавише, а не по букве: так же и в русской раскладке.
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.code !== "KeyK") return;
      e.preventDefault();
      // Открыто окно или панель с вводом — поиск под ними не открывается.
      if (!document.querySelector('[aria-modal="true"]')) show();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [show]);

  useEffect(() => {
    if (!open || short) return;
    let live = true;
    const t = window.setTimeout(() => {
      api
        .search(session, q)
        .then((result) => live && setAnswer({ q, result }))
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return lock.current(null);
          setAnswer({ q, result: null, error: e instanceof RequestError ? e.message : tr("search.failed") });
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [open, short, q, session]);

  const done = useCallback(() => {
    if (keepsRecent(q)) prefs.saveRecentSearch(q);
    setValue("");
    setAnswer(null);
    setOpen(false);
  }, [q]);

  const create = useCallback(
    (kind: "receipts" | "writeoffs") => {
      setOpen(false);
      confirmLeave(() => {
        void api
          .createDocument(session, kind, { version: null, doc_date: todayIso(), supplier_id: null, supplier_doc_no: null, supplier_doc_date: null, reason_id: null, comment: null, lines: [] })
          .then((d) => {
            window.location.hash = stockHref(kind, d.id);
          })
          .catch((e: unknown) => {
            if (e instanceof RequestError && e.status === 401) lock.current(null);
            else showNotice(e instanceof RequestError ? e.message : tr("common.save_failed"));
          });
      });
    },
    [session],
  );

  const ready = !short && answer?.q === q;
  // «Проверка программы» есть у владельца и только с сервером разработки (замечание 1316).
  const [tests, setTests] = useState(false);
  useEffect(() => {
    if (open && me.is_owner && isLocalServer()) api.offlineTest().then((t) => setTests(t.available), () => undefined);
  }, [open, me.is_owner]);
  const pages = useMemo(() => pagesOf(me, false, tests), [me, tests]);
  const sections = useMemo((): SearchSection[] => {
    if (!open) return [];
    if (!q) {
      const recent = prefs.recentSearches();
      const can = (p: string) => me.permissions.includes(p);
      const actions = [
        ...(me.menu.some((m) => m.section === "pos") ? [{ key: "sale", icon: "pos" as const, title: tr("common.sale"), href: "#/pos", onPick: close }] : []),
        ...(["receipts", "writeoffs"] as const).filter((k) => can(KINDS[k].draft)).map((k) => ({ key: k, icon: "plus" as const, title: KINDS[k].newLabel, onPick: () => create(k) })),
      ];
      return [
        ...(recent.length ? [{ key: "recent", title: tr("search.recent"), rows: recent.map((r) => ({ key: r, icon: "search" as const, title: r, onPick: () => setValue(r) })) }] : []),
        ...(actions.length ? [{ key: "actions", title: tr("search.actions"), rows: actions }] : []),
      ];
    }
    const found = ready && answer?.result ? resultSections(answer.result) : [];
    // Штрихкод открывается сам — разделы рядом не нужны.
    const all = answer?.result?.open && ready ? found : [...found, ...findPages(pages, q)];
    return all.map((s) => ({ ...s, rows: s.rows.map((r) => ({ ...r, onPick: done })), more: s.more?.map((m) => ({ ...m, onPick: done })) }));
  }, [open, q, ready, answer, pages, me, close, create, done]);

  let note: string | null = null;
  if (q && short) note = tr("search.short");
  else if (q && !ready) note = tr("pos.searching");
  else if (q && answer?.error) note = answer.error;
  else if (q && sections.length === 0) note = tr("search.nothing", { q });

  return (
    <TopBarSearch
      value={value}
      onChange={setValue}
      open={open}
      onOpen={show}
      onClose={close}
      sections={sections}
      note={note}
      ready={ready}
      pickFirst={ready && answer?.result?.open}
    />
  );
}
