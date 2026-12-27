import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatDateTime,
  formatDate,
  SelectBox,
  Button,
  DataTable,
  dmy,
  DOC_STATUS,
  DocStatus,
  FilterField,
  FilterPanel,
  formatMoney,
  formatPercentBp,
  localDay,
  FoundLine,
  Pager,
  parseDmy,
  periodError,
  PeriodField,
  plural,
  PlusButton,
  todayIso,
  sortRows,
  ListScreen,
  filtersDiffer,
} from "@retail/ui-kit";
import { useLink } from "../../../api/link";
import { loadRest } from "../../../api/portions";
import { api, type DocumentFilter, type DocumentList, type DocumentSummary, type SupplierView } from "../../../api/client";
import { whenDraftsDropped } from "../drafts";
import { useListState } from "../../../app/listState";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, docNo, numSuffix, hashParam, itemNames, namesCell, stockHref, type Units, unitsText, docQtyText, docListTotals } from "../kinds";
import { listTotals, useServerTotals } from "../totals";
import { chatHref } from "../../assistant/links";
import { labelsOfDocs } from "../../print/model";
import { PrintExport, listForm } from "../../print/PrintExport";
import { tr } from "../../../i18n";

/**
 * Список приходов (макет ReceiptList, ТЗ 9.4): строка инструментов, панель фильтров, таблетки, «Найдено ·
 * итоги» и «Выбрано», таблица (вся строка — ссылка), ⚙ столбцы, «Поделиться», «+ Новый приход».
 * Фильтры и итоги считает сервер; по умолчанию — текущий месяц.
 */

const INFO = KINDS.receipts;
const LIST = "receipts";
const FORMS: [string, string, string] = INFO.forms;

interface Filters {
  from: string;
  to: string;
  supplier: string;
  status: string;
  labels: string;
  source: string;
  author: string;
}

const EMPTY: Filters = { from: "", to: "", supplier: "", status: "", labels: "", source: "", author: "" };

/** Период по умолчанию — текущий месяц: с 1-го числа по сегодня. */
export function defaultFilters(today: string): Filters {
  return { ...EMPTY, from: `${today.slice(0, 8)}01`, to: today };
}

const STATUSES: [string, string][] = [
  ["draft", tr("kit.draft")],
  ["posted", DOC_STATUS.posted],
];
const LABELS: [string, string][] = [
  ["printed", tr("pages.printed")],
  ["not_printed", tr("pages.not_printed")],
];
const SOURCES: [string, string][] = [
  ["manual", tr("pages.manual")],
  ["excel", tr("common.from_excel")],
  ["photo_ai", tr("pages.from_photo")],
];
const MONTHS = [tr("kit.month_1_cap"), tr("kit.month_2_cap"), tr("kit.month_3_cap"), tr("kit.month_4_cap"), tr("kit.month_5_cap"), tr("kit.month_6_cap"), tr("kit.month_7_cap"), tr("kit.month_8_cap"), tr("kit.month_9_cap"), tr("kit.month_10_cap"), tr("kit.month_11_cap"), tr("kit.month_12_cap")];

// Даты «дд.мм.гггг» — общие из ui-kit (замечание 27 к b1.2: один разбор во всех полях).
export { dmy, parseDmy } from "@retail/ui-kit";

/** Таблетка периода: целый месяц (или месяц по сегодня) — «Ноябрь 2026», иначе даты. */
export function periodLabel(from: string, to: string, today: string): string {
  if (from && to && from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01")) {
    const [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (Number(to.slice(8, 10)) === last || to === today) return `${MONTHS[m - 1]} ${y}`;
  }
  // Один день («Вчера», «Сегодня») — одной датой (замечание 27).
  if (from && to && from === to) return dmy(from);
  if (from && to) return `${dmy(from)} – ${dmy(to)}`;
  return from ? tr("common.since", { startedAt: dmy(from) }) : tr("pages.until", { to: dmy(to) });
}

/** Период на печати — всегда датами: «Период: 01.12.2026–18.12.2026» (замечание 120 к b1.6). */
export function printPeriod(on: boolean, from: string, to: string): string {
  if (!on || (!from && !to)) return tr("pages.for_all_time");
  if (from && to) return tr("pages.period_range", { from: dmy(from), to: dmy(to) });
  return from ? tr("pages.period_from", { from: dmy(from) }) : tr("pages.period_to", { to: dmy(to) });
}

/** «20.11, 11:40» — дата и время создания в часовом поясе компьютера. */
/** Дата и время — один формат во всей программе: «17.12.2026, 14:45» (замечание 2 к b1.4). */
export function shortDateTime(iso: string): string {
  return formatDateTime(iso);
}

function toQuery(f: Filters, q: string): Partial<DocumentFilter> {
  return {
    from: f.from || null,
    to: f.to || null,
    supplier_id: f.supplier || null,
    status: f.status || null,
    labels: f.labels || null,
    source: f.source || null,
    author_id: f.author || null,
    q: q.trim() || null,
  };
}

export function ReceiptList({ env }: { env: StockEnv }) {
  const today = todayIso();
  // «Приходы этого поставщика ›» из карточки поставщика: фильтр по нему за всё время.
  const supplierLink = hashParam(window.location.hash, "supplier");
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(
    LIST,
    () => defaultFilters(today),
    supplierLink ? { ...EMPTY, supplier: supplierLink } : null,
    EMPTY,
  );
  const [q, setQ] = useState(search);
  const [data, setData] = useState<DocumentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const link = useLink();
  const [panel, setPanel] = useState(false);
  const [draft, setDraft] = useState({ from: dmy(filters.from), to: dmy(filters.to), rest: filters });
  // Окно фильтров показывает то, что применено: сброс и снятие таблетки меняют и его (замечание 381).
  useEffect(() => setDraft({ from: dmy(filters.from), to: dmy(filters.to), rest: filters }), [filters]);
  const resetDraft = useMemo(() => {
    const d = defaultFilters(today);
    return { from: dmy(d.from), to: dmy(d.to), rest: d };
  }, [today]);
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [share, setShare] = useState(false);
  const [creating, setCreating] = useState(false);
  const [units, setUnits] = useState<Units>(new Map());
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  // Приходов нет совсем (а не только по фильтру) — другое пустое состояние (ТЗ 8.6).
  const [none, setNone] = useState(false);
  const seeCost = can(env, "stock.products.view_cost");
  // Окружение раздела пересоздаётся при каждой перерисовке — запросы зависят только от сессии.
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;

  // Справочники для подписей: единицы («пара / пары / пар») и поставщики для фильтра.
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [refs, sup] = await Promise.all([api.references(session), api.suppliers(session)]);
        if (!live) return;
        setUnits(new Map(refs.units.map((u) => [u.code, u])));
        setSuppliers(sup);
      } catch (e) {
        errorText(envRef.current, e, "");
      }
    })();
    return () => {
      live = false;
    };
  }, [session]);

  // Поиск — с задержкой, чтобы не спрашивать сервер на каждую букву.
  useEffect(() => {
    const t = window.setTimeout(() => setQ(search), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    // Поздний ответ на прежний запрос (например, на список без поиска) не затирает свежий.
    const my = ++loadSeq.current;
    setError(null);
    try {
      await whenDraftsDropped();
      const ask = (offset: number) => api.documents(session, "receipts", { ...toQuery(filters, q), offset });
      const d = await ask(0);
      const none = d.count === 0 && (await api.documents(session, "receipts", { from: null, to: null })).count === 0;
      // Ответ на прежний текст поиска («нетта…») не затирает ответ на текущий (замечание 26 к b1.2).
      if (my !== loadSeq.current) return;
      setNone(none);
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.id)).map((r) => r.id)));
      setPage(0);
      await loadRest(d, ask, (all) => {
        if (my !== loadSeq.current) return false;
        setData(all);
        return true;
      });
    } catch (e) {
      if (my !== loadSeq.current) return;
      const t = errorText(envRef.current, e, tr("pages.receipts_load_failed"));
      if (t) setError(t);
    }
  }, [session, filters, q]);

  useEffect(() => {
    void load();
  }, [load]);

  // «Показать N приходов»: число по фильтрам панели, пока их не применили.
  const draftFilters = useMemo((): Filters | null => {
    const from = parseDmy(draft.from);
    const to = parseDmy(draft.to);
    // Неверная дата или «с» позже «по» — фильтр не применяется (ошибка — у полей, ADR-0031 п. 8).
    return from === null || to === null || periodError(draft.from, draft.to, today) ? null : { ...draft.rest, from, to };
  }, [draft, today]);
  useEffect(() => {
    if (!panel || !draftFilters) return;
    let live = true;
    const t = window.setTimeout(() => {
      void api
        .documents(env.session, "receipts", toQuery(draftFilters, q))
        .then((d) => live && setDraftCount(d.count))
        .catch(() => live && setDraftCount(null));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [panel, draftFilters, env.session, q]);

  const openPanel = () => {
    if (!panel) {
      setDraft({ from: dmy(filters.from), to: dmy(filters.to), rest: filters });
      setDraftCount(data?.count ?? null);
    }
    setPanel(!panel);
  };

  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков»: наценка — с правом на закуп.
  const known: ListColumn<DocumentSummary>[] = useMemo(
    () => [
      { key: "no", title: "№", wrap: true, minWidth: 56, sortValue: (d) => d.number ?? 0, text: (d) => docNo(d.number), render: (d) => <b>{docNo(d.number)}</b> },
      { key: "date", hideBelow: 400, title: tr("common.date"), sortValue: (d) => `${d.doc_date} ${d.created_at}`, text: (d) => formatDate(d.doc_date) },
      { key: "supplier", hideBelow: 500, title: tr("common.supplier"), sortValue: (d) => d.supplier_name ?? "", text: (d) => d.supplier_name ?? "—" },
      {
        key: "items",
        hideBelow: 900,
        title: tr("common.goods"),
        wrap: true,
        minWidth: 180,
        // На экране коротко, полный перечень — в подсказке, печати и Excel.
        text: (d) => itemNames(d.items).join(", ") || "—",
        render: (d) => <span title={d.items.join("\n")}>{namesCell(d.items)}</span>,
      },
      { key: "qty", title: tr("kit.quantity"), sortValue: (d) => d.total_qty, text: (d) => docQtyText(units, d), cell: (d) => d.total_qty },
      ...(seeCost
        ? [
            {
              key: "cost",
              // Прячется последней — когда «Количество» в одну строку не помещается в узкое окно.
              hideBelow: 1,
              title: tr("common.purchase_sum"),
              sortValue: (d: DocumentSummary) => d.total_cost ?? 0,
              text: (d: DocumentSummary) => (d.total_cost === null ? "—" : formatMoney(d.total_cost)),
              render: (d: DocumentSummary) => <b>{d.total_cost === null ? "—" : formatMoney(d.total_cost)}</b>,
            },
          ]
        : []),
      { key: "status", title: tr("kit.status"), text: (d) => DOC_STATUS[d.status === "posted" ? "posted" : "draft"], render: (d) => <DocStatus status={d.status} /> },
      { key: "invoice", off: true, title: tr("receipt.invoice_no"), sortValue: (d) => d.supplier_doc_no ?? "", text: (d) => d.supplier_doc_no || "—" },
      { key: "price", off: true, title: tr("common.in_sale_prices"), sortValue: (d) => d.total_sale, text: (d) => formatMoney(d.total_sale) },
      ...(seeCost
        ? [{ key: "markup", off: true, title: tr("common.markup"), sortValue: (d: DocumentSummary) => d.markup_bp ?? 0, text: (d: DocumentSummary) => (d.markup_bp === null ? "—" : formatPercentBp(d.markup_bp)) }]
        : []),
      { key: "labels", off: true, title: tr("common.labels"), text: (d) => (d.status !== "posted" ? "—" : d.labels_printed ? tr("pages.printed") : tr("pages.not_printed")) },
      { key: "author", off: true, title: tr("pages.author"), sortValue: (d) => d.author, text: (d) => d.author },
      { key: "posted", off: true, title: tr("kit.posted"), sortValue: (d) => d.posted_at ?? "", text: (d) => (d.posted_at ? dmy(localDay(d.posted_at)) : "—") },
      { key: "comment", off: true, title: tr("common.comment"), wrap: true, minWidth: 160, text: (d) => d.comment || "—" },
    ],
    [units, seeCost],
  );
  const { columns, view, saveView, shown, menu, sheet } = useListColumns(LIST, known, () => setPage(0));

  // Сортировка — по всему списку, а не по странице: тот же порядок в таблице, печати и Excel (замечание 99 к b1.6).
  const rows = sortRows(data?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  // Итоги выбранного и «Итого» листа — с сервера (ТЗ §12.2; замечание 227).
  const chosenTotals = useServerTotals(chosen.map((d) => d.id), (ids) => api.documentTotals(env.session, "receipts", ids));
  const sheetTotals = chosen.length ? chosenTotals : data ? listTotals(data) : null;
  const periodOn = Boolean(filters.from || filters.to);
  const name = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const authors = data?.authors ?? [];
  const chips = [
    ...(periodOn ? [{ key: "period", label: periodLabel(filters.from, filters.to, today), onRemove: () => setFilters({ ...filters, from: "", to: "" }) }] : []),
    ...(filters.supplier
      ? [{ key: "supplier", label: suppliers.find((s) => s.id === filters.supplier)?.name ?? tr("common.supplier"), onRemove: () => setFilters({ ...filters, supplier: "" }) }]
      : []),
    ...(filters.status ? [{ key: "status", label: name(STATUSES, filters.status), onRemove: () => setFilters({ ...filters, status: "" }) }] : []),
    ...(filters.labels ? [{ key: "labels", label: tr("pages.labels_named", { labels: name(LABELS, filters.labels).toLowerCase() }), onRemove: () => setFilters({ ...filters, labels: "" }) }] : []),
    ...(filters.source ? [{ key: "source", label: name(SOURCES, filters.source), onRemove: () => setFilters({ ...filters, source: "" }) }] : []),
    ...(filters.author
      ? [{ key: "author", label: authors.find((a) => a.id === filters.author)?.name ?? tr("pages.author"), onRemove: () => setFilters({ ...filters, author: "" }) }]
      : []),
  ];

  /** «По фото накладной» — диалог с Помощником: он соберёт черновик прихода (ADR-0069). */
  const createByPhoto = async () => {
    setCreating(true);
    setError(null);
    try {
      const d = await api.newAiDialog(env.session, "receipt");
      window.location.hash = chatHref(d.id);
    } catch (e) {
      const t = errorText(env, e, tr("pages.receipt_create_failed"));
      if (t) setError(t);
    } finally {
      setCreating(false);
    }
  };

  const create = async (excel = false) => {
    setCreating(true);
    setError(null);
    try {
      const d = await api.createDocument(env.session, "receipts", {
        version: null,
        doc_date: today,
        supplier_id: null,
        supplier_doc_no: null,
        supplier_doc_date: null,
        reason_id: null,
        comment: null,
        lines: [],
      });
      window.location.hash = excel ? `${stockHref("receipts", d.id)}/excel` : stockHref("receipts", d.id);
    } catch (e) {
      const t = errorText(env, e, tr("pages.receipt_create_failed"));
      if (t) setError(t);
    } finally {
      setCreating(false);
    }
  };

  // Лист для печати и Excel: видимые столбцы в порядке ⚙, выбранные строки или весь список.
  const sheetRows = chosen.length ? chosen : rows;
  const subtitle = `${chosen.length ? tr("pages.selected_receipts") : printPeriod(periodOn, filters.from, filters.to)} · ${sheetRows.length} ${plural(sheetRows.length, FORMS)}`;
  // Итого — по проведённым; черновики — отдельной строкой (замечания 120, 121 к b1.6). Цифры — с сервера (227).
  const sheetTotal = shown.map((c, i) =>
    i === 0
      ? tr("kit.total")
      : !sheetTotals
        ? ""
        : c.key === "qty"
          ? unitsText(units, sheetTotals.qty)
          : c.key === "cost"
            ? sheetTotals.total_cost === null ? "" : formatMoney(sheetTotals.total_cost)
            : c.key === "price"
              ? formatMoney(sheetTotals.total_sale)
              : "",
  );
  const sheetNote = sheetTotals && sheetTotals.draft_count
    ? tr("pages.drafts_excluded_cost", { draftCount: sheetTotals.draft_count, draftCost: seeCost && sheetTotals.draft_cost !== null ? tr("pages.purchase_sum_suffix", { draftCost: formatMoney(sheetTotals.draft_cost) }) : "" })
    : undefined;
  const fileBase = tr("pages.receipts_file", { today: dmy(today) });

  // Этикетки — только у проведённых из выбранных (ADR-0049).
  const posted = chosen.filter((d) => d.status === "posted").map((d) => d.id);

  const totals = data ? docListTotals(units, FORMS, data, data.total_cost !== null && seeCost ? tr("common.for_total", { totalCost: formatMoney(data.total_cost) }) : null) : null;
  const foundRest = totals?.rest ?? [];
  const selectedLine = chosen.length
    ? [
        String(chosen.length),
        chosenTotals ? unitsText(units, chosenTotals.all_qty) : "",
        seeCost && chosenTotals && chosenTotals.all_cost !== null ? tr("pages.purchase_sum_value", { allCost: formatMoney(chosenTotals.all_cost) }) : "",
      ].filter(Boolean)
    : null;

  // Только период по умолчанию — «Всего», как на вкладках без периода; изменили фильтры или ищут — «Найдено»
  // (замечание 314).
  const filtered = filtersDiffer(filters, defaultFilters(today)) || q.trim() !== "";
  const tableTop = useRef<HTMLDivElement>(null);

  return (
    <ListScreen
      offline={link.offline}
      lead={INFO.lead}
      toolbar={{
        search: search,
        onSearch: setSearch,
        placeholder: tr("pages.receipt_search"),
        filterCount: chips.length,
        filtersOpen: panel,
        onToggleFilters: openPanel,
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: can(env, INFO.draft) && !creating ? (
            <PlusButton
              label={INFO.newLabel}
              items={[
                { label: INFO.newLabel, onClick: () => void create() },
                // «Из Excel» — черновик прихода и экран загрузки в него (ADR-0028 п. 7).
                { label: tr("common.new_from_excel"), onClick: () => void create(true) },
                ...(can(env, "ai.chat") ? [{ label: tr("assistant.new_by_photo"), onClick: () => void createByPhoto() }] : []),
              ]}
            />
          ) : undefined,
      }}
      filters={panel && (
        <FilterPanel
          onClose={openPanel}
          onReset={() => setDraft(resetDraft)}
          // «Сбросить» — только когда есть что сбрасывать (замечание 209).
          canReset={filtersDiffer(draft, resetDraft)}
          onShow={() => {
            if (!draftFilters) return;
            setFilters(draftFilters);
            setPanel(false);
          }}
          showLabel={tr("common.show_count", { count: draftCount ?? data?.count ?? 0, count2: plural(draftCount ?? data?.count ?? 0, FORMS) })}
        >
          <FilterField label={tr("common.period")}>
            {() => <PeriodField from={draft.from} to={draft.to} today={today} onChange={(p) => setDraft({ ...draft, ...p })} />}
          </FilterField>
          <Choice
            label={tr("common.supplier")}
            all={tr("kit.all")}
            value={draft.rest.supplier}
            options={suppliers.map((s) => [s.id, s.name])}
            onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, supplier: v } })}
          />
          <Choice label={tr("kit.status")} all={tr("kit.all")} value={draft.rest.status} options={STATUSES} onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, status: v } })} />
          <Choice label={tr("common.labels")} all={tr("kit.all")} value={draft.rest.labels} options={LABELS} onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, labels: v } })} />
          <Choice label={tr("pages.input_method")} all={tr("kit.all")} value={draft.rest.source} options={SOURCES} onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, source: v } })} />
          <Choice
            label={tr("pages.author")}
            all={tr("kit.all")}
            value={draft.rest.author}
            options={authors.map((a) => [a.id, a.name])}
            onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, author: v } })}
          />
        </FilterPanel>
      )}
      chips={chips}
      found={data && totals && <FoundLine filtered={filtered} count={totals.count} rest={foundRest} selected={selectedLine} />}
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("pages.receipts_loading")}
      empty={rows.length === 0}
      filtered={!none}
      emptyText={tr("pages.no_receipts_yet")}
      emptyAction={can(env, INFO.draft) ? (
                  <Button variant="primary" disabled={creating} onClick={() => void create()}>
                    + {INFO.newLabel}
                  </Button>
                ) : undefined}
      onClear={filtered ? () => {
        setSearch("");
                      setQ("");
                      setFilters(EMPTY);
      } : undefined}
      after={
        <>
          {share && data !== null && (chosen.length > 0 || data.rows.length >= data.count) && (
            <PrintExport
              session={env.session}
              storeName={env.me.store_name}
              title={tr("common.receipts")}
              subtitle={subtitle}
              forms={[
                listForm({
                  title: tr("common.receipts"),
                  subtitle,
                  selected: chosen.length > 0,
                  fileName: fileBase,
                  table: {
                    ...sheet(sheetRows),
                    total: sheetTotal,
                    counted: sheetRows.map((d) => d.status === "posted"),
                    summary: sheetNote,
                  },
                }),
              ]}
              labels={
                can(env, "stock.labels.print")
                  ? { kind: "goods", byDoc: true, load: () => labelsOfDocs(env.session, posted), disabled: posted.length ? undefined : tr("print.select_receipts") }
                  : undefined
              }
              onPrinted={() => void load()}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <div ref={tableTop}>
          <DataTable
            caption={tr("common.receipts")}
            sort={sort}
            onSortChange={setSort}
            columns={columns}
            rows={pageRows}
            rowKey={(d) => d.id}
            rowHref={(d) => stockHref("receipts", d.id)}
            rowLabel={(d) => tr("pages.receipt_doc", { d: numSuffix(d.number) })}
            selected={selected}
            onSelect={(s) => {
              // «Выбрать все» на странице не снимает выбор на других страницах.
              const others = [...selected].filter((id) => !pageRows.some((r) => r.id === id));
              setSelected(new Set([...others, ...s]));
            }}
            order={view.order}
            onReorder={(order) => saveView({ ...view, order })}
            hidden={view.hidden}
            minWidth={520}
            footer={
              <Pager
                page={page}
                pageSize={view.perPage}
                total={rows.length}
                unit={plural(rows.length, FORMS)}
                onPage={(p) => {
                  setPage(p);
                  tableTop.current?.scrollIntoView({ block: "start" });
                }}
              />
            }
          />
      </div>
    </ListScreen>
  );
}

export function Choice({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <FilterField label={label}>
      {(id) => (
        <SelectBox id={id} className="uk-fp__input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{all}</option>
          {options.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </SelectBox>
      )}
    </FilterField>
  );
}
