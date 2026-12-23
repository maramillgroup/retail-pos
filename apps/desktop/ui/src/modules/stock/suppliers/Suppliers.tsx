import { useCallback, useEffect, useRef, useState } from "react";
import {
  SelectBox,
  Button,
  ColumnsMenu,
  DataTable,
  ListScreen,
  FoundLine,
  FilterField,
  FilterPanel,
  Pager,
  PlusButton,
  ShareDialog,
  ShareSheet,
  XLSX_MIME,
  buildXlsx,
  outputFile,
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
import { useLink } from "../../../api/link";
import { api, type SupplierList, type SupplierRow, type SupplierView } from "../../../api/client";
import { useListState } from "../../../app/listState";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { dmy } from "../pages/ReceiptList";
import { SupplierPanel } from "./SupplierPanel";
import { PrintArea } from "../../../app/PrintArea";
import { tr, trForms } from "../../../i18n";

/**
 * Поставщики (макет Suppliers, ТЗ 9.4, ADR-0016): поиск, фильтры «Город» и «Приходы», «Найдено · закуп за
 * год», таблица со сводкой приходов, ⚙, «Поделиться», «+ Новый поставщик», карточка в боковой панели.
 */

const FORMS: [string, string, string] = trForms("suppliers.forms");
const RECEIPTS: [string, string][] = [
  ["year", tr("suppliers.had_year")],
  ["none", tr("suppliers.none_year")],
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
  const link = useLink();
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
      const t = errorText(envRef.current, e, tr("suppliers.load_failed"));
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
    { key: "name", title: tr("common.supplier"), sortValue: (r) => r.supplier.name, render: (r) => r.supplier.name },
    { key: "tax", hideBelow: 900, title: tr("common.bin_iin"), render: (r) => r.supplier.tax_id ?? "—" },
    { key: "contact", hideBelow: 760, title: tr("suppliers.contact"), sortValue: (r) => r.supplier.contact_name ?? "", render: (r) => r.supplier.contact_name ?? "—" },
    { key: "phone", title: tr("suppliers.phone"), render: (r) => formatPhone(r.supplier.phone) || "—" },
    { key: "city", hideBelow: 760, title: tr("suppliers.city"), sortValue: (r) => r.supplier.city ?? "", render: (r) => r.supplier.city ?? "—" },
    { key: "receipts", title: tr("suppliers.receipts_qty"), sortValue: (r) => r.receipts, render: (r) => r.receipts || "—" },
    ...(seeCost
      ? [
          {
            key: "cost",
            title: tr("suppliers.purchases_year"),
            sortValue: (r: SupplierRow) => r.year_cost ?? 0,
            render: (r: SupplierRow) => <b>{r.year_cost ? formatMoney(r.year_cost) : "—"}</b>,
          },
        ]
      : []),
    { key: "last", hideBelow: 1000, title: tr("suppliers.last_receipt"), sortValue: (r) => r.last_receipt ?? "", render: (r) => (r.last_receipt ? dmy(r.last_receipt) : "—") },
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
    ...(filters.receipts ? [{ key: "receipts", label: tr("suppliers.receipts_named", { receipts: RECEIPTS.find(([k]) => k === filters.receipts)?.[1].toLowerCase() ?? "" }), onRemove: () => setFilters({ ...filters, receipts: "" }) }] : []),
  ];
  const filtered = chips.length > 0 || q.trim() !== "";
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<SupplierRow> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = chosen.length ? chosen : rows;
  const cellText = (c: Column<SupplierRow>, r: SupplierRow): string => (c.key === "cost" ? (r.year_cost ? formatMoney(r.year_cost) : "—") : String(c.render(r) ?? ""));
  const cellValue = (c: Column<SupplierRow>, r: SupplierRow): Cell => (c.key === "cost" ? (r.year_cost === null ? null : r.year_cost / 100) : c.key === "receipts" ? r.receipts : cellText(c, r));
  const subtitle = chosen.length ? tr("suppliers.selected") : tr("common.whole_list", { count: data?.count ?? 0, count2: plural(data?.count ?? 0, FORMS) });

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      outputFile(s, s.fileName, buildXlsx(tr("common.suppliers"), shown.map((c) => c.title), sheetRows.map((r) => shown.map((c) => cellValue(c, r))), tr("suppliers.subtitle", { subtitle })), XLSX_MIME);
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
      title={tr("common.suppliers")}
      subtitle={subtitle}
      head={shown.map((c) => c.title)}
      rows={sheetRows.map((r) => shown.map((c) => cellText(c, r)))}
      date={dmy(today)}
      stamp
      sheetName={tr("common.suppliers")}
    />
  );

  return (
    <ListScreen
      offline={link.offline}
      lead={tr("suppliers.lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("suppliers.search"),
        filterCount: chips.length,
        filtersOpen: panelOpen,
        onToggleFilters: () => {
          if (!panelOpen) setDraft(filters);
          setPanelOpen(!panelOpen);
        },
        columns: (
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
        ),
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: canEdit ? <PlusButton label={tr("suppliers.new")} items={[{ label: tr("suppliers.new"), onClick: () => setCard("new") }]} /> : undefined,
      }}
      filters={
        panelOpen && (
          <FilterPanel
            onClose={() => setPanelOpen(false)}
            onReset={() => setDraft({ city: "", receipts: "" })}
            canReset={Boolean(draft.city || draft.receipts)}
            onShow={() => {
              setFilters(draft);
              setPanelOpen(false);
            }}
            showLabel={tr("common.show_count", { count: draftCount ?? data?.rows.length ?? 0, count2: plural(draftCount ?? data?.rows.length ?? 0, FORMS) })}
          >
            <FilterField label={tr("suppliers.city")}>
              {(id) => (
                <SelectBox id={id} className="uk-fp__input" value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.target.value })}>
                  <option value="">{tr("kit.all")}</option>
                  {(data?.cities ?? []).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </SelectBox>
              )}
            </FilterField>
            <FilterField label={tr("common.receipts")}>
              {(id) => (
                <SelectBox id={id} className="uk-fp__input" value={draft.receipts} onChange={(e) => setDraft({ ...draft, receipts: e.target.value })}>
                  <option value="">{tr("common.any_plural")}</option>
                  {RECEIPTS.map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </SelectBox>
              )}
            </FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        data && (
          <FoundLine
            filtered={filtered}
            count={`${data.count} ${plural(data.count, FORMS)}`}
            rest={data.year_cost !== null && seeCost ? [tr("suppliers.year_cost", { yearCost: formatMoney(data.year_cost) })] : []}
            selected={chosen.length ? [String(chosen.length)] : null}
          />
        )
      }
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("suppliers.loading")}
      empty={rows.length === 0}
      filtered={filtered}
      emptyText={tr("suppliers.none_yet")}
      emptyAction={
        canEdit ? (
          <Button variant="primary" onClick={() => setCard("new")}>
            {tr("common.new_supplier_plus")}
          </Button>
        ) : undefined
      }
      onClear={() => {
        setSearch("");
        setQ("");
        setFilters({ city: "", receipts: "" });
      }}
      after={
        <>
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
        <ShareDialog title={tr("common.suppliers")} subtitle={subtitle} defaultFileName={tr("suppliers.file", { today: dmy(today) })} canExcel preview={sheet} onDone={done} onClose={() => setShare(false)} />
      )}
      {printing &&
        <PrintArea className="uk-print-area--sheet">
            <style>{`@page { size: ${printing.format} ${printing.orientation}; margin: ${{ normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" }[printing.margins]}; }`}</style>
            {sheet(printing)}
          </PrintArea>}
        </>
      }
    >
        <DataTable
          caption={tr("common.suppliers")}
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
          minWidth={520}
          footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, FORMS)} onPage={setPage} />}
        />
    </ListScreen>
  );
}
