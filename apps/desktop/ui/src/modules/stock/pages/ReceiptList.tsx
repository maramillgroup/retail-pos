import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatDateTime,
  formatDate,
  SelectBox,
  buildXlsx,
  Button,
  ColumnsMenu,
  DataTable,
  dmy,
  DOC_STATUS,
  DocStatus,
  outputFile,
  FilterField,
  FilterPanel,
  formatMoney,
  FoundLine,
  outputSheet,
  Pager,
  parseDmy,
  periodError,
  PeriodField,
  plural,
  PlusButton,
  ShareDialog,
  ShareSheet,
  sheetPaper,
  todayIso,
  XLSX_MIME,
  type Cell,
  type Column,
  type ShareSettings,
  sortRows,
  ListScreen,
  filtersDiffer,
} from "@retail/ui-kit";
import { useLink } from "../../../api/link";
import { api, type DocumentFilter, type DocumentList, type DocumentSummary, type SupplierView } from "../../../api/client";
import { whenDraftsDropped } from "../drafts";
import { useListState } from "../../../app/listState";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, docNo, numSuffix, hashParam, stockHref, type Units, qtyText, unitsText, docQtyText, docListTotals } from "../kinds";
import { listTotals, useServerTotals } from "../totals";
import { PrintArea } from "../../../app/PrintArea";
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

const DEFAULT_VIEW = (columns: Column<DocumentSummary>[]): ListView => ({
  order: columns.map((c) => c.key),
  // «Поставщик» виден по умолчанию (замечания 82, 120 к b1.6).
  hidden: ["author"],
  perPage: 50,
});

export function ReceiptList({ env }: { env: StockEnv }) {
  const today = todayIso();
  // «Приходы этого поставщика ›» из карточки поставщика: фильтр по нему за всё время.
  const supplierLink = hashParam(window.location.hash, "supplier");
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(
    LIST,
    () => defaultFilters(today),
    supplierLink ? { ...EMPTY, supplier: supplierLink } : null,
  );
  const [q, setQ] = useState(search);
  const [data, setData] = useState<DocumentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const link = useLink();
  const [panel, setPanel] = useState(false);
  const [draft, setDraft] = useState({ from: dmy(filters.from), to: dmy(filters.to), rest: filters });
  const resetDraft = useMemo(() => {
    const d = defaultFilters(today);
    return { from: dmy(d.from), to: dmy(d.to), rest: d };
  }, [today]);
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [share, setShare] = useState(false);
  const [printing, setPrinting] = useState<ShareSettings | null>(null);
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
      const d = await api.documents(session, "receipts", toQuery(filters, q));
      const none = d.count === 0 && (await api.documents(session, "receipts", { from: null, to: null })).count === 0;
      // Ответ на прежний текст поиска («нетта…») не затирает ответ на текущий (замечание 26 к b1.2).
      if (my !== loadSeq.current) return;
      setNone(none);
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.id)).map((r) => r.id)));
      setPage(0);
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
  }, [draft]);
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

  const units_ = units;
  const columns: Column<DocumentSummary>[] = useMemo(
    () => [
      { key: "no", title: "№", wrap: true, minWidth: 56, sortValue: (d) => d.number ?? 0, render: (d) => docNo(d.number) },
      { key: "date", hideBelow: 580, title: tr("common.date"), sortValue: (d) => `${d.doc_date} ${d.created_at}`, render: (d) => formatDate(d.doc_date) },
      {
        key: "types",
        hideBelow: 1050,
        title: tr("pages.product_types"),
        wrap: true,
        // Не больше двух строк: три типа и «ещё N», весь список — в подсказке (замечания 82, 181).
        minWidth: 240,
        render: (d) => {
          if (!d.type_qty.length) return "—";
          const all = d.type_qty.map((t) => `${t.name} ${qtyText(units_, t.qty, t.unit_code)}`);
          const shown = all.length > 3 ? [...all.slice(0, 3), tr("pages.more_count", { all: all.length - 3 })] : all;
          return <span title={all.join(" · ")}>{shown.join(" · ")}</span>;
        },
      },
      {
        key: "qty",
        title: tr("kit.quantity"),
        // «3 товара · 12 пар» переносится по «·» на узком окне (замечание 188).
        wrap: true,
        minWidth: 100,
        sortValue: (d) => d.total_qty,
        render: (d) => docQtyText(units_, d),
      },
      ...(seeCost
        ? [
            {
              key: "cost",
              title: tr("common.purchase_sum"),
              sortValue: (d: DocumentSummary) => d.total_cost ?? 0,
              render: (d: DocumentSummary) => <b>{d.total_cost === null ? "—" : formatMoney(d.total_cost)}</b>,
            },
          ]
        : []),
      { key: "price", hideBelow: 1200, title: tr("common.in_sale_prices"), sortValue: (d) => d.total_sale, render: (d) => formatMoney(d.total_sale) },
      { key: "labels", hideBelow: 1050, title: tr("common.labels"), render: (d) => (d.status !== "posted" ? "—" : d.labels_printed ? tr("pages.printed") : tr("pages.not_printed")) },
      {
        key: "status",
        title: tr("kit.status"),
        render: (d) => <DocStatus status={d.status} />,
      },
      { key: "supplier", hideBelow: 900, title: tr("common.supplier"), sortValue: (d) => d.supplier_name ?? "", render: (d) => d.supplier_name ?? "—" },
      { key: "author", hideBelow: 1200, title: tr("pages.author"), sortValue: (d) => d.author, render: (d) => d.author },
    ],
    [units_, seeCost],
  );

  const [view, setView] = useState<ListView>(() => {
    const saved = prefs.listView(LIST);
    const all = DEFAULT_VIEW(columns);
    if (!saved) return all;
    // Новые столбцы — в конец; исчезнувшие — убираются.
    const order = [...saved.order.filter((k) => all.order.includes(k)), ...all.order.filter((k) => !saved.order.includes(k))];
    return { order, hidden: saved.hidden.filter((k) => all.order.includes(k)), perPage: saved.perPage };
  });
  const saveView = (v: ListView | null) => {
    const next = v ?? DEFAULT_VIEW(columns);
    setView(next);
    prefs.saveListView(LIST, v);
    setPage(0);
  };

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
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<DocumentSummary> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = chosen.length ? chosen : rows;
  const cellText = (c: Column<DocumentSummary>, d: DocumentSummary): string =>
    c.key === "status"
      ? DOC_STATUS[d.status === "posted" ? "posted" : "draft"]
      : // В печати и Excel — все типы целиком.
        c.key === "types"
        ? d.type_qty.map((t) => `${t.name} ${qtyText(units, t.qty, t.unit_code)}`).join(" · ") || "—"
        : c.key === "cost" ? (d.total_cost === null ? "—" : formatMoney(d.total_cost)) : String(c.render(d) ?? "");
  const cellValue = (c: Column<DocumentSummary>, d: DocumentSummary): Cell =>
    c.key === "cost" ? (d.total_cost === null ? null : d.total_cost / 100) : c.key === "price" ? d.total_sale / 100 : cellText(c, d);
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

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      const bytes = buildXlsx(
        tr("common.receipts"),
        shown.map((c) => c.title),
        sheetRows.map((d) => shown.map((c) => cellValue(c, d))),
        tr("pages.receipts_subtitle", { subtitle }),
      );
      outputFile(s, s.fileName, bytes, XLSX_MIME);
      return;
    }
    // Печать и PDF — окно печати системы (PDF — «Сохранить как PDF» в нём; файлом PDF — веха В8, ТЗ 10.2).
    setPrinting(s);
  };

  useEffect(() => {
    if (!printing) return;
    const t = window.setTimeout(() => {
      outputSheet(printing, sheetPaper(printing.format, printing.orientation, printing.margins), () => setPrinting(null), setError);
    }, 50);
    return () => window.clearTimeout(t);
  }, [printing]);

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
        columns: <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<DocumentSummary> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "no" }))}
            order={view.order}
            hidden={view.hidden}
            perPage={view.perPage}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: n.perPage ?? view.perPage })}
            onReset={() => saveView(null)}
          />,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: can(env, INFO.draft) && !creating ? (
            <PlusButton
              label={INFO.newLabel}
              items={[
                { label: INFO.newLabel, onClick: () => void create() },
                // «Из Excel» — черновик прихода и экран загрузки в него (ADR-0028 п. 7).
                { label: tr("common.new_from_excel"), onClick: () => void create(true) },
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
{share && (
        <ShareDialog
          title={tr("common.receipts")}
          subtitle={subtitle}
          defaultFileName={fileBase}
          canExcel
          also={can(env, "stock.labels.print") ? [{ label: tr("common.labels"), icon: "tag", onClick: () => void (window.location.hash = stockHref("labels")) }] : undefined}
          preview={(s) => (
            <ShareSheet
              settings={s}
              storeName={env.me.store_name}
              storeLine=""
              title={tr("common.receipts")}
              subtitle={subtitle}
              head={shown.map((c) => c.title)}
              rows={sheetRows.map((d) => shown.map((c) => cellText(c, d)))}
              total={sheetTotal}
              summary={sheetNote}
              stamp
              date={dmy(today)}
              sheetName={tr("common.receipts")}
            />
          )}
          onDone={done}
          onClose={() => setShare(false)}
        />
      )}
      {printing &&
        <PrintArea className="uk-print-area--sheet">
            <style>{`@page { size: ${printing.format} ${printing.orientation}; margin: ${{ normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" }[printing.margins]}; }`}</style>
            <ShareSheet
              settings={printing}
              storeName={env.me.store_name}
              storeLine=""
              title={tr("common.receipts")}
              subtitle={subtitle}
              head={shown.map((c) => c.title)}
              rows={sheetRows.map((d) => shown.map((c) => cellText(c, d)))}
              total={sheetTotal}
              summary={sheetNote}
              stamp
              date={dmy(today)}
            />
          </PrintArea>}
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
