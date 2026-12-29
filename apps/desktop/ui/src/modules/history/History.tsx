import { useCallback, useEffect, useState } from "react";
import { Banner, ChangeTable, DataTable, FoundLine, ItemTable, ListScreen, Pager, PanelSection, PanelValue, RecordLinks, SidePanel, Button, formatDateTime, plural, dmy, todayIso } from "@retail/ui-kit";
import { api, RequestError, type HistoryCard, type HistoryList, type HistoryRow } from "../../api/client";
import { useLink } from "../../api/link";
import { useFilters } from "../../app/filters";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useAnswered, useListState } from "../../app/listState";
import { tr } from "../../i18n";
import { PrintExport, listForm } from "../print/PrintExport";
import { HISTORY_FORMS, HISTORY_SHOW_FORMS, NO_HISTORY_FILTERS, amountText, confirmText, deviceFacts, historyFilters, historyQuery, itemLines, itemsMore, linkHref, operationFacts, personFacts, relatedSub, userText, type CardFact, type HistoryPart } from "./model";

/** Строк в файле «Поделиться»: больше — отдельными периодами. */
const FILE_ROWS = 5000;
const FILE_PAGE = 1000;

/**
 * «История» раздела (ADR-0135): кто, что и когда сделал. Записи отдаёт сервер страницами, новые — сверху; без права
 * «действия всех сотрудников» — только свои. Нажатие открывает карточку операции сбоку.
 */
export function History({ session, part, title, storeName, onLock }: { session: string; part: HistoryPart; title: string; storeName: string; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const { filters, setFilters, clearFilters, search, setSearch } = useListState(`history.${part}`, NO_HISTORY_FILTERS);
  const [page, setPage] = useState(0);
  const [list, setList] = useState<HistoryList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [file, setFile] = useState<HistoryRow[] | null>(null);
  const { stale, answered } = useAnswered(filters, search);
  const failed = useCallback(
    (e: unknown) => {
      if (e instanceof RequestError && e.status === 401) onLock(null);
      else setError(e instanceof RequestError ? e.message : tr("history.load_failed"));
    },
    [onLock],
  );

  const known: ListColumn<HistoryRow>[] = [
    { key: "at", title: tr("common.date_time"), plain: true, width: 104, text: (r) => formatDateTime(r.at), render: (r) => <Two title={formatDateTime(r.at).split(", ")[0]} sub={formatDateTime(r.at).split(", ")[1]} plain /> },
    { key: "op", title: tr("history.op_type"), width: 140, wrap: true, clamp: false, hideBelow: 760, text: (r) => r.op },
    { key: "title", title: tr("history.op"), flex: true, minWidth: 220, wrap: true, clamp: false, text: (r) => [r.title, r.note].filter(Boolean).join(". "), render: (r) => <Two title={r.title} sub={r.note} /> },
    ...(["sales", "stock", "money"].includes(part) ? [{ key: "sum", title: tr("kit.sum"), width: 112, align: "right" as const, text: (r: HistoryRow) => amountText(r.amount) || "—", cell: (r: HistoryRow) => (r.amount === null ? "" : r.amount / 100) }] : []),
    { key: "section", title: tr("history.section"), width: 134, hideBelow: 960, text: (r) => r.section },
    { key: "user", title: tr("common.employee"), width: 130, hideBelow: 640, wrap: true, text: userText },
    { key: "confirm", off: true, title: tr("history.confirm"), width: 130, text: confirmText },
    { key: "device", off: true, title: tr("history.device"), width: 140, wrap: true, text: (r) => r.device ?? "—" },
  ];
  const { columns, view, saveView, shown, menu, sheet } = useListColumns(`history.${part}`, known, () => setPage(0));
  const perPage = view.perPage;
  useEffect(() => setPage(0), [filters, search]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .operations(session, part, { ...historyQuery(filters, search), limit: perPage, offset: page * perPage })
        .then((r) => {
          if (!live) return;
          setList(r);
          answered();
          setError(null);
        })
        .catch((e: unknown) => live && failed(e));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session, part, filters, search, page, perPage, tick, answered, failed]);

  const bar = useFilters({
    filters,
    setFilters,
    clear: clearFilters,
    none: NO_HISTORY_FILTERS,
    forms: HISTORY_FORMS,
    showForms: HISTORY_SHOW_FORMS,
    count: list && list.total,
    countOf: async (f) => (await api.operations(session, part, { ...historyQuery(f, search), limit: 1 })).total,
    defs: historyFilters(list?.options ?? null),
  });
  const filtered = Boolean(search.trim()) || bar.on;
  const name = tr("history.title", { part: title });
  const total = list?.total ?? 0;
  const subtitle = [`${total} ${plural(total, HISTORY_FORMS)}`, ...bar.chips.map((c) => c.label)].join(" · ");

  const share = async () => {
    try {
      const rows: HistoryRow[] = [];
      while (rows.length < Math.min(total, FILE_ROWS)) {
        const next = await api.operations(session, part, { ...historyQuery(filters, search), limit: FILE_PAGE, offset: rows.length });
        if (!next.rows.length) break;
        rows.push(...next.rows);
      }
      setFile(rows);
    } catch (e) {
      failed(e);
    }
  };

  return (
    <ListScreen
      offline={link.offline}
      lead={list && !list.options.users.length ? tr("history.only_own") : undefined}
      notice={list?.partial ? <Banner kind="info">{tr("history.partial")}</Banner> : null}
      toolbar={{ search, onSearch: setSearch, placeholder: tr("history.search"), ...bar.toolbar, columns: menu, onShare: () => void share() }}
      filters={bar.panel}
      chips={bar.chips}
      found={list && <FoundLine filtered={filtered} count={`${total} ${plural(total, HISTORY_FORMS)}`} rest={[]} selected={null} actions={null} />}
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={list === null}
      stale={stale}
      loadingLabel={tr("history.loading")}
      empty={total === 0}
      filtered={filtered}
      emptyText={tr("history.empty")}
      onClear={() => {
        setSearch("");
        clearFilters();
      }}
      after={
        <>
          {open && <OperationCard key={open} session={session} part={part} id={open} onOpen={setOpen} onError={failed} onClose={() => setOpen(null)} />}
          {file && (
            <PrintExport
              session={session}
              storeName={storeName}
              title={name}
              subtitle={subtitle}
              forms={[
                listForm({
                  title: name,
                  subtitle: file.length < total ? `${subtitle}. ${tr("history.share_limit", { count: file.length })}` : subtitle,
                  selected: false,
                  fileName: tr("history.file", { part: title, today: dmy(todayIso()) }),
                  table: { ...sheet(file), total: shown.map(() => "") },
                }),
              ]}
              onError={setError}
              onClose={() => setFile(null)}
            />
          )}
        </>
      }
    >
      <DataTable
        caption={name}
        columns={columns}
        rows={list?.rows ?? []}
        rowKey={(r) => r.id}
        rowLabel={(r) => r.title}
        order={view.order}
        hidden={view.hidden}
        onReorder={(order) => saveView({ ...view, order })}
        footer={<Pager page={page} pageSize={perPage} total={total} unit={plural(total, HISTORY_FORMS)} onPage={setPage} />}
        rowOpens={() => true}
        onRowClick={(r) => setOpen(r.id)}
      />
    </ListScreen>
  );
}

const Two = ({ title, sub, plain }: { title?: string; sub?: string | null; plain?: boolean }) => (
  <span className="uk-twoline">
    {plain ? title : <b>{title}</b>}
    {sub && <span>{sub}</span>}
  </span>
);

const Values = ({ items }: { items: CardFact[] }) => (
  <>
    {items.map((f, i) => (
      <PanelValue key={`${f.label}${i}`} label={f.label} value={f.value} />
    ))}
  </>
);

/** Карточка операции: состав один у всех разделов; пустые «Содержание», «Товары» и «Другие операции» не показываются. */
function OperationCard({ session, part, id, onOpen, onError, onClose }: { session: string; part: HistoryPart; id: string; onOpen: (id: string) => void; onError: (e: unknown) => void; onClose: () => void }) {
  const [c, setCard] = useState<HistoryCard | null>(null);
  useEffect(() => {
    let live = true;
    api.operation(session, part, id).then(
      (r) => live && setCard(r),
      (e: unknown) => {
        if (!live) return;
        onError(e);
        onClose();
      },
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, part, id]);
  if (!c) return null;
  const href = linkHref(c.link);
  return (
    <SidePanel
      title={c.row.title}
      subtitle={formatDateTime(c.row.at)}
      onClose={onClose}
      cancel={false}
      footer={
        href && (
          <Button variant="primary" onClick={() => (window.location.hash = href)}>
            {tr("history.open")}
          </Button>
        )
      }
    >
      <PanelSection title={tr("history.op")}>
        <Values items={operationFacts(c)} />
      </PanelSection>
      {c.facts.length > 0 && (
        <PanelSection title={tr("history.content")}>
          <Values items={c.facts} />
        </PanelSection>
      )}
      {c.items.length > 0 && (
        <PanelSection title={tr("history.items")}>
          <ItemTable rows={itemLines(c)} more={itemsMore(c)} />
        </PanelSection>
      )}
      <PanelSection title={tr("history.changes")}>
        <ChangeTable rows={c.changes} none={c.no_changes} />
      </PanelSection>
      <PanelSection title={tr("history.who")}>
        <Values items={personFacts(c)} />
      </PanelSection>
      <PanelSection title={tr("history.where")}>
        <Values items={deviceFacts(c)} />
      </PanelSection>
      {c.related.length > 0 && (
        <PanelSection title={tr("history.other", { object: c.object ?? "" })}>
          <RecordLinks rows={c.related.map((r) => ({ key: r.id, title: r.title, sub: relatedSub(r), onOpen: () => onOpen(r.id) }))} />
        </PanelSection>
      )}
    </SidePanel>
  );
}
