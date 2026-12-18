import { useCallback, useEffect, useRef, useState } from "react";
import {
  SelectBox,
  Button,
  Code128,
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
  plural,
  todayIso,
  type Cell,
  type Column,
  type ShareSettings,
  outputSheet,
  printPage,
  labelPaper,
  sheetPaper,
  sortRows,
} from "@retail/ui-kit";
import { api, type PlaceList, type PlaceRow, type ZoneView } from "../../../api/client";
import { useListState } from "../../../app/listState";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { dmy } from "../pages/ReceiptList";
import { PlacePanel, PrintPanel, RackPanel, type LabelPrinter, type LabelSize } from "./PlacePanels";
import { PrintArea } from "../../../app/PrintArea";

/**
 * Места хранения (макет Places, ТЗ 9.4, ADR-0016): поиск, фильтры «Зона», «Товар», «Инвентаризация»,
 * «Мест · с товаром · пустых», таблица, ⚙, «Поделиться» (также — «Метки»), «+» — «Новое место» и «Новый
 * стеллаж», панель места, печать меток (Code128 «L» + код, крупно — код места).
 */

const FORMS: [string, string, string] = ["место", "места", "мест"];
const PAIRS: [string, string, string] = ["пара", "пары", "пар"];
const GOODS: [string, string][] = [
  ["with", "С товаром"],
  ["empty", "Пустые"],
];
const COUNTED: [string, string][] = [
  ["stale", "Не проверялись больше 30 дней"],
  ["never", "Ни разу"],
];
const LIST = "places";

interface Filters {
  zone: string;
  goods: string;
  counted: string;
}
const NONE: Filters = { zone: "", goods: "", counted: "" };

type Panel = { kind: "place"; row: PlaceRow | null } | { kind: "rack" } | { kind: "print" } | null;

export function Places({ env }: { env: StockEnv }) {
  const session = env.session;
  const envRef = useRef(env);
  envRef.current = env;
  const canEdit = can(env, "stock.places.manage");
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => NONE);
  const [draft, setDraft] = useState<Filters>(filters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [q, setQ] = useState(search);
  const [data, setData] = useState<PlaceList | null>(null);
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [share, setShare] = useState(false);
  const [printing, setPrinting] = useState<ShareSettings | null>(null);
  const [labels, setLabels] = useState<{ rows: PlaceRow[]; size: LabelSize; printer: LabelPrinter } | null>(null);
  const [note, setNote] = useState<string | null>(null);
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
      const t = errorText(envRef.current, e, "Не удалось загрузить места");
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

  const columns: Column<PlaceRow>[] = [
    { key: "code", title: "Место", sortValue: (r) => r.place.code, render: (r) => r.place.code },
    { key: "zone", title: "Зона", sortValue: (r) => r.zone_letter, render: (r) => `${r.zone_letter} — ${r.zone_name}` },
    { key: "rack", title: "Стеллаж", sortValue: (r) => r.place.rack, render: (r) => r.place.rack },
    { key: "shelf", title: "Полка", render: (r) => r.place.shelf ?? "—" },
    { key: "desc", title: "Описание", render: (r) => r.place.description ?? "—" },
    { key: "products", title: "Товаров", sortValue: (r) => r.products, render: (r) => r.products },
    { key: "qty", title: "Количество", sortValue: (r) => r.qty, render: (r) => r.qty },
    { key: "counted", title: "Последняя инвентаризация", sortValue: (r) => r.place.last_counted_at ?? "", render: (r) => (r.place.last_counted_at ? dmy(r.place.last_counted_at) : "—") },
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
  const chosen = rows.filter((r) => selected.has(r.place.id));
  // «Выбрано: 1 · 11 пар» (макет Places).
  const chosenQty = chosen.reduce((a, r) => a + r.qty, 0);
  const zoneName = (id: string) => {
    const z = zones.find((x) => x.id === id);
    return z ? `${z.letter} — ${z.name}` : "";
  };
  const chips = [
    ...(filters.zone ? [{ key: "zone", label: `Зона ${zoneName(filters.zone)}`, onRemove: () => setFilters({ ...filters, zone: "" }) }] : []),
    ...(filters.goods ? [{ key: "goods", label: GOODS.find(([k]) => k === filters.goods)?.[1] ?? "", onRemove: () => setFilters({ ...filters, goods: "" }) }] : []),
    ...(filters.counted ? [{ key: "counted", label: COUNTED.find(([k]) => k === filters.counted)?.[1] ?? "", onRemove: () => setFilters({ ...filters, counted: "" }) }] : []),
  ];
  const filtered = chips.length > 0 || q.trim() !== "";
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<PlaceRow> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = chosen.length ? chosen : rows;
  const cellText = (c: Column<PlaceRow>, r: PlaceRow) => String(c.render(r) ?? "");
  const cellValue = (c: Column<PlaceRow>, r: PlaceRow): Cell => (c.key === "products" ? r.products : c.key === "qty" ? r.qty : c.key === "rack" ? r.place.rack : cellText(c, r));
  const subtitle = chosen.length ? "Выбранные места" : `Весь список · ${data?.count ?? 0} ${plural(data?.count ?? 0, FORMS)}`;

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output === "save" && s.file === "xlsx") {
      downloadFile(s.fileName, buildXlsx("Места хранения", shown.map((c) => c.title), sheetRows.map((r) => shown.map((c) => cellValue(c, r))), `Места хранения · ${subtitle}`), XLSX_MIME);
      return;
    }
    setPrinting(s);
  };
  useEffect(() => {
    if (!printing && !labels) return;
    const t = window.setTimeout(() => {
      if (labels) void api.placeLabelsPrinted(session, labels.rows.map((r) => r.place.id)).catch(() => undefined);
      const paper = labels
        ? labels.printer === "label"
          ? labels.size === "58x40"
            ? labelPaper(58, 40)
            : labelPaper(100, 50)
          : { widthMm: 210, heightMm: 297, marginsMm: [10, 10, 10, 10] as [number, number, number, number] }
        : printing && sheetPaper(printing.format, printing.orientation, printing.margins);
      const done = () => {
        setPrinting(null);
        setLabels(null);
      };
      if (!labels && printing) outputSheet(printing, sheetPaper(printing.format, printing.orientation, printing.margins), done, setError);
      else void printPage(done, paper || undefined).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    }, 50);
    return () => window.clearTimeout(t);
  }, [printing, labels, session]);

  const printLabels = (list: PlaceRow[], size: LabelSize = "58x40", printer: LabelPrinter = "label") => {
    setPanel(null);
    setLabels({ rows: list, size, printer });
    setNote(list.length === 1 ? `Метка ${list[0].place.code} отправлена на принтер` : "Метки отправлены на принтер");
  };

  const sheet = (s: ShareSettings) => (
    <ShareSheet
      settings={s}
      storeName={env.me.store_name}
      storeLine=""
      title="Места хранения"
      subtitle={subtitle}
      head={shown.map((c) => c.title)}
      rows={sheetRows.map((r) => shown.map((c) => cellText(c, r)))}
      date={dmy(today)}
      stamp
      sheetName="Места"
    />
  );

  return (
    <>
      <PageLead>Места хранения в зале и на складе. Код места — зона, стеллаж, полка; метку места сканируют при раскладке и инвентаризации</PageLead>
      <ListToolbar
        search={search}
        onSearch={setSearch}
        placeholder="Поиск: код места или описание"
        filterCount={chips.length}
        filtersOpen={filtersOpen}
        onToggleFilters={() => {
          if (!filtersOpen) setDraft(filters);
          setFiltersOpen(!filtersOpen);
        }}
        columns={
          <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<PlaceRow> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "code" }))}
            order={view.order}
            hidden={view.hidden}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: view.perPage })}
            onReset={() => saveView(null)}
          />
        }
        onShare={() => setShare(true)}
        shareCount={chosen.length || undefined}
        plus={
          canEdit ? (
            <PlusButton
              label="Новое место"
              items={[
                { label: "Новое место", onClick: () => setPanel({ kind: "place", row: null }) },
                { label: "Новый стеллаж", onClick: () => setPanel({ kind: "rack" }) },
              ]}
            />
          ) : undefined
        }
      />
      {filtersOpen && (
        <FilterPanel
          onClose={() => setFiltersOpen(false)}
          onReset={() => setDraft(NONE)}
          onShow={() => {
            setFilters(draft);
            setFiltersOpen(false);
          }}
          showLabel="Показать"
        >
          <FilterField label="Зона">
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.zone} onChange={(e) => setDraft({ ...draft, zone: e.target.value })}>
                <option value="">Все</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.letter} — {z.name}
                  </option>
                ))}
              </SelectBox>
            )}
          </FilterField>
          <FilterField label="Товар на месте">
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.goods} onChange={(e) => setDraft({ ...draft, goods: e.target.value })}>
                <option value="">Любые</option>
                {GOODS.map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </SelectBox>
            )}
          </FilterField>
          <FilterField label="Инвентаризация">
            {(id) => (
              <SelectBox id={id} className="uk-fp__input" value={draft.counted} onChange={(e) => setDraft({ ...draft, counted: e.target.value })}>
                <option value="">Любая</option>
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
      <FilterChips chips={chips} />
      {data && !error && (
        <FoundLine filtered={filtered} count={`${data.count} ${plural(data.count, ["место", "места", "мест"])}`} rest={[`с товаром ${data.with_goods}`, `пустых ${data.empty}`]} selected={chosen.length ? [String(chosen.length), ...(chosenQty ? [`${chosenQty} ${plural(chosenQty, PAIRS)}`] : [])] : null} />
      )}
      {note && (
        <div className="uk-ds__toast" role="status">
          {note}
        </div>
      )}
      {error ? (
        <ErrorBanner message={error} onRetry={() => void load()} />
      ) : data === null ? (
        <div className="uk-table-wrap list-skeleton" aria-busy="true" aria-label="Загрузка мест">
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
                    setFilters(NONE);
                  }}
                >
                  {chips.length ? "Сбросить фильтры" : "Очистить поиск"}
                </button>
              }
            />
          ) : (
            <EmptyState
              text="Мест пока нет"
              action={
                canEdit ? (
                  <Button variant="primary" onClick={() => setPanel({ kind: "rack" })}>
                    + Новый стеллаж
                  </Button>
                ) : undefined
              }
            />
          )}
        </div>
      ) : (
        <DataTable
          caption="Места хранения"
          sort={sort}
          onSortChange={setSort}
          columns={columns}
          rows={pageRows}
          rowKey={(r) => r.place.id}
          onRowClick={(r) => setPanel({ kind: "place", row: r })}
          rowLabel={(r) => `Место ${r.place.code}`}
          selected={selected}
          onSelect={(s) => {
            const others = [...selected].filter((id) => !pageRows.some((r) => r.place.id === id));
            setSelected(new Set([...others, ...s]));
          }}
          order={view.order}
          onReorder={(order) => saveView({ ...view, order })}
          hidden={view.hidden}
          minWidth={900}
          footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, FORMS)} onPage={setPage} />}
        />
      )}
      {panel?.kind === "place" && (
        <PlacePanel
          session={session}
          zones={zones}
          row={panel.row}
          onSaved={(n) => {
            setPanel(null);
            setNote(n);
            void load();
          }}
          onPrint={(r) => printLabels([r])}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === "rack" && (
        <RackPanel
          session={session}
          zones={zones}
          onSaved={(n, ids, print) => {
            setPanel(null);
            setNote(n);
            void (async () => {
              await load();
              if (print) {
                const d = await api.placeList(session, {});
                printLabels(d.rows.filter((r) => ids.includes(r.place.id)));
                setNote(n);
              }
            })();
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel?.kind === "print" && <PrintPanel zones={zones} rows={chosen.length ? chosen : rows} onPrint={printLabels} onClose={() => setPanel(null)} />}
      {share && (
        <ShareDialog
          title="Места хранения"
          subtitle={subtitle}
          defaultFileName={`Места_хранения_${dmy(today)}`}
          canExcel
          also={[
            {
              label: "Метки",
              icon: "tag",
              onClick: () => {
                setShare(false);
                setPanel({ kind: "print" });
              },
            },
          ]}
          preview={sheet}
          onDone={done}
          onClose={() => setShare(false)}
        />
      )}
      {printing &&
        <PrintArea className="print-area--sheet">
            <style>{`@page { size: ${printing.format} ${printing.orientation}; margin: ${{ normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" }[printing.margins]}; }`}</style>
            {sheet(printing)}
          </PrintArea>}
      {labels &&
        <PrintArea className={`print-area--places print-area--${labels.printer}`}>
            <style>
              {labels.printer === "label" ? `@page { size: ${labels.size === "58x40" ? "58mm 40mm" : "100mm 50mm"}; margin: 0; }` : "@page { size: A4 portrait; margin: 10mm; }"}
            </style>
            {labels.rows.map((r) => (
              <div key={r.place.id} className={`place-label place-label--${labels.size}`}>
                <span className="place-label__code">{r.place.code}</span>
                <Code128 value={r.place.label_code} width={labels.size === "58x40" ? 180 : 300} height={labels.size === "58x40" ? 50 : 70} />
              </div>
            ))}
          </PrintArea>}
    </>
  );
}
