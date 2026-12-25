import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, DataTable, FilterField, FilterPanel, FoundLine, ListScreen, Pager, PeriodField, PlusButton, StatusPill, dmy, filtersDiffer, localDay, parseDmy, periodError, plural, sortRows, todayIso } from "@retail/ui-kit";
import { api, type InventoryFilter, type InventoryList as Data, type InventoryRow } from "../../../api/client";
import { useLink } from "../../../api/link";
import { noText } from "../../../app/docNumber";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { threeMonths, useListState } from "../../../app/listState";
import { tr } from "../../../i18n";
import { PrintExport, listForm } from "../../print/PrintExport";
import { can, errorText, type StockEnv } from "../env";
import { docNo, stockHref, unitsText } from "../kinds";
import { Choice, periodLabel, printPeriod, shortDateTime } from "../pages/ReceiptList";
import { NewInventory } from "./NewInventory";
import { INVENTORY_FORMS, KIND_TEXT, STATUS_PILL, STATUS_TEXT, rowStatus, signedMoney, useUnits } from "./text";

/**
 * Список инвентаризаций (макет Inventory, ТЗ «столбцы списков», ADR-0052): фильтры «Период · Вид · Статус ·
 * Расхождения · Место · Кто проводил», по умолчанию — три месяца; «недостача за период» считает сервер.
 */
const LIST = "inventory";

interface Filters {
  from: string;
  to: string;
  kind: string;
  status: string;
  diff: string;
  place: string;
  user: string;
}

const EMPTY: Filters = { from: "", to: "", kind: "", status: "", diff: "", place: "", user: "" };
const defaultFilters = (today: string): Filters => ({ ...EMPTY, ...threeMonths(today) });

const KINDS: [string, string][] = [
  ["full", KIND_TEXT.full],
  ["partial", KIND_TEXT.partial],
];
const STATUSES: [string, string][] = ["counting", "review", "posted", "draft"].map((s) => [s, STATUS_TEXT[s]]);
/** «На проверке» — не статус документа на сервере, а проведённая с нерешёнными расхождениями: отбирается из проведённых. */
const ON_REVIEW = "reviews";
const REVIEW_STATUS: [string, string] = [ON_REVIEW, tr("inventory.reviews")];
const DIFFS: [string, string][] = [
  ["shortage", tr("inventory.has_shortage")],
  ["surplus", tr("inventory.has_surplus")],
  ["regrade", tr("inventory.has_regrade")],
  ["none", tr("inventory.no_diffs")],
];

function toQuery(f: Filters, q: string): Partial<InventoryFilter> {
  return {
    from: f.from || null,
    to: f.to || null,
    kind: f.kind || null,
    status: (f.status === ON_REVIEW ? "posted" : f.status) || null,
    diff: f.diff || null,
    location_id: f.place || null,
    user_id: f.user || null,
    q: q.trim() || null,
  };
}

async function fetchList(session: string, f: Filters, q: string): Promise<Data> {
  const d = await api.inventories(session, toQuery(f, q));
  if (f.status !== ON_REVIEW) return d;
  const rows = d.rows.filter((r) => r.reviews_open > 0);
  // Недостачу за период сервер посчитал по всем проведённым — к этому отбору она не относится.
  return { ...d, rows, count: rows.length, shortage: null };
}

export function InventoryList({ env }: { env: StockEnv }) {
  const { session } = env;
  const today = todayIso();
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => defaultFilters(today), null, EMPTY);
  const [q, setQ] = useState(search);
  const [data, setData] = useState<Data | null>(null);
  // Инвентаризаций нет совсем (а не только по фильтру) — другое пустое состояние (ТЗ 8.6).
  const [none, setNone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = useLink();
  const [panel, setPanel] = useState(false);
  const [draft, setDraft] = useState({ from: dmy(filters.from), to: dmy(filters.to), rest: filters });
  // Окно фильтров показывает то, что применено (замечание 381).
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
  const units = useUnits(session);
  const starts = can(env, "stock.inventory.post");
  const seeCost = starts && can(env, "stock.products.view_cost");
  const envRef = useRef(env);
  envRef.current = env;

  useEffect(() => {
    const t = window.setTimeout(() => setQ(search), 300);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    // Поздний ответ на прежний запрос не затирает свежий.
    const my = ++loadSeq.current;
    setError(null);
    try {
      const d = await fetchList(session, filters, q);
      const nothing = d.count === 0 && (await api.inventories(session)).count === 0;
      if (my !== loadSeq.current) return;
      setNone(nothing);
      setData(d);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.id)).map((r) => r.id)));
      setPage(0);
    } catch (e) {
      if (my !== loadSeq.current) return;
      const t = errorText(envRef.current, e, tr("inventory.list_load_failed"));
      if (t) setError(t);
    }
  }, [session, filters, q]);
  useEffect(() => {
    void load();
  }, [load]);

  // «Показать N инвентаризаций»: число по фильтрам панели, пока их не применили.
  const draftFilters = useMemo((): Filters | null => {
    const from = parseDmy(draft.from);
    const to = parseDmy(draft.to);
    return from === null || to === null || periodError(draft.from, draft.to, today) ? null : { ...draft.rest, from, to };
  }, [draft, today]);
  useEffect(() => {
    if (!panel || !draftFilters) return;
    let live = true;
    const t = window.setTimeout(() => {
      void fetchList(session, draftFilters, q)
        .then((d) => live && setDraftCount(d.count))
        .catch(() => live && setDraftCount(null));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [panel, draftFilters, session, q]);

  const openPanel = () => {
    if (!panel) {
      setDraft({ from: dmy(filters.from), to: dmy(filters.to), rest: filters });
      setDraftCount(data?.count ?? null);
    }
    setPanel(!panel);
  };
  const setRest = (p: Partial<Filters>) => setDraft({ ...draft, rest: { ...draft.rest, ...p } });

  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков»; суммы — тому, кто проводит и видит закупочные цены.
  const known: ListColumn<InventoryRow>[] = useMemo(
    () => [
      { key: "no", title: "№", wrap: true, minWidth: 56, sortValue: (d) => d.number, text: (d) => docNo(d.number), render: (d) => <b>{docNo(d.number)}</b> },
      { key: "date", hideBelow: 700, title: tr("common.date"), sortValue: (d) => d.created_at, text: (d) => shortDateTime(d.created_at) },
      { key: "kind", hideBelow: 800, title: tr("inventory.kind"), sortValue: (d) => d.kind, text: (d) => KIND_TEXT[d.kind] ?? d.kind },
      { key: "places", title: tr("inventory.places"), wrap: true, minWidth: 96, text: (d) => d.places || "—" },
      ...(seeCost
        ? [
            { key: "shortage", title: tr("inventory.shortage"), sortValue: (d: InventoryRow) => d.shortage ?? 0, text: (d: InventoryRow) => signedMoney(d.shortage) },
            { key: "surplus", hideBelow: 640, title: tr("inventory.surplus"), sortValue: (d: InventoryRow) => d.surplus ?? 0, text: (d: InventoryRow) => signedMoney(d.surplus) },
          ]
        : []),
      { key: "status", title: tr("kit.status"), sortValue: (d) => (d.reviews_open ? "reviews" : d.status), text: rowStatus, render: (d) => <StatusPill kind={d.reviews_open ? "warn" : (STATUS_PILL[d.status] ?? "info")}>{rowStatus(d)}</StatusPill> },
      { key: "qty", off: true, title: tr("kit.quantity"), text: (d) => unitsText(units, d.qty) || "—" },
      ...(starts ? [{ key: "regrade", off: true, title: tr("inventory.regrade"), text: (d: InventoryRow) => unitsText(units, d.regrade) || "—" }] : []),
      { key: "author", off: true, title: tr("pages.author"), sortValue: (d) => d.author, text: (d) => d.author },
      { key: "posted", off: true, title: tr("kit.posted"), sortValue: (d) => d.posted_at ?? "", text: (d) => (d.posted_at ? dmy(localDay(d.posted_at)) : "—") },
      { key: "comment", off: true, title: tr("common.comment"), wrap: true, minWidth: 160, text: (d) => d.comment || "—" },
    ],
    [units, seeCost, starts],
  );
  const { columns, view, saveView, shown, menu, sheet } = useListColumns(LIST, known, () => setPage(0));

  const rows = sortRows(data?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  const count = (n: number) => `${n} ${plural(n, INVENTORY_FORMS)}`;
  const name = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const places: [string, string][] = (data?.places ?? []).map((p) => [p.id, p.code]);
  const authors: [string, string][] = (data?.authors ?? []).map((a) => [a.id, a.name]);
  const periodOn = Boolean(filters.from || filters.to);
  const standard = defaultFilters(today);
  const chip = (key: keyof Filters, label: string) => (filters[key] ? [{ key, label, onRemove: () => setFilters({ ...filters, [key]: "" }) }] : []);
  const chips = [
    ...(periodOn
      ? [
          {
            key: "period",
            label: filters.from === standard.from && filters.to === standard.to ? tr("inventory.three_months") : periodLabel(filters.from, filters.to, today),
            onRemove: () => setFilters({ ...filters, from: "", to: "" }),
          },
        ]
      : []),
    ...chip("kind", name(KINDS, filters.kind)),
    ...chip("status", name([...STATUSES, REVIEW_STATUS], filters.status)),
    ...chip("diff", name(DIFFS, filters.diff)),
    ...chip("place", tr("inventory.place_named", { place: places.length ? name(places, filters.place) : "" })),
    ...chip("user", authors.length ? name(authors, filters.user) : tr("inventory.who")),
  ];
  const filtered = filtersDiffer(filters, standard) || q.trim() !== "";
  const tableTop = useRef<HTMLDivElement>(null);

  const sheetRows = chosen.length ? chosen : rows;
  const subtitle = `${chosen.length ? tr("inventory.selected") : printPeriod(periodOn, filters.from, filters.to)} · ${count(sheetRows.length)}`;
  // «Итого» считает сервер — только по всему списку.
  const total = !chosen.length && data?.shortage != null ? shown.map((c, i) => (i === 0 ? tr("kit.total") : c.key === "shortage" ? signedMoney(data.shortage) : "")) : undefined;

  return (
    <ListScreen
      offline={link.offline}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("inventory.search"),
        filterCount: chips.length,
        filtersOpen: panel,
        onToggleFilters: openPanel,
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: starts ? <PlusButton label={tr("inventory.new")} items={[{ label: tr("inventory.new"), onClick: () => setCreating(true) }]} /> : undefined,
      }}
      filters={
        panel && (
          <FilterPanel
            onClose={openPanel}
            onReset={() => setDraft(resetDraft)}
            canReset={filtersDiffer(draft, resetDraft)}
            onShow={() => {
              if (!draftFilters) return;
              setFilters(draftFilters);
              setPanel(false);
            }}
            showLabel={tr("common.show_count", { count: draftCount ?? data?.count ?? 0, count2: plural(draftCount ?? data?.count ?? 0, INVENTORY_FORMS) })}
          >
            <FilterField label={tr("common.period")}>{() => <PeriodField from={draft.from} to={draft.to} today={today} onChange={(p) => setDraft({ ...draft, ...p })} />}</FilterField>
            <Choice label={tr("inventory.kind")} all={tr("kit.all")} value={draft.rest.kind} options={KINDS} onChange={(v) => setRest({ kind: v })} />
            <Choice label={tr("kit.status")} all={tr("kit.all")} value={draft.rest.status} options={starts ? [...STATUSES, REVIEW_STATUS] : STATUSES} onChange={(v) => setRest({ status: v })} />
            {starts && <Choice label={tr("inventory.diffs")} all={tr("inventory.any_diff")} value={draft.rest.diff} options={DIFFS} onChange={(v) => setRest({ diff: v })} />}
            <Choice label={tr("common.place")} all={tr("inventory.any_place")} value={draft.rest.place} options={places} onChange={(v) => setRest({ place: v })} />
            <Choice label={tr("inventory.who")} all={tr("kit.all")} value={draft.rest.user} options={authors} onChange={(v) => setRest({ user: v })} />
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        data && (
          <FoundLine
            filtered={filtered}
            count={count(data.count)}
            rest={data.shortage ? [tr("inventory.period_shortage", { sum: signedMoney(data.shortage) })] : []}
            selected={chosen.length ? [String(chosen.length)] : null}
          />
        )
      }
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("inventory.list_loading")}
      empty={rows.length === 0}
      filtered={!none}
      emptyText={tr("inventory.list_empty")}
      emptyAction={
        starts ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            + {tr("inventory.new")}
          </Button>
        ) : undefined
      }
      onClear={
        filtered
          ? () => {
              setSearch("");
              setQ("");
              setFilters(EMPTY);
            }
          : undefined
      }
      after={
        <>
          {creating && <NewInventory env={env} onClose={() => setCreating(false)} />}
          {share && (
            <PrintExport
              session={session}
              storeName={env.me.store_name}
              title={tr("inventory.many")}
              subtitle={subtitle}
              forms={[listForm({ title: tr("inventory.many"), subtitle, selected: chosen.length > 0, fileName: tr("inventory.list_file", { date: dmy(today) }), table: { ...sheet(sheetRows), total } })]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <div ref={tableTop}>
        <DataTable
          caption={tr("inventory.many")}
          sort={sort}
          onSortChange={setSort}
          columns={columns}
          rows={pageRows}
          rowKey={(d) => d.id}
          rowHref={(d) => stockHref("inventory", d.id)}
          rowLabel={(d) => tr("inventory.title", { n: noText(d.number) })}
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
              unit={plural(rows.length, INVENTORY_FORMS)}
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
