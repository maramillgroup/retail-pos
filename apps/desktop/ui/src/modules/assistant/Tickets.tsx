import { useCallback, useEffect, useState } from "react";
import {
  Composer,
  DataTable,
  DocSection,
  ErrorBanner,
  FoundLine,
  ListScreen,
  Pager,
  PlusButton,
  RemovableNote,
  ScreenLoading,
  Segmented,
  SidePanel,
  StatusPill,
  TicketMessage,
  formatDateTime,
  plural,
  sortRows,
  usePhone,
} from "@retail/ui-kit";
import { api, RequestError, type Me, type TicketList, type TicketRow, type TicketView } from "../../api/client";
import { noText } from "../../app/docNumber";
import { useCrumbs } from "../../app/crumbs";
import { useLink } from "../../api/link";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useAnswered, useListState } from "../../app/listState";
import { useFilters, type Option } from "../../app/filters";
import { replaceHash } from "../../app/nav";
import { detectPlatform } from "../../app/prefs";
import { useAttachments, useFileTiles } from "./attach";
import { messageTime, useViewer } from "./Chat";
import { CHAT_HASH, TICKETS_HASH, takeHanded, ticketHref } from "./links";
import { tr, trForms } from "../../i18n";

interface Filters {
  kind: string;
  status: string;
  author: string;
}

const LIST = "assistant.tickets";
const NONE: Filters = { kind: "", status: "", author: "" };
const toQuery = (f: Filters, q: string) => ({ kind: f.kind || null, status: f.status || null, author_id: f.author || null, q: q.trim() || null });
type Kind = "question" | "bug" | "idea";
const KINDS: [Kind, string][] = [
  ["question", tr("assistant.kind_question")],
  ["bug", tr("assistant.kind_bug")],
  ["idea", tr("assistant.kind_idea")],
];
const STATUSES: [string, string][] = [
  ["new", tr("assistant.status_new")],
  ["in_progress", tr("assistant.status_in_progress")],
  ["planned", tr("assistant.status_planned")],
  ["resolved", tr("assistant.status_resolved")],
];
const PILL: Record<string, "ok" | "warn" | "mute" | "info"> = { new: "warn", in_progress: "info", planned: "mute", resolved: "ok" };
const FORMS: [string, string, string] = trForms("assistant.ticket_forms");
const name = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;

function Status({ row }: { row: TicketRow }) {
  return <StatusPill kind={PILL[row.status] ?? "mute"}>{name(STATUSES, row.status)}</StatusPill>;
}

/**
 * «Помощник › Обращения» (макет Tickets): вопросы, ошибки и предложения разработчику программы. Ответ поддержки
 * приходит сюда и в уведомления. Свои обращения видит каждый, чужие — с правом роли.
 */
export function Tickets({ session, me, id, onLock }: { session: string; me: Me; id: string | null; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const { filters, setFilters, clearFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, NONE);
  const [page, setPage] = useState(0);
  const [list, setList] = useState<TicketList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // Из чата («Связаться с поддержкой») форма открывается сразу, с перепиской.
  const [fresh, setFresh] = useState<string | null>(() => takeHanded("ticket"));
  const { stale, answered } = useAnswered(filters, search);
  useEffect(() => {
    setPage(0);
  }, [filters, search]);
  useEffect(() => {
    let live = true;
    const load = () =>
      void api
        .tickets(session, toQuery(filters, search))
        .then((r) => {
          if (!live) return;
          setList(r);
          answered();
          setError(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return onLock(null);
          setError(e instanceof Error ? e.message : tr("assistant.failed"));
        });
    const t = window.setTimeout(load, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session, filters, search, tick, onLock, answered]);
  const known: ListColumn<TicketRow>[] = [
    { key: "no", title: "№", sortValue: (r) => r.number, text: (r) => noText(r.number), render: (r) => <b>{noText(r.number)}</b> },
    { key: "subject", title: tr("assistant.subject"), wrap: true, sortValue: (r) => r.subject, text: (r) => r.subject },
    { key: "kind", title: tr("common.kind"), hideBelow: 640, text: (r) => name(KINDS, r.kind) },
    { key: "author", title: tr("pages.author"), hideBelow: 760, sortValue: (r) => r.author, text: (r) => r.author },
    {
      key: "status",
      title: tr("assistant.status"),
      text: (r) => name(STATUSES, r.status),
      render: (r) => (
        <span className="uk-nt-cell">
          <Status row={r} />
          {r.answered && <small>{tr("assistant.answered")}</small>}
        </span>
      ),
    },
    { key: "at", title: tr("assistant.updated"), hideBelow: 520, sortValue: (r) => r.updated_at, text: (r) => formatDateTime(r.updated_at), render: (r) => messageTime(r.updated_at) },
  ];
  const { columns, view, saveView, menu } = useListColumns(LIST, known, () => setPage(0));
  const rows = sortRows(list?.rows ?? [], columns, sort);
  const bar = useFilters<Filters>({
    filters,
    setFilters,
    clear: clearFilters,
    none: NONE,
    forms: FORMS,
    count: list && rows.length,
    countOf: async (f) => (await api.tickets(session, toQuery(f, search))).rows.length,
    defs: [
      { key: "status", label: tr("assistant.status"), at: "status", type: "many", options: STATUSES },
      { key: "kind", label: tr("common.kind"), at: "kind", type: "many", options: KINDS },
      ...(list?.all ? [{ key: "author" as const, label: tr("pages.author"), at: "who" as const, type: "many" as const, options: list.authors.map((a): Option => [a.id, a.name]) }] : []),
    ],
  });
  const filtered = Boolean(search.trim()) || bar.on;
  const form = fresh !== null && (
    <NewTicketPanel
      session={session}
      me={me}
      start={fresh}
      onSent={(t) => {
        setFresh(null);
        setTick((n) => n + 1);
        window.location.hash = ticketHref(t.row.id);
      }}
      onClose={() => setFresh(null)}
    />
  );
  if (id)
    return (
      <>
        <Ticket key={id} session={session} id={id} onLock={onLock} />
        {form}
      </>
    );
  return (
    <ListScreen
      offline={link.offline}
      lead={tr("assistant.tickets_lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("assistant.tickets_search"),
        ...bar.toolbar,
        columns: menu,
        plus: <PlusButton label={tr("assistant.new_ticket")} items={[{ label: tr("assistant.new_ticket"), onClick: () => setFresh("") }]} />,
      }}
      filters={bar.panel}
      chips={bar.chips}
      found={list && <FoundLine filtered={filtered} count={`${rows.length} ${plural(rows.length, FORMS)}`} rest={[]} selected={null} />}
      error={error}
      onRetry={() => setTick((n) => n + 1)}
      loading={list === null}
      stale={stale}
      loadingLabel={tr("assistant.tickets_loading")}
      empty={rows.length === 0}
      filtered={filtered}
      emptyText={tr("assistant.no_tickets")}
      onClear={() => {
        setSearch("");
        clearFilters();
      }}
      after={form}
    >
      <DataTable
        caption={tr("assistant.tickets")}
        columns={columns}
        rows={rows.slice(page * view.perPage, (page + 1) * view.perPage)}
        rowKey={(r) => r.id}
        rowLabel={(r) => `№ ${noText(r.number)} · ${r.subject}`}
        order={view.order}
        hidden={view.hidden}
        sort={sort}
        onSortChange={(n) => {
          setSort(n);
          setPage(0);
        }}
        onReorder={(order) => saveView({ ...view, order })}
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, FORMS)} onPage={setPage} />}
        onRowClick={(r) => {
          window.location.hash = ticketHref(r.id);
        }}
      />
    </ListScreen>
  );
}

function Ticket({ session, id, onLock }: { session: string; id: string; onLock: (reason: string | null) => void }) {
  const [t, setT] = useState<TicketView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const files = useAttachments(session, setError);
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof RequestError && e.status === 401) return onLock(null);
      if (e instanceof RequestError && e.status === 404) return replaceHash(TICKETS_HASH);
      setError(e instanceof Error ? e.message : tr("assistant.failed"));
    },
    [onLock],
  );
  // Ответ поддержки приходит сам — открытая переписка обновляется.
  useEffect(() => {
    let live = true;
    const load = () => void api.ticket(session, id).then((x) => live && setT(x)).catch((e: unknown) => live && fail(e));
    load();
    const timer = window.setInterval(load, 15_000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [session, id, fail]);
  useCrumbs([{ label: tr("settings.assistant"), href: CHAT_HASH }, { label: tr("assistant.tickets"), href: TICKETS_HASH }, { label: t ? `№ ${noText(t.row.number)}` : "" }]);
  if (!t) return error ? <ErrorBanner message={error} /> : <ScreenLoading label={tr("assistant.tickets_loading")} />;
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      setT(await api.replyTicket(session, id, { body: text.trim(), files: files.files.map((f) => f.id) }));
      setText("");
      files.clear();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <DocSection title={`№ ${noText(t.row.number)} · ${t.row.subject}`} label={tr("assistant.ticket")} tools={<Status row={t.row} />}>
      <div className="uk-ticket-box">
        <small>{[name(KINDS, t.row.kind), t.row.author, ...t.device_info].join(" · ")}</small>
        {t.messages.map((m) => (
          <Said key={m.id} session={session} message={m} onError={fail} />
        ))}
        {error && <ErrorBanner message={error} />}
        <Composer
          label={tr("assistant.reply")}
          placeholder={tr("assistant.reply_placeholder")}
          value={text}
          onChange={setText}
          onSend={() => void send()}
          sendLabel={tr("kit.send")}
          files={files.tiles}
          onFiles={files.add}
          onRemoveFile={files.remove}
          accept="application/pdf"
          busy={busy}
          canSend={(text.trim() !== "" || files.files.length > 0) && !files.loading}
          hint={files.loading ? tr("assistant.file_loading") : undefined}
        />
      </div>
    </DocSection>
  );
}

function Said({ session, message: m, onError }: { session: string; message: TicketView["messages"][number]; onError: (e: unknown) => void }) {
  const tiles = useFileTiles(session, m.files);
  const viewer = useViewer(session, m.files, tiles, onError);
  const support = m.author === "support";
  return (
    <>
      <TicketMessage
        mine={!support}
        who={`${support ? tr("assistant.support") : m.name} · ${messageTime(m.at)}`}
        text={m.body}
        note={m.status ? tr("assistant.status_set", { status: name(STATUSES, m.status) }) : undefined}
        files={tiles}
        onOpen={viewer.open}
      />
      {viewer.box}
    </>
  );
}

/** Экран, с которого пришли в обращения, — для «Технических данных»: предыдущий раздел, без номеров и имён. */
let cameFrom = "";
export const rememberScreen = (crumbs: string) => {
  cameFrom = crumbs;
};

function NewTicketPanel({ session, me, start, onSent, onClose }: { session: string; me: Me; start: string; onSent: (t: TicketView) => void; onClose: () => void }) {
  const [kind, setKind] = useState<Kind>("question");
  const [text, setText] = useState(start);
  const [tech, setTech] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const files = useAttachments(session, setError);
  const phone = usePhone() !== null;
  const platform = phone ? (/iPhone|iPad/.test(navigator.userAgent) ? "iPhone" : "Android") : detectPlatform(navigator.userAgent) === "macos" ? "macOS" : "Windows";
  const screen = cameFrom || tr("assistant.tickets");
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      onSent(
        await api.newTicket(session, {
          kind,
          body: text.trim(),
          files: files.files.map((f) => f.id),
          app_version: tech ? __APP_VERSION__ : null,
          screen: tech ? screen : null,
          platform: tech ? `${platform} · ${me.role_name}` : null,
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("assistant.failed"));
      setBusy(false);
    }
  };
  return (
    <SidePanel title={tr("assistant.new_ticket")} subtitle={tr("assistant.new_ticket_sub")} error={error} dirty={text.trim() !== "" || files.files.length > 0} onClose={onClose}>
      <div className="uk-ticket-box">
        <Segmented label={tr("assistant.ticket_kind")} value={kind} options={KINDS} onChange={setKind} />
        <Composer
          label={tr("assistant.description")}
          placeholder={kind === "bug" ? tr("assistant.describe_bug") : kind === "idea" ? tr("assistant.describe_idea") : tr("assistant.describe_question")}
          value={text}
          onChange={setText}
          onSend={() => void send()}
          sendLabel={tr("kit.send")}
          files={files.tiles}
          onFiles={files.add}
          onRemoveFile={files.remove}
          accept="application/pdf"
          busy={busy}
          canSend={text.trim() !== "" && !files.loading}
          rows={6}
          hint={files.loading ? tr("assistant.file_loading") : phone ? undefined : tr("assistant.drop_files")}
        >
          {tech && (
            <RemovableNote label={tr("assistant.no_tech")} onRemove={() => setTech(false)}>
              {tr("assistant.tech", { screen, version: __APP_VERSION__, platform, role: me.role_name })}
            </RemovableNote>
          )}
        </Composer>
        <small>{tr("assistant.ticket_note")}</small>
      </div>
    </SidePanel>
  );
}
