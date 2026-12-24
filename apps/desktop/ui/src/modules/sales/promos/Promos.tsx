import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  DataTable,
  DateField,
  FilterField,
  FilterPanel,
  FoundLine,
  ListScreen,
  Pager,
  PickList,
  PlusButton,
  StatusPill,
  dateError,
  dmy,
  filtersDiffer,
  formatMoney,
  parseDmy,
  plural,
  sortRows,
  todayIso,
} from "@retail/ui-kit";
import { api, type PromoRow, type PromoSales } from "../../../api/client";
import { useLink } from "../../../api/link";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { useListState } from "../../../app/listState";
import { PrintExport, listForm } from "../../print/PrintExport";
import { errorText, type StockEnv } from "../../stock/env";
import { PromoPanel } from "./PromoPanel";
import { PROMO_KINDS, STATUSES, appliesText, discountText, kindText, matches, periodText, statusText, statusTone, type PromoFilters } from "./model";
import { tr, trForms } from "../../../i18n";

const LIST = "sales.promos";
const FORMS: [string, string, string] = trForms("promos.promo_forms");
const GOODS: [string, string, string] = trForms("promos.goods_forms");
const PAIRS: [string, string, string] = trForms("common.pair_forms");
const ALL: PromoFilters = { status: "", kind: "", from: "", to: "" };
/** Первый заход — «Действуют и запланированы» (макет Promos), дальше выбор сотрудника. */
const DEFAULTS: PromoFilters = { ...ALL, status: "live" };
const STATUS_OPTIONS: [string, string][] = [["", tr("kit.all")], ["live", tr("promos.live")], ...STATUSES];
const KIND_OPTIONS: [string, string][] = [["", tr("common.any")], ...PROMO_KINDS];

type Row = PromoRow & { sales: PromoSales | undefined };

/** Дата фильтра: в поле — «дд.мм.гггг», применяется — «гггг-мм-дд». */
const shown = (iso: string) => (iso ? dmy(iso) : "");

/**
 * «Продажи › Акции» (макет Promos; ТЗ §9.3, ADR-0065): список с фильтрами «Статус», «Тип», «Период», «+ Новая акция».
 * Продажи по акции — от кассы, за вычетом возвратов.
 */
export function Promos({ env }: { env: StockEnv }) {
  const session = env.session;
  const envRef = useRef(env);
  envRef.current = env;
  const link = useLink();
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<PromoFilters>(LIST, () => DEFAULTS, null, ALL);
  const toDraft = (f: PromoFilters) => ({ ...f, from: shown(f.from), to: shown(f.to) });
  const [draft, setDraft] = useState(toDraft(filters));
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [share, setShare] = useState(false);
  const [creating, setCreating] = useState(false);
  // Окно фильтров показывает то, что применено (замечание 381).
  useEffect(() => {
    setDraft(toDraft(filters));
    setPage(0);
  }, [filters, search]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [rows, sales] = await Promise.all([api.promos(session), api.promoSales(session)]);
      setData(rows.map((r) => ({ ...r, sales: sales.find((s) => s.promo_id === r.id) })));
    } catch (e) {
      const t = errorText(envRef.current, e, tr("promos.load_failed"));
      if (t) setError(t);
    }
  }, [session]);
  useEffect(() => {
    void load();
  }, [load]);

  const goods = (n: number) => `${n} ${plural(n, GOODS)}`;
  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков».
  const known: ListColumn<Row>[] = [
    { key: "name", title: tr("promos.promo"), sortValue: (r) => r.name, text: (r) => r.name, render: (r) => <b>{r.name}</b> },
    { key: "kind", hideBelow: 760, title: tr("common.type"), wrap: true, sortValue: (r) => kindText(r.kind), text: (r) => kindText(r.kind) },
    { key: "disc", title: tr("kit.discount"), text: discountText },
    { key: "what", hideBelow: 900, title: tr("promos.applies_to"), wrap: true, text: (r) => appliesText(r, goods) },
    { key: "period", hideBelow: 640, title: tr("common.period"), sortValue: (r) => r.starts_on, text: periodText },
    { key: "status", title: tr("promos.status"), sortValue: (r) => STATUSES.findIndex(([k]) => k === r.status), text: (r) => statusText(r.status), render: (r) => <StatusPill kind={statusTone(r.status)}>{statusText(r.status)}</StatusPill> },
    { key: "goods", off: true, title: tr("promos.goods_col"), align: "right", sortValue: (r) => r.products, text: (r) => (r.all_products ? tr("promos.all") : String(r.products)), cell: (r) => (r.all_products ? tr("promos.all") : r.products) },
    { key: "sold", off: true, title: tr("promos.sold"), align: "right", sortValue: (r) => r.sales?.qty ?? 0, text: (r) => (r.sales?.qty ? `${r.sales.qty} ${plural(r.sales.qty, PAIRS)}` : "—"), cell: (r) => r.sales?.qty ?? 0 },
    { key: "amount", off: true, title: tr("promos.sales_sum"), align: "right", sortValue: (r) => r.sales?.amount ?? 0, text: (r) => (r.sales ? formatMoney(r.sales.amount) : "—") },
    { key: "given", off: true, title: tr("promos.discount_sum"), align: "right", sortValue: (r) => r.sales?.discount ?? 0, text: (r) => (r.sales ? formatMoney(r.sales.discount) : "—") },
    { key: "author", off: true, title: tr("promos.author"), sortValue: (r) => r.author, text: (r) => r.author },
  ];
  const { columns, view, saveView, menu, sheet } = useListColumns(LIST, known, () => setPage(0));

  const found = useMemo(() => (data ?? []).filter((r) => matches(r, filters, search.trim())), [data, filters, search]);
  const rows = sortRows(found, columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  const sheetRows = chosen.length ? chosen : rows;
  const chips = [
    ...(filters.status ? [{ key: "status", label: STATUS_OPTIONS.find(([k]) => k === filters.status)?.[1] ?? "", onRemove: () => setFilters({ ...filters, status: "" }) }] : []),
    ...(filters.kind ? [{ key: "kind", label: KIND_OPTIONS.find(([k]) => k === filters.kind)?.[1] ?? "", onRemove: () => setFilters({ ...filters, kind: "" }) }] : []),
    ...(filters.from || filters.to
      ? [{ key: "period", label: [filters.from && tr("promos.since", { date: dmy(filters.from) }), filters.to && tr("promos.until", { date: dmy(filters.to) })].filter(Boolean).join(" "), onRemove: () => setFilters({ ...filters, from: "", to: "" }) }]
      : []),
  ];
  const filtered = chips.length > 0 || search.trim() !== "";
  const count = `${rows.length} ${plural(rows.length, FORMS)}`;
  const subtitle = chosen.length ? tr("promos.selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, FORMS) }), ...chips.map((c) => c.label)].join(" · ");
  const iso = (v: string) => (v.trim() ? parseDmy(v) : "");
  const from = iso(draft.from);
  const to = iso(draft.to);
  const datesBad = from === null || to === null || Boolean(from && to && from > to);
  const draftCount = datesBad ? 0 : (data ?? []).filter((r) => matches(r, { ...draft, from, to }, search.trim())).length;
  const plus = () => setCreating(true);

  return (
    <ListScreen
      offline={link.offline}
      lead={tr("promos.lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("promos.search"),
        filterCount: chips.length,
        filtersOpen: open,
        onToggleFilters: () => {
          if (!open) setDraft(toDraft(filters));
          setOpen(!open);
        },
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: <PlusButton label={tr("promos.new")} items={[{ label: tr("promos.new"), onClick: plus }]} />,
      }}
      filters={
        open && (
          <FilterPanel
            onReset={() => setDraft(toDraft(DEFAULTS))}
            canReset={filtersDiffer(draft, toDraft(DEFAULTS))}
            onShow={() => {
              if (datesBad) return;
              setFilters({ ...draft, from, to });
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel={tr("common.show_count", { count: draftCount, count2: plural(draftCount, FORMS) })}
          >
            <FilterField label={tr("promos.status")}>{(id) => <PickList id={id} label={tr("promos.status")} value={draft.status} options={STATUS_OPTIONS} onChange={(v) => setDraft({ ...draft, status: v })} />}</FilterField>
            <FilterField label={tr("common.type")}>{(id) => <PickList id={id} label={tr("common.type")} value={draft.kind} options={KIND_OPTIONS} onChange={(v) => setDraft({ ...draft, kind: v })} />}</FilterField>
            <FilterField label={tr("kit.period_from")}>{(id) => <DateField id={id} value={draft.from} invalid={Boolean(dateError(draft.from)) && draft.from !== ""} onChange={(v) => setDraft((d) => ({ ...d, from: v }))} />}</FilterField>
            <FilterField label={tr("kit.period_to")}>{(id) => <DateField id={id} value={draft.to} invalid={datesBad && draft.to !== ""} onChange={(v) => setDraft((d) => ({ ...d, to: v }))} />}</FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={data && <FoundLine filtered={filtered} count={count} rest={[]} selected={chosen.length ? [String(chosen.length)] : null} />}
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("promos.loading")}
      empty={rows.length === 0}
      // Акций ещё не создавали — «Акций пока нет», а не «Ничего не найдено» из-за фильтра по умолчанию.
      filtered={filtered && (data?.length ?? 0) > 0}
      emptyText={tr("promos.none_yet")}
      emptyAction={
        <Button variant="primary" onClick={plus}>
          {tr("promos.new_plus")}
        </Button>
      }
      onClear={() => {
        setSearch("");
        setFilters(ALL);
      }}
      after={
        <>
          {creating && (
            <PromoPanel
              env={env}
              promo={null}
              onClose={() => setCreating(false)}
              onSaved={(p, labels) => {
                window.location.hash = `#/sales/promos/${p.promo.id}${labels ? "?labels=1" : ""}`;
              }}
            />
          )}
          {share && (
            <PrintExport
              session={session}
              storeName={env.me.store_name}
              title={tr("sales.promos")}
              subtitle={subtitle}
              forms={[listForm({ title: tr("sales.promos"), subtitle, selected: chosen.length > 0, fileName: tr("promos.file", { today: dmy(todayIso()) }), table: sheet(sheetRows) })]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <DataTable
        caption={tr("sales.promos")}
        sort={sort}
        onSortChange={setSort}
        columns={columns}
        rows={pageRows}
        rowKey={(r) => r.id}
        rowLabel={(r) => r.name}
        onRowClick={(r) => {
          window.location.hash = `#/sales/promos/${r.id}`;
        }}
        selected={selected}
        onSelect={(s) => {
          const others = [...selected].filter((id) => !pageRows.some((r) => r.id === id));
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
