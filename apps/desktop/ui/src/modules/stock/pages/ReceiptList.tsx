import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  ColumnsMenu,
  DataTable,
  EmptyState,
  ErrorBanner,
  FilterChips,
  FilterField,
  FilterPanel,
  FoundLine,
  ListToolbar,
  PageLead,
  Pager,
  PlusButton,
  ShareDialog,
  ShareSheet,
  Skeleton,
  StatusPill,
  XLSX_MIME,
  buildXlsx,
  downloadFile,
  formatMoney,
  plural,
  todayIso,
  type Cell,
  type Column,
  type ShareSettings,
  printPage,
  sheetPaper,
} from "@retail/ui-kit";
import { api, type DocumentFilter, type DocumentList, type DocumentSummary, type SupplierView, type UnitView } from "../../../api/client";
import { useListState } from "../../../app/listState";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, hashParam, stockHref } from "../kinds";
import { PrintArea } from "../../../app/PrintArea";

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
  ["draft", "Черновик"],
  ["posted", "Проведён"],
];
const LABELS: [string, string][] = [
  ["printed", "Напечатаны"],
  ["not_printed", "Не напечатаны"],
];
const SOURCES: [string, string][] = [
  ["manual", "Вручную"],
  ["excel", "Из Excel"],
  ["photo_ai", "По фото (ИИ)"],
];
const MONTHS = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];

/** `2026-11-01` → `01.11.2026`. */
export function dmy(iso: string): string {
  return iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "";
}

/** `01.11.2026` → `2026-11-01`; пусто — пусто; неверная дата — `null`. */
export function parseDmy(text: string): string | null {
  const t = text.trim();
  if (!t) return "";
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Таблетка периода: целый месяц (или месяц по сегодня) — «Ноябрь 2026», иначе даты. */
export function periodLabel(from: string, to: string, today: string): string {
  if (from && to && from.slice(0, 7) === to.slice(0, 7) && from.endsWith("-01")) {
    const [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    if (Number(to.slice(8, 10)) === last || to === today) return `${MONTHS[m - 1]} ${y}`;
  }
  if (from && to) return `${dmy(from)} – ${dmy(to)}`;
  return from ? `с ${dmy(from)}` : `по ${dmy(to)}`;
}

/** «20.11, 11:40» — дата и время создания в часовом поясе компьютера. */
export function shortDateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

type Units = Map<string, UnitView>;

function qtyText(units: Units, qty: number, unit: string): string {
  const u = units.get(unit);
  return u && u.plural_forms.length === 3 ? `${qty} ${plural(qty, u.plural_forms as [string, string, string])}` : `${qty} ${u?.name_short ?? unit}`;
}

function unitsText(units: Units, list: { unit_code: string; qty: number }[]): string {
  return list.map((q) => qtyText(units, q.qty, q.unit_code)).join(" · ");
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
  hidden: ["supplier", "author"],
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
  const [panel, setPanel] = useState(false);
  const [draft, setDraft] = useState({ from: dmy(filters.from), to: dmy(filters.to), rest: filters });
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
      const d = await api.documents(session, "receipts", toQuery(filters, q));
      setNone(d.count === 0 && (await api.documents(session, "receipts", { from: null, to: null })).count === 0);
      if (my !== loadSeq.current) return;
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.id)).map((r) => r.id)));
      setPage(0);
    } catch (e) {
      if (my !== loadSeq.current) return;
      const t = errorText(envRef.current, e, "Не удалось загрузить приходы");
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
    return from === null || to === null ? null : { ...draft.rest, from, to };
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
      { key: "no", title: "№", sortValue: (d) => d.number, render: (d) => `№ ${d.number}` },
      { key: "date", title: "Дата", sortValue: (d) => d.created_at, render: (d) => shortDateTime(d.created_at) },
      {
        key: "types",
        title: "Типы товаров",
        wrap: true,
        minWidth: 160,
        render: (d) => (d.type_qty.length ? d.type_qty.map((t) => `${t.name} ${qtyText(units_, t.qty, t.unit_code)}`).join(" · ") : "—"),
      },
      {
        key: "qty",
        title: "Кол-во",
        wrap: true,
        sortValue: (d) => d.total_qty,
        render: (d) => [`${d.product_count} ${plural(d.product_count, ["товар", "товара", "товаров"])}`, unitsText(units_, d.qty_units)].filter(Boolean).join(" · "),
      },
      ...(seeCost
        ? [
            {
              key: "cost",
              title: "Сумма закупа",
              sortValue: (d: DocumentSummary) => d.total_cost ?? 0,
              render: (d: DocumentSummary) => <span style={{ fontWeight: 600 }}>{d.total_cost === null ? "—" : formatMoney(d.total_cost)}</span>,
            },
          ]
        : []),
      { key: "price", title: "В ценах продажи", sortValue: (d) => d.total_sale, render: (d) => formatMoney(d.total_sale) },
      { key: "labels", title: "Этикетки", render: (d) => (d.status !== "posted" ? "—" : d.labels_printed ? "Напечатаны" : "Не напечатаны") },
      {
        key: "status",
        title: "Статус",
        render: (d) => (d.status === "posted" ? <StatusPill kind="ok">Проведён</StatusPill> : <StatusPill kind="warn">Черновик</StatusPill>),
      },
      { key: "supplier", title: "Поставщик", sortValue: (d) => d.supplier_name ?? "", render: (d) => d.supplier_name ?? "—" },
      { key: "author", title: "Автор", sortValue: (d) => d.author, render: (d) => d.author },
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

  const rows = data?.rows ?? [];
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  const periodOn = Boolean(filters.from || filters.to);
  const name = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const authors = data?.authors ?? [];
  const chips = [
    ...(periodOn ? [{ key: "period", label: periodLabel(filters.from, filters.to, today), onRemove: () => setFilters({ ...filters, from: "", to: "" }) }] : []),
    ...(filters.supplier
      ? [{ key: "supplier", label: suppliers.find((s) => s.id === filters.supplier)?.name ?? "Поставщик", onRemove: () => setFilters({ ...filters, supplier: "" }) }]
      : []),
    ...(filters.status ? [{ key: "status", label: name(STATUSES, filters.status), onRemove: () => setFilters({ ...filters, status: "" }) }] : []),
    ...(filters.labels ? [{ key: "labels", label: `Этикетки: ${name(LABELS, filters.labels).toLowerCase()}`, onRemove: () => setFilters({ ...filters, labels: "" }) }] : []),
    ...(filters.source ? [{ key: "source", label: name(SOURCES, filters.source), onRemove: () => setFilters({ ...filters, source: "" }) }] : []),
    ...(filters.author
      ? [{ key: "author", label: authors.find((a) => a.id === filters.author)?.name ?? "Автор", onRemove: () => setFilters({ ...filters, author: "" }) }]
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
      const t = errorText(env, e, "Не удалось создать приход");
      if (t) setError(t);
    } finally {
      setCreating(false);
    }
  };

  // Лист для печати и Excel: видимые столбцы в порядке ⚙, выбранные строки или весь список.
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<DocumentSummary> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = chosen.length ? chosen : rows;
  const cellText = (c: Column<DocumentSummary>, d: DocumentSummary): string =>
    c.key === "status" ? (d.status === "posted" ? "Проведён" : "Черновик") : c.key === "cost" ? (d.total_cost === null ? "—" : formatMoney(d.total_cost)) : String(c.render(d) ?? "");
  const cellValue = (c: Column<DocumentSummary>, d: DocumentSummary): Cell =>
    c.key === "cost" ? (d.total_cost === null ? null : d.total_cost / 100) : c.key === "price" ? d.total_sale / 100 : cellText(c, d);
  const period = periodOn ? periodLabel(filters.from, filters.to, today) : "За всё время";
  const subtitle = chosen.length
    ? `Выбрано: ${chosen.length} · ${period}`
    : `Весь список · ${data?.count ?? 0} ${plural(data?.count ?? 0, FORMS)} · ${period}`;
  const fileBase = `Приходы_${dmy(today)}`;

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output === "save" && s.file === "xlsx") {
      const bytes = buildXlsx(
        "Приходы",
        shown.map((c) => c.title),
        sheetRows.map((d) => shown.map((c) => cellValue(c, d))),
        `Приходы · ${subtitle}`,
      );
      downloadFile(s.fileName, bytes, XLSX_MIME);
      return;
    }
    // Печать и PDF — окно печати системы (PDF — «Сохранить как PDF» в нём; файлом PDF — веха В8, ТЗ 10.2).
    setPrinting(s);
  };

  useEffect(() => {
    if (!printing) return;
    const t = window.setTimeout(() => {
      printPage(() => setPrinting(null), sheetPaper(printing.format, printing.orientation, printing.margins));
    }, 50);
    return () => window.clearTimeout(t);
  }, [printing]);

  const foundRest = data
    ? [unitsText(units, data.qty), data.total_cost !== null && seeCost ? `сумма закупа ${formatMoney(data.total_cost)}` : ""].filter(Boolean)
    : [];
  const selectedLine = chosen.length
    ? [
        String(chosen.length),
        unitsText(
          units,
          Object.entries(
            chosen.flatMap((d) => d.qty_units).reduce<Record<string, number>>((a, u) => ({ ...a, [u.unit_code]: (a[u.unit_code] ?? 0) + u.qty }), {}),
          ).map(([unit_code, qty]) => ({ unit_code, qty })),
        ),
        ...(seeCost ? [`сумма закупа ${formatMoney(chosen.reduce((a, d) => a + (d.total_cost ?? 0), 0))}`] : []),
      ].filter(Boolean)
    : null;

  const filtered = chips.length > 0 || q.trim() !== "";
  const tableTop = useRef<HTMLDivElement>(null);

  return (
    <>
      <PageLead>{INFO.lead}</PageLead>
      <ListToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Поиск: номер, поставщик, товар, артикул"
        filterCount={chips.length}
        filtersOpen={panel}
        onToggleFilters={openPanel}
        columns={
          <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<DocumentSummary> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "no" }))}
            order={view.order}
            hidden={view.hidden}
            perPage={view.perPage}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: n.perPage ?? view.perPage })}
            onReset={() => saveView(null)}
          />
        }
        onShare={() => setShare(true)}
        shareCount={chosen.length || undefined}
        plus={
          can(env, INFO.draft) && !creating ? (
            <PlusButton
              label={INFO.newLabel}
              items={[
                { label: INFO.newLabel, onClick: () => void create() },
                // «Из Excel» — черновик прихода и экран загрузки в него (ADR-0028 п. 7).
                { label: "Из Excel", onClick: () => void create(true) },
              ]}
            />
          ) : undefined
        }
      />
      {panel && (
        <FilterPanel
          onClose={openPanel}
          onReset={() => {
            const d = defaultFilters(today);
            setDraft({ from: dmy(d.from), to: dmy(d.to), rest: d });
          }}
          onShow={() => {
            if (!draftFilters) return;
            setFilters(draftFilters);
            setPanel(false);
          }}
          showLabel={draftFilters ? `Показать ${draftCount ?? data?.count ?? 0} ${plural(draftCount ?? data?.count ?? 0, FORMS)}` : "Проверьте даты периода"}
        >
          <FilterField label="Период">
            {(id) => (
              <div className="uk-fp__pair">
                <input
                  id={id}
                  className="uk-fp__input"
                  inputMode="numeric"
                  placeholder="дд.мм.гггг"
                  aria-label="Период с"
                  aria-invalid={parseDmy(draft.from) === null}
                  value={draft.from}
                  onChange={(e) => setDraft({ ...draft, from: e.target.value })}
                />
                <input
                  className="uk-fp__input"
                  inputMode="numeric"
                  placeholder="дд.мм.гггг"
                  aria-label="Период по"
                  aria-invalid={parseDmy(draft.to) === null}
                  value={draft.to}
                  onChange={(e) => setDraft({ ...draft, to: e.target.value })}
                />
              </div>
            )}
          </FilterField>
          <Choice
            label="Поставщик"
            all="Все"
            value={draft.rest.supplier}
            options={suppliers.map((s) => [s.id, s.name])}
            onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, supplier: v } })}
          />
          <Choice label="Статус" all="Все" value={draft.rest.status} options={STATUSES} onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, status: v } })} />
          <Choice label="Этикетки" all="Не важно" value={draft.rest.labels} options={LABELS} onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, labels: v } })} />
          <Choice label="Как внесён" all="Все" value={draft.rest.source} options={SOURCES} onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, source: v } })} />
          <Choice
            label="Автор"
            all="Все"
            value={draft.rest.author}
            options={authors.map((a) => [a.id, a.name])}
            onChange={(v) => setDraft({ ...draft, rest: { ...draft.rest, author: v } })}
          />
        </FilterPanel>
      )}
      <FilterChips chips={chips} />
      {data && !error && <FoundLine count={`${data.count} ${plural(data.count, FORMS)}`} rest={foundRest} selected={selectedLine} />}
      <div ref={tableTop}>
        {error ? (
          <ErrorBanner message={error} onRetry={() => void load()} />
        ) : data === null ? (
          <div className="uk-table-wrap list-skeleton" aria-busy="true" aria-label="Загрузка приходов">
            <Skeleton />
            <Skeleton />
            <Skeleton />
            <Skeleton />
          </div>
        ) : rows.length === 0 && none ? (
          <div className="uk-table-wrap">
            <EmptyState
              text="Приходов пока нет"
              action={
                can(env, INFO.draft) ? (
                  <Button variant="primary" disabled={creating} onClick={() => void create()}>
                    + {INFO.newLabel}
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : rows.length === 0 ? (
          <div className="uk-table-wrap">
            <EmptyState
              text="Ничего не найдено. Измените поиск или фильтры"
              action={
                filtered ? (
                  <button
                    type="button"
                    className="uk-fp__reset"
                    onClick={() => {
                      setSearch("");
                      setQ("");
                      setFilters(EMPTY);
                    }}
                  >
                    Сбросить фильтры
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <DataTable
            caption="Приходы"
            sort={sort}
            onSortChange={setSort}
            columns={columns}
            rows={pageRows}
            rowKey={(d) => d.id}
            rowHref={(d) => stockHref("receipts", d.id)}
            rowLabel={(d) => `Приход № ${d.number}`}
            selected={selected}
            onSelect={(s) => {
              // «Выбрать все» на странице не снимает выбор на других страницах.
              const others = [...selected].filter((id) => !pageRows.some((r) => r.id === id));
              setSelected(new Set([...others, ...s]));
            }}
            order={view.order}
            hidden={view.hidden}
            minWidth={1100}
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
        )}
      </div>
      {share && (
        <ShareDialog
          title="Приходы"
          subtitle={subtitle}
          defaultFileName={fileBase}
          canExcel
          also={can(env, "stock.labels.print") ? [{ label: "Этикетки", icon: "tag", onClick: () => void (window.location.hash = stockHref("labels")) }] : undefined}
          preview={(s) => (
            <ShareSheet
              settings={s}
              storeName={env.me.store_name}
              storeLine=""
              title="Приходы"
              subtitle={subtitle}
              head={shown.map((c) => c.title)}
              rows={sheetRows.map((d) => shown.map((c) => cellText(c, d)))}
              date={dmy(today)}
              sheetName="Приходы"
            />
          )}
          onDone={done}
          onClose={() => setShare(false)}
        />
      )}
      {printing &&
        <PrintArea className="print-area--sheet">
            <style>{`@page { size: ${printing.format} ${printing.orientation}; margin: ${{ normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" }[printing.margins]}; }`}</style>
            <ShareSheet
              settings={printing}
              storeName={env.me.store_name}
              storeLine=""
              title="Приходы"
              subtitle={subtitle}
              head={shown.map((c) => c.title)}
              rows={sheetRows.map((d) => shown.map((c) => cellText(c, d)))}
              date={dmy(today)}
            />
          </PrintArea>}
    </>
  );
}

export function Choice({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <FilterField label={label}>
      {(id) => (
        <select id={id} className="uk-fp__input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{all}</option>
          {options.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      )}
    </FilterField>
  );
}
