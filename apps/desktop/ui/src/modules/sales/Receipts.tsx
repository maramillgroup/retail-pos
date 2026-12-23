import { useEffect, useState } from "react";
import { ColumnsMenu, DataTable, FilterField, FilterPanel, FoundLine, Icon, IconButton, ListScreen, PickList, StatusPill, formatMoney, plural, sortRows, dmy, todayIso, formatDateTime, type Column, type SortState, filtersDiffer } from "@retail/ui-kit";
import { api, RequestError, type ReceiptList, type ReceiptRow } from "../../api/client";
import { useLink } from "../../api/link";
import { PrintExport, listForm } from "../print/PrintExport";
import { useStoredView } from "../stock/receipt/ReceiptDoc";
import { tr, trForms } from "../../i18n";

interface Filters {
  days: string;
  kind: string;
  seller: string;
  pay: string;
}

const DEFAULTS: Filters = { days: "2", kind: "", seller: "", pay: "" };
const PERIODS: [string, string][] = [
  ["1", tr("kit.today")],
  ["2", tr("sales.last_2_days")],
  ["7", tr("common.days_7")],
  ["30", tr("common.days_30")],
  ["90", tr("common.days_90")],
  ["0", tr("sales.all_time")],
];
const KINDS: [string, string][] = [
  ["", tr("sales.sales_and_returns")],
  ["sale", tr("common.sales")],
  ["return", tr("common.returns")],
];
const PAYS: [string, string][] = [
  ["", tr("common.any")],
  ["cash", tr("common.cash")],
  ["card", tr("common.card")],
  ["mixed", tr("common.mixed")],
];
const PAY_TEXT: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card"), mixed: tr("common.mixed") };
const CHECKS: [string, string, string] = trForms("common.check_forms");
const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;

/** «№ 418», возврат — своя серия «№ 412‑В» (замечание 276). */
export const receiptNo = (kind: string, n: number | null) => `№ ${n ?? ""}${kind === "return" ? tr("common.return_suffix") : ""}`;

const signedMoney = (n: number) => (n < 0 ? `−${formatMoney(-n)}` : formatMoney(n));

/** «12:40» сегодня, «вчера 18:44», раньше — «23.11, 17:05» (макет Trade). */
export function receiptTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const pad = (x: number) => String(x).padStart(2, "0");
  const hm = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? hm : days === 1 ? tr("sales.yesterday_at", { hm }) : `${pad(at.getDate())}.${pad(at.getMonth() + 1)}, ${hm}`;
}

/**
 * «Продажи › Чеки» (макет Trade; замечания 274 / 324): чеки продаж и возвратов магазина, поиск по номеру, товару и
 * скану штрихкода чека, «Фильтры» (Период, Тип, Продавец, Оплата) и таблетки; строка целиком открывает чек. Канал
 * продаж — «Магазин»: сайт и соцсети — этап 2.
 */
export function Receipts({ session, storeName, onLock }: { session: string; storeName: string; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(DEFAULTS);
  const [draft, setDraft] = useState<Filters>(DEFAULTS);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ReceiptList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [tick, setTick] = useState(0);
  // ⚙ столбцов, сортировка и выбор строк — как в «Товарах» (замечание 370).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortState | null>(null);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .receipts(session, {
          days: Number(filters.days) || null,
          kind: filters.kind || null,
          seller: filters.seller || null,
          pay: filters.pay || null,
          q: search.trim() || null,
        })
        .then((r) => {
          if (!live) return;
          setList(r);
          setError(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return onLock(null);
          setError(e instanceof RequestError ? e.message : tr("common.checks_load_failed"));
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filters, search, tick]);

  const sellers: [string, string][] = [["", tr("kit.all")], ...(list?.sellers ?? []).map((s): [string, string] => [s.user_id, s.name])];
  const chips = [
    ...(filters.days !== "0" ? [{ key: "days", label: label(PERIODS, filters.days), onRemove: () => setFilters({ ...filters, days: "0" }) }] : []),
    ...(filters.kind ? [{ key: "kind", label: label(KINDS, filters.kind), onRemove: () => setFilters({ ...filters, kind: "" }) }] : []),
    ...(filters.seller ? [{ key: "seller", label: label(sellers, filters.seller), onRemove: () => setFilters({ ...filters, seller: "" }) }] : []),
    ...(filters.pay ? [{ key: "pay", label: label(PAYS, filters.pay), onRemove: () => setFilters({ ...filters, pay: "" }) }] : []),
  ];
  const rows = list?.rows ?? [];
  const columns: Column<ReceiptRow>[] = [
    { key: "no", title: tr("kit.check"), sortValue: (r) => r.number ?? 0, render: (r) => <b>{receiptNo(r.kind, r.number)}</b> },
    { key: "at", title: tr("common.time"), sortValue: (r) => r.at, render: (r) => receiptTime(r.at) },
    { key: "kind", title: tr("common.type"), render: (r) => <StatusPill kind={r.kind === "return" ? "warn" : "ok"}>{r.kind === "return" ? tr("common.return") : tr("common.sale")}</StatusPill> },
    {
      key: "items",
      title: tr("common.goods"),
      wrap: true,
      render: (r) => (
        <span className="uk-nt-cell">
          {r.items.map((i) => (
            <span key={i}>{i}</span>
          ))}
          {r.more > 0 && <small>{tr("common.and_more", { more: r.more })}</small>}
        </span>
      ),
    },
    { key: "seller", title: tr("common.seller"), sortValue: (r) => r.seller ?? "", render: (r) => r.seller ?? "—" },
    { key: "pay", title: tr("common.payment"), render: (r) => PAY_TEXT[r.pay] ?? "—" },
    { key: "channel", title: tr("sales.channel"), render: () => tr("sales.store") },
    { key: "sum", title: tr("kit.sum"), align: "right", sortValue: (r) => (r.kind === "return" ? -r.total : r.total), render: (r) => <b>{r.kind === "return" ? `−${formatMoney(r.total)}` : formatMoney(r.total)}</b> },
  ];
  const [view, saveView] = useStoredView("sales.receipts", columns);
  const chosen = rows.filter((r) => selected.has(r.id));
  const shown = view.order.map((k) => columns.find((c) => c.key === k)).filter((c): c is Column<ReceiptRow> => Boolean(c) && !view.hidden.includes(c?.key ?? ""));
  const sheetRows = sortRows(chosen.length ? chosen : rows, columns, sort);
  const subtitle = chosen.length ? tr("sales.checks_selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, CHECKS) }), ...chips.map((c) => c.label)].join(" · ");
  const signed = sheetRows.reduce((n, r) => n + (r.kind === "return" ? -r.total : r.total), 0);
  const cellText = (key: string, r: ReceiptRow): string =>
    ({
      no: receiptNo(r.kind, r.number),
      at: formatDateTime(r.at),
      kind: r.kind === "return" ? tr("common.return") : tr("common.sale"),
      items: [...r.items, ...(r.more > 0 ? [tr("common.and_more", { more: r.more })] : [])].join(", "),
      seller: r.seller ?? "—",
      pay: PAY_TEXT[r.pay] ?? "—",
      channel: tr("sales.store"),
      sum: signedMoney(r.kind === "return" ? -r.total : r.total),
    })[key] ?? "";
  return (
    <ListScreen
      offline={link.offline}
      lead={tr("sales.receipts_lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("sales.receipts_search"),
        filterCount: chips.length,
        filtersOpen: open,
        onToggleFilters: () => {
          if (!open) setDraft(filters);
          setOpen(!open);
        },
        columns: (
          <ColumnsMenu
            columns={view.order
              .map((k) => columns.find((c) => c.key === k))
              .filter((c): c is Column<ReceiptRow> => Boolean(c))
              .map((c) => ({ key: c.key, title: c.title, locked: c.key === "no" }))}
            order={view.order}
            hidden={view.hidden}
            onChange={(n) => saveView({ order: n.order, hidden: n.hidden, perPage: view.perPage })}
            onReset={() => saveView(null)}
          />
        ),
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
      }}
      filters={
        open && (
          <FilterPanel
            columns={4}
            onReset={() => setDraft(DEFAULTS)}
            canReset={filtersDiffer(draft, DEFAULTS)}
            onShow={() => {
              setFilters(draft);
              setOpen(false);
            }}
            onClose={() => setOpen(false)}
            showLabel={tr("common.show")}
          >
            <FilterField label={tr("common.period")}>{(id) => <PickList id={id} label={tr("common.period")} value={draft.days} options={PERIODS} onChange={(v) => setDraft({ ...draft, days: v })} />}</FilterField>
            <FilterField label={tr("common.type")}>{(id) => <PickList id={id} label={tr("common.type")} value={draft.kind} options={KINDS} onChange={(v) => setDraft({ ...draft, kind: v })} />}</FilterField>
            <FilterField label={tr("common.seller")}>{(id) => <PickList id={id} label={tr("common.seller")} value={draft.seller} options={sellers} onChange={(v) => setDraft({ ...draft, seller: v })} />}</FilterField>
            <FilterField label={tr("common.payment")}>{(id) => <PickList id={id} label={tr("common.payment")} value={draft.pay} options={PAYS} onChange={(v) => setDraft({ ...draft, pay: v })} />}</FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        list && (
          <FoundLine
            filtered
            count={`${rows.length} ${plural(rows.length, CHECKS)}`}
            rest={[tr("sales.sales_total", { salesTotal: formatMoney(list.sales_total) }), tr("sales.returns_total", { returnsTotal: formatMoney(list.returns_total) })]}
            selected={chosen.length ? [String(chosen.length)] : null}
            actions={
              <IconButton label={tr("common.clear_selection")} onClick={() => setSelected(new Set())}>
                <Icon name="close" size={16} strokeWidth={2} />
              </IconButton>
            }
          />
        )
      }
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={list === null}
      loadingLabel={tr("sales.checks_loading")}
      empty={rows.length === 0}
      filtered={Boolean(search.trim()) || chips.length > 0}
      emptyText={tr("sales.no_checks_yet")}
      onClear={() => {
        setSearch("");
        setFilters({ ...DEFAULTS, days: "0" });
      }}
      after={
        share && (
          <PrintExport
            session={session}
            storeName={storeName}
            title={tr("sales.checks")}
            subtitle={subtitle}
            forms={[
              listForm({
                title: tr("sales.checks"),
                subtitle,
                selected: chosen.length > 0,
                fileName: tr("sales.checks_file", { today: dmy(todayIso()) }),
                table: {
                  head: shown.map((c) => c.title),
                  rows: sheetRows.map((r) => shown.map((c) => cellText(c.key, r))),
                  total: view.hidden.includes("sum") ? undefined : shown.map((c, i) => (c.key === "sum" ? signedMoney(signed) : i === 0 ? tr("kit.total") : "")),
                },
              }),
            ]}
            onError={setError}
            onClose={() => setShare(false)}
          />
        )
      }
    >
      <DataTable
        caption={tr("sales.checks")}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        rowLabel={(r) => `${r.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(r.kind, r.number)}`}
        order={view.order}
        hidden={view.hidden}
        sort={sort}
        onSortChange={setSort}
        selected={selected}
        onSelect={setSelected}
        onRowClick={(r) => {
          window.location.hash = `#/sales/checks/${r.id}`;
        }}
      />
    </ListScreen>
  );
}
