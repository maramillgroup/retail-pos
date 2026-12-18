import { useCallback, useEffect, useRef, useState } from "react";
import {
  SelectBox,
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
  XLSX_MIME,
  buildXlsx,
  downloadFile,
  formatMoney,
  formatPhone,
  plural,
  todayIso,
  type Cell,
  type Column,
  type ShareSettings,
  outputSheet,
  sheetPaper,
  sortRows,
} from "@retail/ui-kit";
import { api, type SupplierList, type SupplierRow, type SupplierView } from "../../../api/client";
import { useListState } from "../../../app/listState";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { dmy } from "../pages/ReceiptList";
import { SupplierPanel } from "./SupplierPanel";
import { PrintArea } from "../../../app/PrintArea";

/**
 * Поставщики (макет Suppliers, ТЗ 9.4, ADR-0016): поиск, фильтры «Город» и «Приходы», «Найдено · закуп за
 * год», таблица со сводкой приходов, ⚙, «Поделиться», «+ Новый поставщик», карточка в боковой панели.
 */

const FORMS: [string, string, string] = ["поставщик", "поставщика", "поставщиков"];
const RECEIPTS: [string, string][] = [
  ["year", "Были за год"],
  ["none", "Не было за год"],
];
const LIST = "suppliers";

interface Filters {
  city: string;
  receipts: string;
}

export function Suppliers({ env }: { env: StockEnv }) {
  const session = env.session;
  const envRef = useRef(env);
  envRef.current = env;
  const canEdit = can(env, "stock.suppliers.manage");
  const seeCost = can(env, "stock.products.view_cost");
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => ({ city: "", receipts: "" }));
  const [draft, setDraft] = useState<Filters>(filters);
  const [panelOpen, setPanelOpen] = useState(false);
  // «Показать N поставщиков» — как в других списках (замечание 71 к b1.2).
  const [draftCount, setDraftCount] = useState<number | null>(null);
  const [q, setQ] = useState(search);
  const [data, setData] = useState<SupplierList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [card, setCard] = useState<SupplierView | "new" | null>(null);
  const [share, setShare] = useState(false);
  const [printing, setPrinting] = useState<ShareSettings | null>(null);
  const today = todayIso();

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
      const d = await api.supplierList(session, { q: q.trim() || null, city: filters.city || null, receipts: filters.receipts || null });
      if (my !== loadSeq.current) return;
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.supplier.id)).map((r) => r.supplier.id)));
      setPage(0);
    } catch (e) {
      if (my !== loadSeq.current) return;
      const t = errorText(envRef.current, e, "Не удалось загрузить поставщиков");
      if (t) setError(t);
    }
  }, [session, q, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!panelOpen) return;
    let live = true;
    const t = window.setTimeout(() => {
      void api
        .supplierList(session, { q: q.trim() || null, city: draft.city || null, receipts: draft.receipts || null })
        .then((d) => live && setDraftCount(d.rows.length))
        .catch(() => live && setDraftCount(null));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [panelOpen, draft, session, q]);

  const columns: Column<SupplierRow>[] = [
    { key: "name", title: "Поставщик", sortValue: (r) => r.supplier.name, render: (r) => r.supplier.name },
    { key: "tax", title: "БИН / ИИН", render: (r) => r.supplier.tax_id ?? "—" },
    { key: "contact", title: "Контакт", sortValue: (r) => r.supplier.contact_name ?? "", render: (r) => r.supplier.contact_name ?? "—" },
    { key: "phone", title: "Телефон", render: (r) => formatPhone(r.supplier.phone) || "—" },
    { key: "city", title: "Город", sortValue: (r) => r.supplier.city ?? "", render: (r) => r.supplier.city ?? "—" },
    { key: "receipts", title: "Приходов", sortValue: (r) => r.receipts, render: (r) => r.receipts || "—" },
    ...(seeCost
      ? [
          {
            key: "cost",
            title: "Закуп за год",
            sortValue: (r: SupplierRow) => r.year_cost ?? 0,
            render: (r: SupplierRow) => <span style={{ fontWeight: 600 }}>{r.year_cost ? formatMoney(r.year_cost) : "—"}</span>,
          },
        ]
      : []),
    { key: "last", title: "Последний приход", sortValue: (r) => r.last_receipt ?? "", render: (r) => (r.last_receipt ? dmy(r.last_receipt) : "—") },
  ];
  const [view, setView] = useState<ListView>(() => {
    const d = { order: columns.map((c) => c.key), hidden: [] as string[], perPage: 50 };
    const saved = prefs.listView(LIST);
    return saved ? { order: [...saved.order.filter((k) => d.order.includes(k)), ...d.order.filter((k) => !saved.order.includes(k))], hidden: saved.hidden, perPage: saved.perPage } : d;
  });
  const saveView = (v: ListView | null) => {
    setView(v ?? { order: columns.map((c) => c.key), hidden: [], perPage: 50 });
    prefs.saveListView(LIST, v);
    setPage(0);
  };

  // Сортировка — по всему списку, а не по странице: тот же порядок в таблице, печати и Excel (замечание 99 к b1.6).
  const rows = sortRows(data?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.supplier.id));
  const chips = [
    ...(filters.city ? [{ key: "city", label: filters.city, onRemove: () => setFilters({ ...filters, city: "" }) }] : []),
    ...(filters.receipts ? [{ key: "receipts", label: `Приходы: ${RECEIPTS.find(([k]) => k === filters.receipts)?.[1].toLowerCase() ?? ""}`, onRemove: () => setFilters({ ...filters, receipts: "" }) }] : []),
  ];
  const filtered = chips.length > 0 || q.trim() !== "";
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<SupplierRow> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = chosen.length ? chosen : rows;
  const cellText = (c: Column<SupplierRow>, r: SupplierRow): string => (c.key === "cost" ? (r.year_cost ? formatMoney(r.year_cost) : "—") : String(c.render(r) ?? ""));
  const cellValue = (c: Column<SupplierRow>, r: SupplierRow): Cell => (c.key === "cost" ? (r.year_cost === null ? null : r.year_cost / 100) : c.key === "receipts" ? r.receipts : cellText(c, r));
  const subtitle = chosen.length ? "Выбранные поставщики" : `Весь список · ${data?.count ?? 0} ${plural(data?.count ?? 0, FORMS)}`;

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output === "save" && s.file === "xlsx") {
      downloadFile(s.fileName, buildXlsx("Поставщики", shown.map((c) => c.title), sheetRows.map((r) => shown.map((c) => cellValue(c, r))), `Поставщики · ${subtitle}`), XLSX_MIME);
      return;
    }
    setPrinting(s);
  };
  useEffect(() => {
    if (!printing) return;
    const t = window.setTimeout(() => {
      outputSheet(printing, sheetPaper(printing.format, printing.orientation, printing.margins), () => setPrinting(null), setError);
    }, 50);
    return () => window.clearTimeout(t);
  }, [printing]);

  const sheet = (s: ShareSettings) => (
    <ShareSheet
      settings={s}
      storeName={env.me.store_name}
      storeLine=""
      title="Поставщики"
      subtitle={subtitle}
      head={shown.map((c) => c.title)}
      rows={sheetRows.map((r) => shown.map((c) => cellText(c, r)))}
      date={dmy(today)}
      stamp
      sheetName="Поставщики"
    />
  );

  return (
    <>
      <PageLead>Поставщики товара: реквизиты и контакты. Поставщик выбирается в приходе; по нему видны приходы и сумма закупа</PageLead>
      <ListToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Поиск: название, БИН, контакт, телефон"
        filterCount={chips.length}
        filtersOpen={panelOpen}
        onToggleFilters={() => {
          if (!panelOpen) setDraft(filters);
          setPanelOpen(!panelOpen);
        }}
        columns={
          <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<SupplierRow> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "name" }))}
            order={view.order}
            hidden={view.hidden}
            perPage={view.perPage}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: n.perPage ?? view.perPage })}
            onReset={() => saveView(null)}
          />
        }
        onShare={() => setShare(true)}
        shareCount={chosen.length || undefined}
        plus={canEdit ? <PlusButton label="Новый поставщик" items={[{ label: "Новый поставщик", onClick: () => setCard("new") }]} /> : undefined}
      />
      {panelOpen && (
        <FilterPanel
          onClose={() => setPanelOpen(false)}
          onReset={() => setDraft({ city: "", receipts: "" })}
          onShow={() => {
            setFilters(draft);
            setPanelOpen(false);
          }}
          showLabel={`Показать ${draftCount ?? data?.rows.length ?? 0} ${plural(draftCount ?? data?.rows.length ?? 0, FORMS)}`}
        >
          <FilterField label="Город">
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.target.value })}>
                <option value="">Все</option>
                {(data?.cities ?? []).map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </SelectBox>
            )}
          </FilterField>
          <FilterField label="Приходы">
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.receipts} onChange={(e) => setDraft({ ...draft, receipts: e.target.value })}>
                <option value="">Любые</option>
                {RECEIPTS.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </SelectBox>
            )}
          </FilterField>
        </FilterPanel>
      )}
      <FilterChips chips={chips} />
      {data && !error && (
        <FoundLine
          filtered={filtered}
          count={`${data.count} ${plural(data.count, FORMS)}`}
          rest={data.year_cost !== null && seeCost ? [`сумма закупок за год ${formatMoney(data.year_cost)}`] : []}
          selected={chosen.length ? [String(chosen.length)] : null}
        />
      )}
      {error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : data === null ? (
        <div className="uk-table-wrap list-skeleton" aria-busy="true" aria-label="Загрузка поставщиков">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : rows.length === 0 ? (
        <div className="uk-table-wrap">
          {filtered ? (
            <EmptyState
              text="Ничего не найдено. Измените поиск или фильтры"
              action={
                <button
                  type="button"
                  className="uk-fp__reset"
                  onClick={() => {
                    setSearch("");
                    setQ("");
                    setFilters({ city: "", receipts: "" });
                  }}
                >
                  {chips.length ? "Сбросить фильтры" : "Очистить поиск"}
                </button>
              }
            />
          ) : (
            <EmptyState
              text="Поставщиков пока нет"
              action={
                canEdit ? (
                  <Button variant="primary" onClick={() => setCard("new")}>
                    + Новый поставщик
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>
      ) : (
        <DataTable
          caption="Поставщики"
          sort={sort}
          onSortChange={setSort}
          columns={columns}
          rows={pageRows}
          rowKey={(r) => r.supplier.id}
          onRowClick={(r) => setCard(r.supplier)}
          rowLabel={(r) => r.supplier.name}
          selected={selected}
          onSelect={(s) => {
            const others = [...selected].filter((id) => !pageRows.some((r) => r.supplier.id === id));
            setSelected(new Set([...others, ...s]));
          }}
          order={view.order}
          onReorder={(order) => saveView({ ...view, order })}
          hidden={view.hidden}
          minWidth={900}
          footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, FORMS)} onPage={setPage} />}
        />
      )}
      {card && (
        <SupplierPanel
          session={session}
          supplier={card === "new" ? null : card}
          receipts={card === "new" ? 0 : (rows.find((r) => r.supplier.id === card.id)?.receipts ?? 0)}
          canEdit={canEdit}
          onSaved={() => {
            setCard(null);
            void load();
          }}
          onDeleted={() => {
            setCard(null);
            void load();
          }}
          onClose={() => setCard(null)}
        />
      )}
      {share && (
        <ShareDialog title="Поставщики" subtitle={subtitle} defaultFileName={`Поставщики_${dmy(today)}`} canExcel preview={sheet} onDone={done} onClose={() => setShare(false)} />
      )}
      {printing &&
        <PrintArea className="print-area--sheet">
            <style>{`@page { size: ${printing.format} ${printing.orientation}; margin: ${{ normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" }[printing.margins]}; }`}</style>
            {sheet(printing)}
          </PrintArea>}
    </>
  );
}
