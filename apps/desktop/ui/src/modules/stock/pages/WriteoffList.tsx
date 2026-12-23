import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatDate,
  buildXlsx,
  Button,
  ColumnsMenu,
  DataTable,
  DOC_STATUS,
  DocStatus,
  outputFile,
  FilterField,
  FilterPanel,
  formatMoney,
  FoundLine,
  outputSheet,
  Pager,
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
import { api, type DocumentFilter, type DocumentList, type DocumentSummary, type ReasonView, type SupplierView } from "../../../api/client";
import { whenDraftsDropped } from "../drafts";
import { useListState } from "../../../app/listState";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, docNo, numSuffix, stockHref, type Units, unitsText, docQtyText, docListTotals } from "../kinds";
import { listTotals, useServerTotals } from "../totals";
import { Choice, dmy, parseDmy, periodLabel, printPeriod } from "./ReceiptList";
import { PrintArea } from "../../../app/PrintArea";
import { tr } from "../../../i18n";

/**
 * Список списаний (макет Writeoff, ТЗ 9.4, ADR-0018): строка инструментов, фильтры «Период · Причина ·
 * Поставщик · Статус · Автор · С фото», таблетки, «Найдено · пар · по себестоимости» и «Выбрано», таблица,
 * ⚙ столбцы, «Поделиться», «+ Новое списание». Фильтры и итоги считает сервер; по умолчанию — текущий месяц.
 */

const INFO = KINDS.writeoffs;
const LIST = "writeoffs";
const FORMS: [string, string, string] = INFO.forms;
/** В ячейке «Товары» — первые три товара, дальше «и ещё N» (ADR-0018 п. 4). */
const ITEMS_SHOWN = 3;

interface Filters {
  from: string;
  to: string;
  reason: string;
  supplier: string;
  status: string;
  author: string;
  photos: string;
}

const EMPTY: Filters = { from: "", to: "", reason: "", supplier: "", status: "", author: "", photos: "" };

function defaultFilters(today: string): Filters {
  return { ...EMPTY, from: `${today.slice(0, 8)}01`, to: today };
}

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
  return {
    from: f.from || null,
    to: f.to || null,
    reason_id: f.reason || null,
    supplier_id: f.supplier || null,
    status: f.status || null,
    author_id: f.author || null,
    photos: f.photos || null,
    q: q.trim() || null,
  };
}

const DEFAULT_VIEW = (columns: Column<DocumentSummary>[]): ListView => ({ order: columns.map((c) => c.key), hidden: [], perPage: 50 });

export function WriteoffList({ env }: { env: StockEnv }) {
  const today = todayIso();
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => defaultFilters(today));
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
      const d = await api.documents(session, LIST, toQuery(filters, q));
      const none = d.count === 0 && (await api.documents(session, LIST, { from: null, to: null })).count === 0;
      if (my !== loadSeq.current) return;
      setNone(none);
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.id)).map((r) => r.id)));
      setPage(0);
    } catch (e) {
      if (my !== loadSeq.current) return;
      const t = errorText(envRef.current, e, tr("pages.writeoffs_load_failed"));
      if (t) setError(t);
    }
  }, [session, filters, q]);

  useEffect(() => {
    void load();
  }, [load]);

  // «Показать N списаний»: число по фильтрам панели, пока их не применили.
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
        .documents(env.session, LIST, toQuery(draftFilters, q))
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

  const columns: Column<DocumentSummary>[] = useMemo(
    () => [
      { key: "no", title: "№", wrap: true, minWidth: 56, sortValue: (d) => d.number ?? 0, render: (d) => <b>{docNo(d.number)}</b> },
      { key: "date", hideBelow: 580, title: tr("common.date"), sortValue: (d) => `${d.doc_date} ${d.created_at}`, render: (d) => formatDate(d.doc_date) },
      { key: "reason", hideBelow: 640, title: tr("kit.reason"), wrap: true, minWidth: 120, render: (d) => reasonCell(d) },
      // Поставщик партий, несколько — «Разные» (ADR-0018, замечание 63 к b1.2).
      { key: "supplier", hideBelow: 1200, title: tr("common.supplier"), sortValue: (d) => d.supplier_name ?? "", render: (d) => d.supplier_name ?? "—" },
      { key: "qty", title: tr("kit.quantity"), wrap: true, minWidth: 88, sortValue: (d) => d.total_qty, render: (d) => docQtyText(units, d) },
      {
        key: "items",
        // На ~1360 px не помещаются все столбцы — «Товары» и «Фото» (уже 1100 px области) прячутся первыми, «Статус», «Автор» и «›» видны (замечание 5 к b1.4).
        hideBelow: 1100,
        title: tr("common.goods"),
        wrap: true,
        minWidth: 196,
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
      ...(seeCost
        ? [
            {
              key: "cost",
              title: tr("kit.sum"),
              sortValue: (d: DocumentSummary) => d.total_cost ?? 0,
              // У черновика — расчёт сервера по самым старым партиям, как спишется при проведении (ADR-0018 п. 5).
              render: (d: DocumentSummary) => <b className="uk-wo-sum">{d.total_cost === null ? "—" : minus(d.total_cost)}</b>,
            },
          ]
        : []),
      { key: "photo", hideBelow: 1100, title: tr("common.photo"), sortValue: (d) => d.photo_count, render: (d) => (d.photo_count ? tr("common.photo_count", { photoCount: d.photo_count }) : "—") },
      {
        key: "status",
        title: tr("kit.status"),
        render: (d) => <DocStatus status={d.status} />,
      },
      { key: "author", hideBelow: 760, title: tr("pages.author"), sortValue: (d) => d.author, render: (d) => d.author },
    ],
    [units, seeCost],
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
  const chosenTotals = useServerTotals(chosen.map((d) => d.id), (ids) => api.documentTotals(env.session, "writeoffs", ids));
  const sheetTotals = chosen.length ? chosenTotals : data ? listTotals(data) : null;
  const periodOn = Boolean(filters.from || filters.to);
  const name = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const authors = data?.authors ?? [];
  const chips = [
    ...(periodOn ? [{ key: "period", label: periodLabel(filters.from, filters.to, today), onRemove: () => setFilters({ ...filters, from: "", to: "" }) }] : []),
    ...(filters.reason
      ? [{ key: "reason", label: reasonTitle(reasons.find((r) => r.id === filters.reason)?.name ?? tr("kit.reason")), onRemove: () => setFilters({ ...filters, reason: "" }) }]
      : []),
    ...(filters.supplier
      ? [{ key: "supplier", label: suppliers.find((s) => s.id === filters.supplier)?.name ?? tr("common.supplier"), onRemove: () => setFilters({ ...filters, supplier: "" }) }]
      : []),
    ...(filters.status ? [{ key: "status", label: name(STATUSES, filters.status), onRemove: () => setFilters({ ...filters, status: "" }) }] : []),
    ...(filters.author
      ? [{ key: "author", label: authors.find((a) => a.id === filters.author)?.name ?? tr("pages.author"), onRemove: () => setFilters({ ...filters, author: "" }) }]
      : []),
    ...(filters.photos ? [{ key: "photos", label: name(PHOTOS, filters.photos), onRemove: () => setFilters({ ...filters, photos: "" }) }] : []),
  ];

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
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<DocumentSummary> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = chosen.length ? chosen : rows;
  // В печати и Excel — все товары списания, не только первые три.
  const cellText = (c: Column<DocumentSummary>, d: DocumentSummary): string =>
    c.key === "no"
      ? docNo(d.number)
      : c.key === "items"
        ? d.items.join(" · ") || "—"
        : c.key === "status"
          ? name(STATUSES, d.status)
          : c.key === "cost"
            ? d.total_cost === null
              ? "—"
              : minus(d.total_cost)
            : String(c.render(d) ?? "");
  const cellValue = (c: Column<DocumentSummary>, d: DocumentSummary): Cell =>
    c.key === "cost" ? (d.total_cost === null ? null : -d.total_cost / 100) : c.key === "qty" ? d.total_qty : cellText(c, d);
  const subtitle = `${chosen.length ? tr("pages.selected_writeoffs") : printPeriod(periodOn, filters.from, filters.to)} · ${sheetRows.length} ${plural(sheetRows.length, FORMS)}`;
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

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      const bytes = buildXlsx(
        tr("pages.writeoffs"),
        shown.map((c) => c.title),
        sheetRows.map((d) => shown.map((c) => cellValue(c, d))),
        tr("pages.writeoffs_subtitle", { subtitle }),
      );
      outputFile(s, s.fileName, bytes, XLSX_MIME);
      return;
    }
    // Печать и PDF — окно печати системы (файлом PDF — веха В8, ТЗ 10.2).
    setPrinting(s);
  };

  useEffect(() => {
    if (!printing) return;
    const t = window.setTimeout(() => {
      outputSheet(printing, sheetPaper(printing.format, printing.orientation, printing.margins), () => setPrinting(null), setError);
    }, 50);
    return () => window.clearTimeout(t);
  }, [printing]);

  const totals = data ? docListTotals(units, FORMS, data, data.total_cost !== null && seeCost ? tr("pages.for_cost", { totalCost: minus(data.total_cost) }) : null) : null;
  const foundRest = totals?.rest ?? [];
  const selectedLine = chosen.length
    ? [
        String(chosen.length),
        chosenTotals ? unitsText(units, chosenTotals.all_qty) : "",
        seeCost && chosenTotals && chosenTotals.all_cost !== null ? tr("pages.at_cost", { allCost: minus(chosenTotals.all_cost) }) : "",
      ].filter(Boolean)
    : null;

  // Только период по умолчанию — «Всего», как на вкладках без периода; изменили фильтры или ищут — «Найдено»
  // (замечание 314).
  const filtered = filtersDiffer(filters, defaultFilters(today)) || q.trim() !== "";
  const tableTop = useRef<HTMLDivElement>(null);
  const setRest = (p: Partial<Filters>) => setDraft({ ...draft, rest: { ...draft.rest, ...p } });

  return (
    <ListScreen
      offline={link.offline}
      lead={INFO.lead}
      toolbar={{
        search: search,
        onSearch: setSearch,
        placeholder: tr("pages.revalue_search"),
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
        plus: can(env, INFO.draft) && !creating ? <PlusButton label={INFO.newLabel} items={[{ label: INFO.newLabel, onClick: () => void create() }]} /> : undefined,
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
          <Choice label={tr("kit.reason")} all={tr("kit.all")} value={draft.rest.reason} options={reasons.map((r) => [r.id, reasonTitle(r.name)])} onChange={(v) => setRest({ reason: v })} />
          <Choice label={tr("common.supplier")} all={tr("kit.all")} value={draft.rest.supplier} options={suppliers.map((s) => [s.id, s.name])} onChange={(v) => setRest({ supplier: v })} />
          <Choice label={tr("kit.status")} all={tr("kit.all")} value={draft.rest.status} options={STATUSES} onChange={(v) => setRest({ status: v })} />
          <Choice label={tr("pages.author")} all={tr("kit.all")} value={draft.rest.author} options={authors.map((a) => [a.id, a.name])} onChange={(v) => setRest({ author: v })} />
          <Choice label={tr("pages.with_photo")} all={tr("kit.all")} value={draft.rest.photos} options={PHOTOS} onChange={(v) => setRest({ photos: v })} />
        </FilterPanel>
      )}
      chips={chips}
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
                      setFilters(EMPTY);
      } : undefined}
      after={
        <>
{share && (
        <ShareDialog
          title={tr("pages.writeoffs")}
          subtitle={subtitle}
          defaultFileName={fileBase}
          canExcel
          preview={(s) => (
            <ShareSheet
              settings={s}
              storeName={env.me.store_name}
              storeLine=""
              title={tr("pages.writeoffs")}
              subtitle={subtitle}
              head={shown.map((c) => c.title)}
              rows={sheetRows.map((d) => shown.map((c) => cellText(c, d)))}
              total={sheetTotal}
              summary={sheetNote}
              stamp
              date={dmy(today)}
              sheetName={tr("pages.writeoffs")}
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
              title={tr("pages.writeoffs")}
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
