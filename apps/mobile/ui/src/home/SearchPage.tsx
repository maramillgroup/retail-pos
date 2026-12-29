import { useEffect, useMemo, useState } from "react";
import { Icon } from "@retail/ui-kit";
import { api, type SearchResult } from "@desktop/api/client";
import { prefs } from "@desktop/app/prefs";
import { findPages, keepsRecent, pagesOf, resultSections } from "@desktop/app/searchModel";
import { failText, useEnv } from "../app/env";
import { go, goBack } from "../app/nav";
import { tr } from "../i18n";
import { Block, Empty, Failed, IconBtn, Line } from "../ui/parts";
import { Row } from "../ui/Row";

/** Общий поиск: товары, чеки, документы, покупатели, разделы и настройки — что доступно роли. */
export function SearchPage({ q: q0 }: { q: string }) {
  const env = useEnv();
  const [value, setValue] = useState(q0);
  const [answer, setAnswer] = useState<{ q: string; result: SearchResult | null; error: string | null } | null>(null);
  const q = value.trim();
  const short = q.length < 2 && !/^\d$/.test(q);
  useEffect(() => {
    if (short) return;
    let live = true;
    const t = window.setTimeout(() => {
      api.search(env.session, q).then(
        (result) => live && setAnswer({ q, result, error: null }),
        (e: unknown) => live && setAnswer({ q, result: null, error: failText(env, e, tr("search.failed")) }),
      );
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [q, short, env]);
  const pages = useMemo(() => pagesOf(env.me, true), [env.me]);
  const ready = !short && answer?.q === q;
  const sections = short ? [] : [...(ready && answer.result ? resultSections(answer.result) : []), ...findPages(pages, q)];
  const open = (href?: string) => {
    if (!href) return;
    if (keepsRecent(q)) prefs.saveRecentSearch(q);
    // «Назад» из найденного возвращает к тому же запросу.
    window.history.replaceState(window.history.state, "", `#/search?q=${encodeURIComponent(q)}`);
    go(href);
  };
  return (
    <>
      <header className="m-head">
        <IconBtn icon="back" label={tr("kit.back")} onClick={() => goBack("#/")} />
        <label className="m-search">
          <Icon name="search" size={20} />
          <input type="search" data-keyboard autoFocus={!q0} aria-label={tr("kit.search")} placeholder={tr("m.search_hint")} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => go("#/scan")} />
      </header>
      <div className="m-scroll">
        {ready && answer.error && <Failed text={answer.error} />}
        {short && prefs.recentSearches().length > 0 && (
          <Block title={tr("m.recent")}>
            {prefs.recentSearches().map((r) => (
              <Line key={r} icon="search" title={r} onClick={() => setValue(r)} />
            ))}
          </Block>
        )}
        {short && <Empty icon="search" title={tr("m.search_start")} />}
        {sections.map((s) => (
          <Block key={s.key} title={s.title}>
            <div className="m-bleed">
              {s.rows.map((r) => (
                <Row key={r.key} row={{ title: r.title, sub: r.sub, value: r.side, icon: r.icon, tag: r.pill ? { text: r.pill.text, tone: r.pill.kind } : undefined }} onOpen={() => open(r.href)} />
              ))}
            </div>
            {s.more?.map((m) => (
              <button key={m.key} type="button" className="m-link" onClick={() => open(m.href)}>
                {m.label}
              </button>
            ))}
          </Block>
        ))}
        {ready && !answer.error && sections.length === 0 && <Empty icon="search" title={tr("kit.nothing_found")} text={tr("search.nothing", { q })} />}
      </div>
    </>
  );
}
