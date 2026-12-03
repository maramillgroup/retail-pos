import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DataTable,
  DateField,
  EmptyState,
  ErrorBanner,
  FilterChips,
  FilterPanel,
  ListToolbar,
  Pager,
  Select,
  ShareSheet,
  Skeleton,
  StatusPill,
  buildXlsx,
  downloadFile,
  formatMoney,
  isoToRu,
  plural,
  todayIso,
  XLSX_MIME,
  type Cell,
  type Column,
} from "@retail/ui-kit";
import { api, type DocKind, type DocumentFilter, type DocumentList, type DocumentSummary, type References, type SupplierView } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, stockHref } from "../kinds";
import { currentMonth, productsCount, qtyUnit, qtyUnits, shortDateTime, statusKind, statusText, unitForms } from "../view";

const PAGE = 50;

type Filters = Partial<DocumentFilter>;

const PLACEHOLDER: Record<DocKind, string> = {
  receipts: "Поиск: номер, поставщик, товар, артикул",
  writeoffs: "Поиск: номер, товар, артикул, причина",
  revaluations: "Номер, причина, товар",
};

const LEAD: Record<DocKind, string> = {
  receipts: "Поступление товара от поставщиков. Проведённый приход увеличивает остатки и формирует себестоимость товара",
  writeoffs: "Списание товара: брак, порча, недостача, использование для нужд магазина. Себестоимость списанного относится на расходы",
  revaluations: "Изменение цены продажи товара в наличии: уценка, конец сезона, новая закупочная цена. Количество товара не меняется",
};

const SOURCE_TEXT: Record<string, string> = { manual: "Вручную", excel: "Из Excel", photo_ai: "По фото (ИИ)" };

function hiddenKey(kind: DocKind) {
  return `uchet.cols.${kind}`;
}

function loadHidden(kind: DocKind): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(hiddenKey(kind)) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Дата документа и время создания: «20.11, 11:40». */
function docWhen(d: DocumentSummary): string {
  const t = shortDateTime(d.created_at);
  const [, time] = t.split(", ");
  const [y, m, day] = d.doc_date.split("-");
  const year = Number(y) === new Date().getFullYear() ? "" : `.${y}`;
  return `${day}.${m}${year}, ${time ?? ""}`;
}

/** Список документов вида (макеты ReceiptList, Writeoff, RevalueList). */
export function DocList({ env, kind }: { env: StockEnv; kind: DocKind }) {
  const info = KINDS[kind];
  const month = useMemo(() => currentMonth(), []);
  const [filters, setFilters] = useState<Filters>({ from: month.from, to: month.to });
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<DocumentList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  const [share, setShare] = useState(false);
  const [refs, setRefs] = useState<References | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState<string[]>(() => loadHidden(kind));
  const [page, setPage] = useState(0);

  useCrumbs([{ label: "Склад", href: stockHref("receipts") }, { label: info.tab }]);

  useEffect(() => {
    const t = window.setTimeout(() => setQ(search.trim()), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.documents(env.session, kind, { ...filters, q: q || null }));
      setPage(0);
    } catch (e) {
      const t = errorText(env, e, "Не удалось загрузить документы");
      if (t) setError(t);
    }
  }, [env, kind, filters, q]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    api.references(env.session).then(setRefs).catch(() => undefined);
    if (kind === "receipts") api.suppliers(env.session).then(setSuppliers).catch(() => undefined);
  }, [env.session, kind]);

  const forms = useMemo(() => unitForms(refs), [refs]);
  const reasons = (refs?.reasons ?? []).filter((r) => r.operation === (kind === "revaluations" ? "revalue" : "writeoff"));
  const set = (patch: Filters) => setFilters((f) => ({ ...f, ...patch }));

  const create = async () => {
    setError(null);
    try {
      const d = await api.createDocument(env.session, kind, {
        version: null,
        doc_date: todayIso(),
        supplier_id: null,
        supplier_doc_no: null,
        supplier_doc_date: null,
        reason_id: null,
        comment: null,
        lines: [],
      });
      window.location.hash = stockHref(kind, d.id);
    } catch (e) {
      const t = errorText(env, e, "Не удалось создать документ");
      if (t) setError(t);
    }
  };

  // Таблетки активных фильтров с ×.
  const chips: { key: string; label: string; onRemove: () => void }[] = [];
  if (filters.from || filters.to) {
    const isMonth = filters.from === month.from && filters.to === month.to;
    chips.push({
      key: "period",
      label: isMonth ? month.label : `${isoToRu(filters.from) || "…"} — ${isoToRu(filters.to) || "…"}`,
      onRemove: () => set({ from: null, to: null }),
    });
  }
  if (filters.status) chips.push({ key: "status", label: filters.status === "draft" ? "Черновики" : "Проведённые", onRemove: () => set({ status: null }) });
  if (filters.supplier_id)
    chips.push({ key: "supplier", label: suppliers.find((s) => s.id === filters.supplier_id)?.name ?? "Поставщик", onRemove: () => set({ supplier_id: null }) });
  if (filters.labels)
    chips.push({ key: "labels", label: filters.labels === "printed" ? "Этикетки напечатаны" : "Этикетки не напечатаны", onRemove: () => set({ labels: null }) });
  if (filters.source) chips.push({ key: "source", label: SOURCE_TEXT[filters.source] ?? filters.source, onRemove: () => set({ source: null }) });
  if (filters.author_id)
    chips.push({ key: "author", label: data?.authors.find((a) => a.id === filters.author_id)?.name ?? "Автор", onRemove: () => set({ author_id: null }) });
  if (filters.reason_id) chips.push({ key: "reason", label: reasons.find((r) => r.id === filters.reason_id)?.name ?? "Причина", onRemove: () => set({ reason_id: null }) });
  if (filters.photo !== undefined && filters.photo !== null)
    chips.push({ key: "photo", label: filters.photo ? "С фото" : "Без фото", onRemove: () => set({ photo: null }) });

  const no: Column<DocumentSummary> = { key: "number", title: "№", sortValue: (d) => d.number, render: (d) => <b>№ {d.number}</b> };
  const when: Column<DocumentSummary> = { key: "date", title: "Дата", sortValue: (d) => `${d.doc_date} ${d.created_at}`, render: docWhen };
  const status: Column<DocumentSummary> = {
    key: "status",
    title: "Статус",
    sortValue: (d) => d.status,
    render: (d) => <StatusPill kind={statusKind(d.status)}>{statusText(d.doc_type, d.status)}</StatusPill>,
  };
  const author: Column<DocumentSummary> = { key: "author", title: "Автор", sortValue: (d) => d.author, render: (d) => d.author };
  const items: Column<DocumentSummary> = {
    key: "items",
    title: "Товары",
    wrap: true,
    render: (d) => (
      <span className="cell-lines">
        {d.items.map((x) => (
          <span key={x}>{x}</span>
        ))}
      </span>
    ),
  };
  const reasonCol: Column<DocumentSummary> = { key: "reason", title: "Причина", wrap: true, sortValue: (d) => d.reasons, render: (d) => d.reasons || "—" };

  const columns: Column<DocumentSummary>[] =
    kind === "receipts"
      ? [
          no,
          when,
          {
            key: "types",
            title: "Типы товаров",
            wrap: true,
            render: (d) => d.type_qty.map((t) => `${t.name} ${qtyUnit(t.qty, t.unit_code, forms)}`).join(" · ") || "—",
          },
          { key: "qty", title: "Кол-во", wrap: true, sortValue: (d) => d.total_qty, render: (d) => `${productsCount(d.product_count)} · ${qtyUnits(d.qty_units, forms) || "0"}` },
          ...(data?.total_cost !== null
            ? [{ key: "cost", title: "Сумма закупа", sortValue: (d: DocumentSummary) => d.total_cost ?? 0, render: (d: DocumentSummary) => <b>{formatMoney(d.total_cost ?? 0)}</b> }]
            : []),
          { key: "sale", title: "В ценах продажи", sortValue: (d) => d.total_sale, render: (d) => formatMoney(d.total_sale) },
          { key: "labels", title: "Этикетки", render: (d) => (d.status !== "posted" ? "—" : d.labels_printed ? "Напечатаны" : "Не напечатаны") },
          status,
        ]
      : kind === "writeoffs"
        ? [
            no,
            when,
            reasonCol,
            { key: "qty", title: "Кол-во", sortValue: (d) => d.total_qty, render: (d) => d.total_qty },
            items,
            ...(data?.total_cost !== null
              ? [
                  {
                    key: "sum",
                    title: "Сумма",
                    sortValue: (d: DocumentSummary) => d.total_cost ?? 0,
                    render: (d: DocumentSummary) => <b className="neg">{formatMoney(-(d.total_cost ?? 0))}</b>,
                  },
                ]
              : []),
            { key: "photo", title: "Фото", render: (d) => (d.photo_count ? `${d.photo_count} фото` : "—") },
            status,
            author,
          ]
        : [
            no,
            when,
            reasonCol,
            { key: "qty", title: "Кол-во", sortValue: (d) => d.total_qty, render: (d) => d.total_qty },
            items,
            {
              key: "change",
              title: "Изменение",
              sortValue: (d) => d.total_change ?? 0,
              render: (d) => <b className={(d.total_change ?? 0) < 0 ? "neg" : "pos"}>{formatMoney(d.total_change ?? 0, true)}</b>,
            },
            status,
            author,
          ];

  const rows = data?.rows ?? [];
  const pageRows = rows.slice(page * PAGE, (page + 1) * PAGE);
  const shownCols = columns.filter((c) => !hidden.includes(c.key));
  const found = data ? `${data.count} ${plural(data.count, info.forms)}` : "";
  const qtyText = data ? qtyUnits(data.qty, forms) : "";
  const tail =
    !data
      ? ""
      : kind === "receipts"
        ? data.total_cost !== null
          ? ` · сумма закупа ${formatMoney(data.total_cost)}`
          : ""
        : kind === "writeoffs"
          ? data.total_cost !== null
            ? ` · ${formatMoney(-data.total_cost)} по себестоимости`
            : ""
          : ` · изменение ${formatMoney(data.total_change ?? 0, true)} в ценах продажи`;

  const exportRows = (selected.size > 0 ? rows.filter((r) => selected.has(r.id)) : rows).map((r) =>
    shownCols.map((c): Cell => {
      if (c.key === "number") return r.number;
      if (c.key === "cost" || c.key === "sum") return r.total_cost === null ? null : Math.round(r.total_cost / 100);
      if (c.key === "sale") return Math.round(r.total_sale / 100);
      if (c.key === "change") return Math.round((r.total_change ?? 0) / 100);
      if (c.key === "qty") return r.total_qty;
      if (c.key === "items") return r.items.join("; ");
      const v = c.render(r);
      return typeof v === "string" || typeof v === "number" ? v : String(v ?? "");
    }),
  );

  return (
    <>
      <p className="page__lead">{LEAD[kind]}</p>
      <ListToolbar
        search={search}
        onSearch={setSearch}
        placeholder={PLACEHOLDER[kind]}
        filterCount={chips.length}
        filtersOpen={panel}
        onToggleFilters={() => setPanel(!panel)}
        columns={columns.map((c) => ({ key: c.key, title: c.title }))}
        hidden={hidden}
        onHidden={(h) => {
          setHidden(h);
          try {
            window.localStorage.setItem(hiddenKey(kind), JSON.stringify(h));
          } catch {
            /* без хранилища — только до перезапуска */
          }
        }}
        onShare={() => setShare(true)}
        plusLabel={info.newLabel}
        plusItems={
          can(env, info.draft)
            ? kind === "receipts"
              ? [
                  { label: "Новый приход", onClick: () => void create() },
                  { label: "Из Excel", onClick: () => undefined, soon: true },
                  { label: "По фото накладной", onClick: () => undefined, soon: true },
                ]
              : [{ label: info.newLabel, onClick: () => void create() }]
            : []
        }
      />
      {panel && (
        <FilterPanel
          onReset={() => setFilters({})}
          onShow={() => setPanel(false)}
          showLabel={data ? `Показать ${found}` : "Показать"}
        >
          <div className="period">
            <DateField label="Период" value={filters.from ?? ""} onChange={(v) => set({ from: v || null })} />
            <DateField label="Период по" hideLabel value={filters.to ?? ""} onChange={(v) => set({ to: v || null })} />
          </div>
          {kind === "receipts" && (
            <Select label="Поставщик" value={filters.supplier_id ?? ""} onChange={(e) => set({ supplier_id: e.target.value || null })}>
              <option value="">Все</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
          {kind !== "receipts" && (
            <Select label="Причина" value={filters.reason_id ?? ""} onChange={(e) => set({ reason_id: e.target.value || null })}>
              <option value="">Все</option>
              {reasons.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          )}
          <Select label="Статус" value={filters.status ?? ""} onChange={(e) => set({ status: e.target.value || null })}>
            <option value="">Все</option>
            <option value="draft">Черновик</option>
            <option value="posted">{statusText(info.docType, "posted")}</option>
          </Select>
          {kind === "receipts" && (
            <>
              <Select label="Этикетки" value={filters.labels ?? ""} onChange={(e) => set({ labels: e.target.value || null })}>
                <option value="">Не важно</option>
                <option value="printed">Напечатаны</option>
                <option value="not_printed">Не напечатаны</option>
              </Select>
              <Select label="Как внесён" value={filters.source ?? ""} onChange={(e) => set({ source: e.target.value || null })}>
                <option value="">Все</option>
                <option value="manual">Вручную</option>
                <option value="excel">Из Excel</option>
                <option value="photo_ai">По фото (ИИ)</option>
              </Select>
            </>
          )}
          {kind === "writeoffs" && (
            <Select
              label="Фото"
              value={filters.photo === true ? "yes" : filters.photo === false ? "no" : ""}
              onChange={(e) => set({ photo: e.target.value === "yes" ? true : e.target.value === "no" ? false : null })}
            >
              <option value="">Не важно</option>
              <option value="yes">С фото</option>
              <option value="no">Без фото</option>
            </Select>
          )}
          <Select label="Автор" value={filters.author_id ?? ""} onChange={(e) => set({ author_id: e.target.value || null })}>
            <option value="">Все</option>
            {(data?.authors ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </FilterPanel>
      )}
      <FilterChips chips={chips} />
      {data && (
        <div className="list-status">
          <span role="status">
            Найдено: <strong>{found}</strong>
            {qtyText ? ` · ${qtyText}` : ""}
            {tail}
          </span>
          {selected.size > 0 && <span className="list-status__sel">Выбрано: {selected.size}</span>}
        </div>
      )}
      {error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : data === null ? (
        <div className="uk-card skeleton-rows" aria-busy="true">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : rows.length === 0 ? (
        <div className="uk-card">
          <EmptyState
            text={chips.length || q ? "Ничего не найдено. Измените фильтры или поиск" : `Документов пока нет. ${can(env, info.draft) ? "Нажмите «+»" : ""}`.trim()}
          />
        </div>
      ) : (
        <div className="uk-card list-card">
          <DataTable
            caption={`${info.tab}: документы`}
            columns={columns}
            hidden={hidden}
            rows={pageRows}
            rowKey={(d) => d.id}
            rowHref={(d) => stockHref(kind, d.id)}
            rowLabel={(d) => `${info.title} № ${d.number}`}
            selected={selected}
            onSelect={setSelected}
            minWidth={1000}
          />
          <Pager page={page} pageSize={PAGE} total={rows.length} onPage={setPage} />
        </div>
      )}
      {share && (
        <ShareSheet
          title={kind === "receipts" ? "Приходы" : kind === "writeoffs" ? "Списания" : "Переоценки"}
          subtitle={selected.size > 0 ? `Выбрано: ${selected.size}` : `Найдено: ${found}`}
          onPrint={() => {
            setShare(false);
            window.setTimeout(() => window.print(), 50);
          }}
          onExcel={() => {
            downloadFile(
              `${info.tab}-${todayIso()}.xlsx`,
              buildXlsx(info.tab, shownCols.map((c) => c.title), exportRows),
              XLSX_MIME,
            );
            setShare(false);
          }}
          extra={
            kind === "receipts" && can(env, "stock.labels.print") ? (
              <a className="uk-sheet__act" href={stockHref("labels")}>
                Этикетки
              </a>
            ) : undefined
          }
          onClose={() => setShare(false)}
        />
      )}
    </>
  );
}
