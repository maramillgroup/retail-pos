import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatDate, Button, DataTable, DOC_STATUS, DocStatus, formatMoney, localDay, FoundLine, Pager, plural, PlusButton, todayIso, sortRows, ListScreen, periodDates, dmy } from "@retail/ui-kit";
import { useLink } from "../../../api/link";
import { loadRest } from "../../../api/portions";
import { api, type DocumentFilter, type DocumentList, type DocumentSummary, type ReasonView, type SupplierView } from "../../../api/client";
import { whenDraftsDropped } from "../drafts";
import { useListState } from "../../../app/listState";
import { useFilters } from "../../../app/filters";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, docNo, numSuffix, stockHref, type Units, unitsText, docQtyText, docListTotals } from "../kinds";
import { listTotals, useServerTotals } from "../totals";
import { printPeriod } from "./ReceiptList";
import { PrintExport, listForm } from "../../print/PrintExport";
import { tr } from "../../../i18n";

/**
 * Список списаний (макет Writeoff, ТЗ 9.4, ADR-0018): строка инструментов, фильтры «Период · Статус · Причина ·
 * Фото · Поставщик · Автор», таблетки, «Найдено · пар · по себестоимости» и «Выбрано», таблица,
 * ⚙ столбцы, «Поделиться», «+ Новое списание». Фильтры и итоги считает сервер; по умолчанию — все документы.
 */

const INFO = KINDS.writeoffs;
const LIST = "writeoffs";
const FORMS: [string, string, string] = INFO.forms;
/** В ячейке «Товары» — первые три товара, дальше «и ещё N» (ADR-0018 п. 4). */
const ITEMS_SHOWN = 3;

interface Filters {
  period: string;
  reason: string;
  supplier: string;
  status: string;
  author: string;
  photos: string;
}

const EMPTY: Filters = { period: "", reason: "", supplier: "", status: "", author: "", photos: "" };

const STATUSES: [string, string][] = [
  ["draft", tr("kit.draft")],
  ["posted", DOC_STATUS.posted],
];
const PHOTOS: [string, string][] = [
  ["with", tr("pages.with_photo")],
  ["without", tr("pages.without_photo")],
];

/** Название причины из справочника — с заглавной буквы (ADR-0018 п. 2). */
export function reasonTitle(name: string): string {
  return name ? name[0].toUpperCase() + name.slice(1) : name;
}

/** Ячейка «Причина»: одна причина у всех строк — она, разные — «Разные» (ADR-0018 п. 3). */
export function reasonCell(d: Pick<DocumentSummary, "reasons" | "reason_count">): string {
  if (d.reason_count > 1) return tr("pages.various");
  return d.reasons ? reasonTitle(d.reasons) : "—";
}

/** Ячейка «Товары»: первые три строки и «и ещё N». */
export function itemsCell(items: string[]): string[] {
  return items.length > ITEMS_SHOWN ? [...items.slice(0, ITEMS_SHOWN), tr("common.and_more", { more: items.length - ITEMS_SHOWN })] : items;
}

/** Себестоимость списанного — со знаком минус: «−20 500 ₸». */
function minus(v: number): string {
  return v ? `−${formatMoney(v)}` : formatMoney(0);
}

function toQuery(f: Filters, q: string): Partial<DocumentFilter> {
  const { from, to } = periodDates(f.period, todayIso());
  return {
    from: from || null,
    to: to || null,
    reason_id: f.reason || null,
    supplier_id: f.supplier || null,
    status: f.status || null,
    author_id: f.author || null,
    photos: f.photos || null,
    q: q.trim() || null,
  };
}

export function WriteoffList({ env }: { env: StockEnv }) {
  const today = todayIso();
  const { filters, setFilters, clearFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, EMPTY);
  const [q, setQ] = useState(search);
  const [data, setData] = useState<DocumentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const link = useLink();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [share, setShare] = useState(false);
  const [creating, setCreating] = useState(false);
  const [units, setUnits] = useState<Units>(new Map());
  const [reasons, setReasons] = useState<ReasonView[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  // Списаний нет совсем (а не только по фильтру) — другое пустое состояние (ТЗ 8.6).
  const [none, setNone] = useState(false);
  const seeCost = can(env, "stock.products.view_cost");
  // Окружение раздела пересоздаётся при каждой перерисовке — запросы зависят только от сессии.
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const [refs, sup] = await Promise.all([api.references(session), api.suppliers(session)]);
        if (!live) return;
        setUnits(new Map(refs.units.map((u) => [u.code, u])));
        setReasons(refs.reasons.filter((r) => r.operation === "writeoff"));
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
      const ask = (offset: number) => api.documents(session, LIST, { ...toQuery(filters, q), offset });
      const d = await ask(0);
      const none = d.count === 0 && (await api.documents(session, LIST, { from: null, to: null })).count === 0;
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
      const t = errorText(envRef.current, e, tr("pages.writeoffs_load_failed"));
      if (t) setError(t);
    }
  }, [session, filters, q]);

  useEffect(() => {
    void load();
  }, [load]);

  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков»: себестоимость — с правом на закуп.
  const known: ListColumn<DocumentSummary>[] = useMemo(
    () => [
      { key: "no", title: "№", wrap: true, minWidth: 56, sortValue: (d) => d.number ?? 0, text: (d) => docNo(d.number), render: (d) => <b>{docNo(d.number)}</b> },
      { key: "date", hideBelow: 580, title: tr("common.date"), sortValue: (d) => `${d.doc_date} ${d.created_at}`, text: (d) => formatDate(d.doc_date) },
      { key: "reason", hideBelow: 640, title: tr("kit.reason"), wrap: true, minWidth: 120, text: reasonCell },
      {
        key: "items",
        // На узком окне «Товары» прячутся первыми: «Статус» и «›» видны (замечание 5 к b1.4).
        hideBelow: 1000,
        title: tr("common.goods"),
        wrap: true,
        minWidth: 196,
        // В печати и Excel — все товары, не только первые три.
        text: (d) => d.items.join(" · ") || "—",
        render: (d) =>
          d.items.length ? (
            <span className="uk-wo-items">
              {itemsCell(d.items).map((t, i) => (
                // Строка переносится между размерами, а «38 × 3» не разрывается.
                <span key={i}>{t.replace(/ × /g, "\u00a0×\u00a0")}</span>
              ))}
            </span>
          ) : (
            "—"
          ),
      },
      { key: "qty", title: tr("kit.quantity"), sortValue: (d) => d.total_qty, text: (d) => docQtyText(units, d), cell: (d) => d.total_qty },
      // У черновика — расчёт сервера по самым старым партиям, как спишется при проведении (ADR-0018 п. 5).
      ...(seeCost
        ? [
            {
              key: "cost",
              title: tr("writeoff.cost"),
              sortValue: (d: DocumentSummary) => d.total_cost ?? 0,
              text: (d: DocumentSummary) => (d.total_cost === null ? "—" : minus(d.total_cost)),
              render: (d: DocumentSummary) => <b className="uk-wo-sum">{d.total_cost === null ? "—" : minus(d.total_cost)}</b>,
            },
          ]
        : []),
      { key: "status", title: tr("kit.status"), text: (d) => DOC_STATUS[d.status === "posted" ? "posted" : "draft"], render: (d) => <DocStatus status={d.status} /> },
      // Поставщик партий, несколько — «Разные» (ADR-0018, замечание 63 к b1.2).
      { key: "supplier", off: true, title: tr("common.supplier"), sortValue: (d) => d.supplier_name ?? "", text: (d) => d.supplier_name ?? "—" },
      { key: "price", off: true, title: tr("common.in_sale_prices"), sortValue: (d) => d.total_sale, text: (d) => formatMoney(d.total_sale) },
      { key: "photo", off: true, title: tr("common.photo"), sortValue: (d) => d.photo_count, text: (d) => (d.photo_count ? tr("common.photo_count", { photoCount: d.photo_count }) : "—") },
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
  const chosenTotals = useServerTotals(chosen.map((d) => d.id), (ids) => api.documentTotals(env.session, "writeoffs", ids));
  const sheetTotals = chosen.length ? chosenTotals : data ? listTotals(data) : null;
  const authors = data?.authors ?? [];
  const bar = useFilters<Filters>({
    filters,
    setFilters,
    clear: clearFilters,
    none: EMPTY,
    forms: FORMS,
    count: data?.count ?? null,
    countOf: async (f) => (await api.documents(session, LIST, toQuery(f, q))).count,
    defs: [
      { key: "period", label: tr("common.period"), at: "period", type: "period" },
      { key: "status", label: tr("kit.status"), at: "status", type: "one", options: STATUSES },
      { key: "reason", label: tr("kit.reason"), at: "kind", type: "many", options: reasons.map((r) => [r.id, reasonTitle(r.name)]) },
      { key: "photos", label: tr("common.photo"), at: "kind", type: "one", options: PHOTOS },
      { key: "supplier", label: tr("common.supplier"), at: "who", type: "many", options: suppliers.map((x) => [x.id, x.name]) },
      { key: "author", label: tr("pages.author"), at: "who", type: "many", options: authors.map((a) => [a.id, a.name]) },
    ],
  });

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const d = await api.createDocument(env.session, LIST, {
        version: null,
        doc_date: today,
        supplier_id: null,
        supplier_doc_no: null,
        supplier_doc_date: null,
        reason_id: null,
        comment: null,
        lines: [],
      });
      window.location.hash = stockHref(LIST, d.id);
    } catch (e) {
      const t = errorText(env, e, tr("pages.writeoff_create_failed"));
      if (t) setError(t);
    } finally {
      setCreating(false);
    }
  };

  // Лист для печати и Excel: видимые столбцы в порядке ⚙, выбранные строки или весь список.
  const sheetRows = chosen.length ? chosen : rows;
  const subtitle = `${chosen.length ? tr("pages.selected_writeoffs") : printPeriod(filters.period)} · ${sheetRows.length} ${plural(sheetRows.length, FORMS)}`;
  // Итого — по проведённым; черновики — отдельной строкой (замечания 120, 121 к b1.6).
  const sheetTotal = shown.map((c, i) =>
    i === 0
      ? tr("kit.total")
      : !sheetTotals
        ? ""
        : c.key === "qty"
          ? unitsText(units, sheetTotals.qty)
          : c.key === "cost" && sheetTotals.total_cost !== null
            ? minus(sheetTotals.total_cost)
            : "",
  );
  const sheetNote = sheetTotals && sheetTotals.draft_count ? tr("pages.drafts_excluded", { draftCount: sheetTotals.draft_count }) : undefined;
  const fileBase = tr("pages.writeoffs_file", { today: dmy(today) });

  const totals = data ? docListTotals(units, FORMS, data, data.total_cost !== null && seeCost ? tr("pages.for_cost", { totalCost: minus(data.total_cost) }) : null) : null;
  const foundRest = totals?.rest ?? [];
  const selectedLine = chosen.length
    ? [
        String(chosen.length),
        chosenTotals ? unitsText(units, chosenTotals.all_qty) : "",
        seeCost && chosenTotals && chosenTotals.all_cost !== null ? tr("pages.at_cost", { allCost: minus(chosenTotals.all_cost) }) : "",
      ].filter(Boolean)
    : null;

  // Без фильтров и поиска — «Всего», иначе «Найдено» (замечание 314).
  const filtered = bar.on || q.trim() !== "";
  const tableTop = useRef<HTMLDivElement>(null);

  return (
    <ListScreen
      offline={link.offline}
      lead={INFO.lead}
      toolbar={{
        search: search,
        onSearch: setSearch,
        placeholder: tr("pages.revalue_search"),
        ...bar.toolbar,
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: can(env, INFO.draft) && !creating ? <PlusButton label={INFO.newLabel} items={[{ label: INFO.newLabel, onClick: () => void create() }]} /> : undefined,
      }}
      filters={bar.panel}
      chips={bar.chips}
      found={data && totals && <FoundLine filtered={filtered} count={totals.count} rest={foundRest} selected={selectedLine} />}
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("pages.writeoffs_loading")}
      empty={rows.length === 0}
      filtered={!none}
      emptyText={tr("pages.no_writeoffs_yet")}
      emptyAction={can(env, INFO.draft) ? (
                  <Button variant="primary" disabled={creating} onClick={() => void create()}>
                    + {INFO.newLabel}
                  </Button>
                ) : undefined}
      onClear={filtered ? () => {
        setSearch("");
                      setQ("");
                      clearFilters();
      } : undefined}
      after={
        <>
          {share && data !== null && (chosen.length > 0 || data.rows.length >= data.count) && (
            <PrintExport
              session={env.session}
              storeName={env.me.store_name}
              title={tr("pages.writeoffs")}
              subtitle={subtitle}
              forms={[
                listForm({
                  title: tr("pages.writeoffs"),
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
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <div ref={tableTop}>
          <DataTable
            caption={tr("pages.writeoffs")}
            sort={sort}
            onSortChange={setSort}
            columns={columns}
            rows={pageRows}
            rowKey={(d) => d.id}
            rowHref={(d) => stockHref(LIST, d.id)}
            rowLabel={(d) => tr("pages.writeoff_doc", { d: numSuffix(d.number) })}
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
