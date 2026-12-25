import { useCallback, useEffect, useRef, useState } from "react";
import {
  SelectBox,
  Button,
  DataTable,
  ListScreen,
  FoundLine,
  FilterField,
  FilterPanel,
  Pager,
  PlusButton,
  formatMoney,
  formatPercentBp,
  formatPhone,
  plural,
  todayIso,
  sortRows,
} from "@retail/ui-kit";
import { useLink } from "../../../api/link";
import { api, type SupplierList, type SupplierRow, type SupplierView } from "../../../api/client";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { useKeptCard, useLinkedRow, useListState } from "../../../app/listState";
import { can, errorText, type StockEnv } from "../env";
import { dmy } from "../pages/ReceiptList";
import { SupplierPanel } from "./SupplierPanel";
import { PrintExport, listForm } from "../../print/PrintExport";
import { tr, trForms } from "../../../i18n";

/**
 * Поставщики (макет Suppliers, ТЗ 9.4, ADR-0016): поиск, фильтры «Город» и «Приходы», «Найдено · закуп за
 * год», таблица со сводкой приходов, ⚙, «Поделиться», «+ Новый поставщик», карточка в боковой панели.
 */

const FORMS: [string, string, string] = trForms("suppliers.forms");
const PAIRS: [string, string, string] = trForms("common.pair_forms");
const DAYS: [string, string, string] = trForms("common.day_forms");
const RECEIPTS: [string, string][] = [
  ["year", tr("suppliers.had_year")],
  ["none", tr("suppliers.none_year")],
];
const LIST = "suppliers";

interface Filters {
  city: string;
  receipts: string;
}
const EMPTY: Filters = { city: "", receipts: "" };

export function Suppliers({ env }: { env: StockEnv }) {
  const session = env.session;
  const envRef = useRef(env);
  envRef.current = env;
  const canEdit = can(env, "stock.suppliers.manage");
  const seeCost = can(env, "stock.products.view_cost");
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => EMPTY, null, EMPTY);
  const [draft, setDraft] = useState<Filters>(filters);
  // Окно фильтров показывает то, что применено: сброс и снятие таблетки меняют и его (замечание 381).
  useEffect(() => setDraft(filters), [filters]);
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
  const today = todayIso();
  useLinkedRow(data?.rows, (r) => r.supplier.id, (r) => setCard(r.supplier));
  useKeptCard(LIST, card && card !== "new" ? card.id : null, data?.rows, (r) => r.supplier.id, (r) => setCard(r.supplier));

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

  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков»: закуп — с правом.
  const known: ListColumn<SupplierRow>[] = [
    { key: "name", title: tr("common.supplier"), sortValue: (r) => r.supplier.name, text: (r) => r.supplier.name },
    { key: "contact", hideBelow: 760, title: tr("suppliers.contact"), sortValue: (r) => r.supplier.contact_name ?? "", text: (r) => r.supplier.contact_name ?? "—" },
    { key: "phone", title: tr("suppliers.phone"), text: (r) => formatPhone(r.supplier.phone) || "—" },
    { key: "city", hideBelow: 760, title: tr("suppliers.city"), sortValue: (r) => r.supplier.city ?? "", text: (r) => r.supplier.city ?? "—" },
    { key: "receipts", title: tr("suppliers.receipts_qty"), sortValue: (r) => r.receipts, text: (r) => String(r.receipts || "—"), cell: (r) => r.receipts },
    ...(seeCost
      ? [
          {
            key: "cost",
            title: tr("suppliers.purchases_year"),
            sortValue: (r: SupplierRow) => r.year_cost ?? 0,
            text: (r: SupplierRow) => (r.year_cost ? formatMoney(r.year_cost) : "—"),
            render: (r: SupplierRow) => <b>{r.year_cost ? formatMoney(r.year_cost) : "—"}</b>,
          },
        ]
      : []),
    { key: "last", hideBelow: 1000, title: tr("suppliers.last_receipt"), sortValue: (r) => r.last_receipt ?? "", text: (r) => (r.last_receipt ? dmy(r.last_receipt) : "—") },
    { key: "tax", off: true, title: tr("common.bin_iin"), text: (r) => r.supplier.tax_id ?? "—" },
    { key: "whatsapp", off: true, title: "WhatsApp", text: (r) => formatPhone(r.supplier.whatsapp) || "—" },
    {
      key: "delay",
      off: true,
      title: tr("suppliers.delay"),
      sortValue: (r) => r.supplier.payment_delay_days ?? 0,
      text: (r) => (r.supplier.payment_delay_days ? `${r.supplier.payment_delay_days} ${plural(r.supplier.payment_delay_days, DAYS)}` : "—"),
    },
    { key: "stock", off: true, title: tr("suppliers.stock_left"), align: "right", sortValue: (r) => r.stock_qty, text: (r) => (r.stock_qty ? `${r.stock_qty} ${plural(r.stock_qty, PAIRS)}` : "—"), cell: (r) => r.stock_qty },
    { key: "sold", off: true, title: tr("suppliers.sold_percent"), align: "right", sortValue: (r) => r.sold_percent ?? -1, text: (r) => (r.sold_percent === null ? "—" : formatPercentBp(r.sold_percent * 100)) },
  ];
  const { columns, view, saveView, menu, sheet } = useListColumns(LIST, known, () => setPage(0));

  // Сортировка — по всему списку, а не по странице: тот же порядок в таблице, печати и Excel (замечание 99 к b1.6).
  const rows = sortRows(data?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.supplier.id));
  const chips = [
    ...(filters.city ? [{ key: "city", label: filters.city, onRemove: () => setFilters({ ...filters, city: "" }) }] : []),
    ...(filters.receipts ? [{ key: "receipts", label: tr("suppliers.receipts_named", { receipts: RECEIPTS.find(([k]) => k === filters.receipts)?.[1].toLowerCase() ?? "" }), onRemove: () => setFilters({ ...filters, receipts: "" }) }] : []),
  ];
  const filtered = chips.length > 0 || q.trim() !== "";
  const sheetRows = chosen.length ? chosen : rows;
  const subtitle = chosen.length ? tr("suppliers.selected") : tr("common.whole_list", { count: data?.count ?? 0, count2: plural(data?.count ?? 0, FORMS) });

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
        columns: menu,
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
          key={card === "new" ? "new" : card.id}
          session={session}
          supplier={card === "new" ? null : card}
          row={card === "new" ? undefined : data?.rows.find((r) => r.supplier.id === card.id)}
          canEdit={canEdit}
          // Изменили — остаёмся на его странице, в просмотре; нового — снова список.
          onSaved={(s) => {
            setCard(card === "new" ? null : s);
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
            <PrintExport
              session={env.session}
              storeName={env.me.store_name}
              title={tr("common.suppliers")}
              subtitle={subtitle}
              forms={[
                listForm({
                  title: tr("common.suppliers"),
                  subtitle,
                  selected: chosen.length > 0,
                  fileName: tr("suppliers.file", { today: dmy(today) }),
                  table: sheet(sheetRows),
                }),
              ]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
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
