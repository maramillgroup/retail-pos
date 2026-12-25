import { useCallback, useEffect, useRef, useState } from "react";
import {
  SelectBox,
  Button,
  DataTable,
  FilterField,
  FilterPanel,
  FoundLine,
  Pager,
  PlusButton,
  formatMoney,
  plural,
  todayIso,
  sortRows,
  ListScreen,
  filtersDiffer,
} from "@retail/ui-kit";
import { useLink } from "../../../api/link";
import { api, type PlaceList, type PlaceRow, type ZoneView } from "../../../api/client";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { useKeptCard, useLinkedNew, useLinkedRow, useListState } from "../../../app/listState";
import { placeOfLabel } from "../../../app/scan";
import { can, errorText, type StockEnv } from "../env";
import { dmy } from "../pages/ReceiptList";
import { PlacePanel, RackPanel } from "./PlacePanels";
import { PrintExport, listForm } from "../../print/PrintExport";
import { tr, trForms } from "../../../i18n";

/**
 * Места хранения (макет Places, ТЗ 9.4, ADR-0016): поиск, фильтры «Зона», «Товар», «Инвентаризация»,
 * «Мест · с товаром · пустых», таблица, ⚙, «Поделиться» — окно «Печать и экспорт»
 * с таблицей и метками мест (ADR-0049), «+» — «Новое место» и «Новый стеллаж», панель места.
 */

const FORMS: [string, string, string] = trForms("places.place_forms");
const PAIRS: [string, string, string] = trForms("common.pair_forms");
const GOODS: [string, string][] = [
  ["with", tr("places.with_goods")],
  ["empty", tr("places.empty")],
  // Убранные места: открыть и вернуть в работу (замечание 412).
  ["unused", tr("places.unused")],
];
const COUNTED: [string, string][] = [
  ["stale", tr("places.not_checked_30")],
  ["never", tr("places.never")],
];
const LIST = "places";

interface Filters {
  zone: string;
  goods: string;
  counted: string;
}
const NONE: Filters = { zone: "", goods: "", counted: "" };

type Panel = { kind: "place"; row: PlaceRow | null; saved?: number } | { kind: "rack" } | null;

export function Places({ env }: { env: StockEnv }) {
  const session = env.session;
  const envRef = useRef(env);
  envRef.current = env;
  const canEdit = can(env, "stock.places.manage");
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => NONE, null, NONE);
  const [draft, setDraft] = useState<Filters>(filters);
  // Окно фильтров показывает то, что применено: сброс и снятие таблетки меняют и его (замечание 381).
  useEffect(() => setDraft(filters), [filters]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [q, setQ] = useState(search);
  const [data, setData] = useState<PlaceList | null>(null);
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const link = useLink();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  /** Окно «Печать и экспорт»; `rows` — метки только этих мест: из панели места или нового стеллажа. */
  const [print, setPrint] = useState<{ rows?: PlaceRow[] } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const today = todayIso();
  useLinkedRow(data?.rows, (r) => r.place.id, (row) => setPanel({ kind: "place", row }));
  useKeptCard(LIST, panel?.kind === "place" ? (panel.row?.place.id ?? null) : null, data?.rows, (r) => r.place.id, (row) => setPanel({ kind: "place", row }));
  useLinkedNew(data !== null && canEdit, () => setPanel({ kind: "place", row: null }));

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
      const [d, z] = await Promise.all([
        api.placeList(session, { q: q.trim() || null, zone_id: filters.zone || null, goods: filters.goods || null, counted: filters.counted || null }),
        api.locations(session),
      ]);
      if (my !== loadSeq.current) return;
      setData(d);
      setZones(z);
      setSelected((s) => new Set(d.rows.filter((r) => s.has(r.place.id)).map((r) => r.place.id)));
      setPage(0);
    } catch (e) {
      if (my !== loadSeq.current) return;
      const t = errorText(envRef.current, e, tr("places.load_failed"));
      if (t) setError(t);
    }
  }, [session, q, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(t);
  }, [note]);

  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков».
  const known: ListColumn<PlaceRow>[] = [
    { key: "code", title: tr("common.place"), sortValue: (r) => r.place.code, text: (r) => r.place.code },
    { key: "zone", hideBelow: 640, title: tr("places.zone"), sortValue: (r) => r.zone_letter, text: (r) => `${r.zone_letter} — ${r.zone_name}` },
    { key: "desc", hideBelow: 900, title: tr("kit.description"), text: (r) => r.place.description ?? "—" },
    { key: "products", title: tr("places.goods_qty"), sortValue: (r) => r.products, text: (r) => String(r.products), cell: (r) => r.products },
    { key: "qty", title: tr("kit.quantity"), sortValue: (r) => r.qty, align: "right", text: (r) => `${r.qty} ${plural(r.qty, PAIRS)}`, cell: (r) => r.qty },
    { key: "counted", hideBelow: 1050, title: tr("places.last_inventory"), sortValue: (r) => r.place.last_counted_at ?? "", text: (r) => (r.place.last_counted_at ? dmy(r.place.last_counted_at) : "—") },
    { key: "rack", off: true, title: tr("places.rack"), sortValue: (r) => r.place.rack, text: (r) => String(r.place.rack), cell: (r) => r.place.rack },
    { key: "shelf", off: true, title: tr("places.shelf"), sortValue: (r) => r.place.shelf ?? 0, text: (r) => String(r.place.shelf ?? "—") },
    { key: "amount", off: true, title: tr("common.in_sale_prices"), sortValue: (r) => r.amount, text: (r) => formatMoney(r.amount) },
  ];
  const { columns, view, saveView, menu, sheet } = useListColumns(LIST, known, () => setPage(0));

  // Сортировка — по всему списку, а не по странице: тот же порядок в таблице, печати и Excel (замечание 99 к b1.6).
  const rows = sortRows(data?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.place.id));
  // «Выбрано: 1 · 11 пар» (макет Places).
  const chosenQty = chosen.reduce((a, r) => a + r.qty, 0);
  const zoneName = (id: string) => {
    const z = zones.find((x) => x.id === id);
    return z ? `${z.letter} — ${z.name}` : "";
  };
  const chips = [
    ...(filters.zone ? [{ key: "zone", label: tr("places.zone_named", { zone: zoneName(filters.zone) }), onRemove: () => setFilters({ ...filters, zone: "" }) }] : []),
    ...(filters.goods ? [{ key: "goods", label: GOODS.find(([k]) => k === filters.goods)?.[1] ?? "", onRemove: () => setFilters({ ...filters, goods: "" }) }] : []),
    ...(filters.counted ? [{ key: "counted", label: COUNTED.find(([k]) => k === filters.counted)?.[1] ?? "", onRemove: () => setFilters({ ...filters, counted: "" }) }] : []),
  ];
  const filtered = chips.length > 0 || q.trim() !== "";
  const sheetRows = chosen.length ? chosen : rows;
  const subtitle = chosen.length ? tr("places.selected_places") : tr("common.whole_list", { count: data?.count ?? 0, count2: plural(data?.count ?? 0, FORMS) });

  return (
    <ListScreen
      offline={link.offline}
      lead={tr("places.lead")}
      toolbar={{
        search: search,
        onSearch: setSearch,
        onScan: (code) => setSearch(placeOfLabel(code)),
        placeholder: tr("places.search"),
        filterCount: chips.length,
        filtersOpen: filtersOpen,
        onToggleFilters: () => {
          if (!filtersOpen) setDraft(filters);
          setFiltersOpen(!filtersOpen);
        },
        columns: menu,
        onShare: () => setPrint({}),
        shareCount: chosen.length || undefined,
        plus: canEdit ? (
            <PlusButton
              label={tr("places.new_place")}
              items={[
                { label: tr("places.new_place"), onClick: () => setPanel({ kind: "place", row: null }) },
                { label: tr("places.new_rack"), onClick: () => setPanel({ kind: "rack" }) },
              ]}
            />
          ) : undefined,
      }}
      filters={filtersOpen && (
        <FilterPanel
          onClose={() => setFiltersOpen(false)}
          onReset={() => setDraft(NONE)}
          canReset={filtersDiffer(draft, NONE)}
          onShow={() => {
            setFilters(draft);
            setFiltersOpen(false);
          }}
          showLabel={tr("common.show")}
        >
          <FilterField label={tr("places.zone")}>
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.zone} onChange={(e) => setDraft({ ...draft, zone: e.target.value })}>
                <option value="">{tr("kit.all")}</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.letter} — {z.name}
                  </option>
                ))}
              </SelectBox>
            )}
          </FilterField>
          <FilterField label={tr("places.goods_at_place")}>
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.goods} onChange={(e) => setDraft({ ...draft, goods: e.target.value })}>
                <option value="">{tr("common.any_plural")}</option>
                {GOODS.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </SelectBox>
            )}
          </FilterField>
          <FilterField label={tr("common.inventory")}>
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.counted} onChange={(e) => setDraft({ ...draft, counted: e.target.value })}>
                <option value="">{tr("common.any")}</option>
                {COUNTED.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </SelectBox>
            )}
          </FilterField>
        </FilterPanel>
      )}
      chips={chips}
      found={data && (
        <FoundLine filtered={filtered} count={`${data.count} ${plural(data.count, trForms("places.place_forms"))}`} rest={[tr("places.with_goods_count", { withGoods: data.with_goods }), tr("places.empty_count", { empty: data.empty })]} selected={chosen.length ? [String(chosen.length), ...(chosenQty ? [`${chosenQty} ${plural(chosenQty, PAIRS)}`] : [])] : null} />
      )}
      notice={
        <>
{note && (
        <div className="uk-ds__toast" role="status">
          {note}
        </div>
      )}
        </>
      }
      error={error}
      onRetry={() => void load()}
      loading={data === null}
      loadingLabel={tr("places.loading")}
      empty={rows.length === 0}
      filtered={filtered}
      emptyText={tr("places.none_yet")}
      emptyAction={canEdit ? (
                  <Button variant="primary" onClick={() => setPanel({ kind: "rack" })}>
                    {tr("places.new_rack_plus")}
                  </Button>
                ) : undefined}
      onClear={() => {
        setSearch("");
                    setQ("");
                    setFilters(NONE);
      }}
      after={
        <>
{panel?.kind === "place" && (
        <PlacePanel
          key={panel.row ? `${panel.row.place.id} ${panel.saved ?? 0}` : "new"}
          session={session}
          permissions={env.me.permissions}
          zones={zones}
          row={panel.row}
          onSaved={(n) => {
            const id = panel.row?.place.id;
            const saved = (panel.saved ?? 0) + 1;
            setNote(n);
            void load();
            if (!id) return setPanel(null);
            // Изменили — остаёмся на странице места, уже с новыми данными; убрали — снова список.
            void api
              .placeList(session, {})
              .then((d) => d.rows.find((r) => r.place.id === id && !r.place.disabled))
              .catch(() => undefined)
              .then((row) => setPanel(row ? { kind: "place", row, saved } : null));
          }}
          onPrint={(r) => {
            setPrint({ rows: [r] });
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === "rack" && (
        <RackPanel
          session={session}
          zones={zones}
          onSaved={(n, ids, labels) => {
            setPanel(null);
            setNote(n);
            void (async () => {
              await load();
              if (labels) {
                const d = await api.placeList(session, {});
                setPrint({ rows: d.rows.filter((r) => ids.includes(r.place.id)) });
              }
            })();
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {print && (
        <PrintExport
          session={session}
          storeName={env.me.store_name}
          title={tr("common.storage_places")}
          subtitle={print.rows ? print.rows.map((r) => r.place.code).join(", ") : subtitle}
          forms={
            print.rows
              ? []
              : [
                  listForm({
                    title: tr("common.storage_places"),
                    subtitle,
                    selected: chosen.length > 0,
                    fileName: tr("places.file", { today: dmy(today) }),
                    table: sheet(sheetRows),
                  }),
                ]
          }
          labels={{ kind: "places", places: (print.rows ?? sheetRows).map((r) => r.place) }}
          initial={print.rows ? "labels" : undefined}
          onPrinted={() => void load()}
          onError={setError}
          onClose={() => setPrint(null)}
        />
      )}
        </>
      }
    >
        <DataTable
          caption={tr("common.storage_places")}
          sort={sort}
          onSortChange={setSort}
          columns={columns}
          rows={pageRows}
          rowKey={(r) => r.place.id}
          onRowClick={(r) => setPanel({ kind: "place", row: r })}
          rowLabel={(r) => tr("places.place_code", { code: r.place.code })}
          selected={selected}
          onSelect={(s) => {
            const others = [...selected].filter((id) => !pageRows.some((r) => r.place.id === id));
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
