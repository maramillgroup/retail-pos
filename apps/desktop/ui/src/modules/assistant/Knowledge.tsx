import { useEffect, useState } from "react";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  Icon,
  KbArticle,
  KbList as KbRows,
  PageLead,
  PanelCancel,
  PanelRow,
  PickList,
  RichText,
  ScreenLoading,
  SidePanel,
  dmy,
  type IconName,
} from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { api, RequestError, type KbArticle as Article, type KbList } from "../../api/client";
import { CHAT_HASH, KB_HASH, handOver, kbHref, kbSectionHref } from "./links";
import { tr } from "../../i18n";

const ICONS: Record<string, IconName> = { start: "home", sales: "sales", stock: "stock", money: "money", staff: "staff", settings: "settings", kkm: "pos", news: "info" };

/**
 * «Помощник › База знаний» (макеты Knowledge, KnowledgeArticle): разделы → статьи → статья. Статьи программы лежат в
 * ней самой и открываются без связи; магазин может написать свои и изменить готовые (право `ai.kb.edit`).
 */
export function Knowledge({ session, section, article, chat, onLock }: { session: string; section: string | null; article: string | null; chat: boolean; onLock: (reason: string | null) => void }) {
  const [list, setList] = useState<KbList | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [tick, setTick] = useState(0);
  const q = search.trim();
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(
      () =>
        void api
          .kb(session, q)
          .then((l) => {
            if (!live) return;
            setList(l);
            setError(null);
          })
          .catch((e: unknown) => {
            if (!live) return;
            if (e instanceof RequestError && e.status === 401) return onLock(null);
            setError(e instanceof Error ? e.message : tr("assistant.failed"));
          }),
      q ? 200 : 0,
    );
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session, q, tick, onLock]);
  // Открыли статью или раздел — поиск закончен.
  useEffect(() => setSearch(""), [article, section]);
  const chapter = list?.sections.find((s) => s.code === section);
  useCrumbs([{ label: tr("settings.assistant"), href: CHAT_HASH }, { label: tr("assistant.kb"), href: KB_HASH }, { label: chapter?.title ?? "" }], Boolean(section && chapter && !article));

  const rowsOf = (code: string | null) =>
    (list?.articles ?? [])
      .filter((a) => !code || a.section === code)
      .map((a) => ({ key: a.key, icon: "file" as const, title: a.title, sub: a.lead, mark: a.own ? tr("assistant.kb_own") : undefined, href: kbHref(a.key) }));
  return (
    <>
      <PageLead>{tr("assistant.kb_lead")}</PageLead>
      <div className="uk-kb-tools">
        <input type="search" className="uk-input" aria-label={tr("assistant.kb_search")} placeholder={tr("assistant.kb_placeholder")} value={search} onChange={(e) => setSearch(e.target.value)} />
        {list?.can_edit && !article && (
          <Button variant="secondary" onClick={() => setEdit(true)}>
            {tr("assistant.kb_new")}
          </Button>
        )}
      </div>
      {error && <ErrorBanner message={error} onRetry={() => setTick((n) => n + 1)} />}
      {!list ? (
        !error && <ScreenLoading label={tr("assistant.kb_loading")} />
      ) : q ? (
        <KbRows title={tr("assistant.kb_found")} rows={rowsOf(null)} empty={tr("assistant.kb_nothing", { q })} />
      ) : article ? (
        <ArticleView key={article} session={session} id={article} chat={chat} sections={list.sections} onChanged={() => setTick((n) => n + 1)} onLock={onLock} />
      ) : chapter ? (
        <KbRows title={chapter.title} sub={chapter.sub} rows={rowsOf(chapter.code)} />
      ) : (
        <KbRows
          title={tr("assistant.kb_pick")}
          rows={list.sections
            .filter((s) => s.count > 0)
            .map((s) => ({ key: s.code, icon: ICONS[s.code] ?? "folder", title: s.title, sub: s.sub, mark: String(s.count), href: kbSectionHref(s.code) }))}
        />
      )}
      {edit && list && (
        <ArticlePanel
          session={session}
          article={null}
          section={section ?? "start"}
          sections={list.sections}
          onSaved={(a) => {
            setEdit(false);
            setTick((n) => n + 1);
            window.location.hash = kbHref(a.key);
          }}
          onClose={() => setEdit(false)}
        />
      )}
    </>
  );
}

function ArticleView({ session, id, chat, sections, onChanged, onLock }: { session: string; id: string; chat: boolean; sections: KbList["sections"]; onChanged: () => void; onLock: (reason: string | null) => void }) {
  const [a, setA] = useState<Article | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [ask, setAsk] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    api
      .kbArticle(session, id)
      .then((x) => {
        if (!live) return;
        setA(x);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError && e.status === 404 ? tr("assistant.kb_missing") : e instanceof Error ? e.message : tr("assistant.failed"));
      });
    return () => {
      live = false;
    };
  }, [session, id, tick, onLock]);
  useCrumbs(
    [
      { label: tr("settings.assistant"), href: CHAT_HASH },
      { label: tr("assistant.kb"), href: KB_HASH },
      { label: a?.section_title ?? "", href: a ? kbSectionHref(a.section) : undefined },
      { label: a?.title ?? "" },
    ],
    Boolean(a),
  );
  if (error) return <ErrorBanner message={error} onRetry={() => setTick((n) => n + 1)} />;
  if (!a) return <ScreenLoading label={tr("assistant.kb_loading")} />;
  const vote = (helpful: boolean) => {
    const next = a.my_vote === helpful ? null : helpful;
    setA({ ...a, my_vote: next });
    api.voteKbArticle(session, a.key, next).then(() => setTick((n) => n + 1)).catch((e: unknown) => setError(e instanceof Error ? e.message : tr("assistant.failed")));
  };
  return (
    <>
      <KbArticle
        title={a.title}
        meta={[a.updated_at ? tr("assistant.kb_updated", { date: dmy(a.updated_at.slice(0, 10)) }) : "", tr("assistant.kb_minutes", { n: a.minutes }), a.can_edit && a.helpful_yes + a.helpful_no > 0 ? tr("assistant.kb_votes", { yes: a.helpful_yes, no: a.helpful_no }) : ""].filter(Boolean).join(" · ")}
        tools={
          a.can_edit && (
            <span className="uk-kb-art__tools">
              <Button variant="text" onClick={() => setEdit(true)}>
                <Icon name="pencil" size={14} strokeWidth={2} /> {tr("common.edit")}
              </Button>
              {a.own && (
                <Button variant="text" onClick={() => setAsk(true)}>
                  {a.restorable ? tr("assistant.kb_restore") : tr("common.delete")}
                </Button>
              )}
            </span>
          )
        }
        body={
          <>
            <RichText text={a.body_md} />
            {a.video_url && (
              <a href={a.video_url} target="_blank" rel="noreferrer">
                {tr("assistant.kb_video")}
              </a>
            )}
          </>
        }
        foot={
          <>
            <span>{tr("assistant.kb_helped")}</span>
            <Button variant="secondary" aria-pressed={a.my_vote === true} onClick={() => vote(true)}>
              {tr("assistant.yes")}
            </Button>
            <Button variant="secondary" aria-pressed={a.my_vote === false} onClick={() => vote(false)}>
              {tr("assistant.no")}
            </Button>
            {chat && (
              <Button
                variant="text"
                onClick={() => {
                  handOver("chat", tr("assistant.kb_question", { title: a.title }));
                  window.location.hash = CHAT_HASH;
                }}
              >
                {tr("assistant.kb_ask")}
              </Button>
            )}
            {a.next && <a href={kbHref(a.next.key)}>{tr("assistant.kb_next", { title: a.next.title })}</a>}
          </>
        }
      />
      {edit && (
        <ArticlePanel
          session={session}
          article={a}
          section={a.section}
          sections={sections}
          onSaved={(x) => {
            setA(x);
            setEdit(false);
            onChanged();
          }}
          onClose={() => setEdit(false)}
        />
      )}
      {ask && (
        <ConfirmDialog
          title={a.restorable ? tr("assistant.kb_restore_question") : tr("assistant.kb_delete_question")}
          text={a.restorable ? tr("assistant.kb_restore_text") : tr("assistant.kb_delete_text")}
          okLabel={a.restorable ? tr("assistant.kb_restore") : tr("common.delete")}
          pin={false}
          onConfirm={async () => {
            await api.deleteKbArticle(session, a.key);
            setAsk(false);
            onChanged();
            if (a.restorable) setTick((n) => n + 1);
            else window.location.hash = kbSectionHref(a.section);
          }}
          onClose={() => setAsk(false)}
        />
      )}
    </>
  );
}

function ArticlePanel({ session, article, section, sections, onSaved, onClose }: { session: string; article: Article | null; section: string; sections: KbList["sections"]; onSaved: (a: Article) => void; onClose: () => void }) {
  const [input, setInput] = useState({ section, title: article?.title ?? "", body_md: article?.body_md ?? "", video_url: article?.video_url ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.saveKbArticle(session, article?.key ?? null, { ...input, video_url: input.video_url.trim() || null }));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.save_failed"));
      setBusy(false);
    }
  };
  return (
    <SidePanel
      title={article ? tr("assistant.kb_edit") : tr("assistant.kb_new")}
      subtitle={tr("assistant.kb_marks")}
      error={error}
      onClose={onClose}
      footer={
        <>
          <PanelCancel />
          <Button variant="primary" size="lg" disabled={busy || !input.title.trim() || !input.body_md.trim()} onClick={() => void save()}>
            {tr("kit.save")}
          </Button>
        </>
      }
    >
      <PanelRow label={tr("assistant.kb_section")}>
        {() => <PickList label={tr("assistant.kb_section")} value={input.section} options={sections.map((s): [string, string] => [s.code, s.title])} onChange={(v) => setInput({ ...input, section: v })} />}
      </PanelRow>
      <PanelRow label={tr("assistant.kb_title")}>
        {() => <input className="uk-input" aria-label={tr("assistant.kb_title")} maxLength={150} value={input.title} onChange={(e) => setInput({ ...input, title: e.target.value })} />}
      </PanelRow>
      <PanelRow label={tr("assistant.kb_text")}>
        {() => <textarea className="uk-input uk-kb-text" aria-label={tr("assistant.kb_text")} rows={16} value={input.body_md} onChange={(e) => setInput({ ...input, body_md: e.target.value })} />}
      </PanelRow>
      <PanelRow label={tr("assistant.kb_video_url")}>
        {() => <input className="uk-input" aria-label={tr("assistant.kb_video_url")} placeholder="https://" value={input.video_url} onChange={(e) => setInput({ ...input, video_url: e.target.value })} />}
      </PanelRow>
    </SidePanel>
  );
}
