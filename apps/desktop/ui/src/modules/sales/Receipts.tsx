import { useEffect, useState } from "react";
import { DataTable, FilterField, FilterPanel, FoundLine, Icon, IconButton, ListScreen, Pager, PickList, StatusPill, formatMoney, plural, sortRows, dmy, todayIso, formatDateTime, filtersDiffer } from "@retail/ui-kit";
import { loadRest } from "../../api/portions";
import { api, RequestError, type ReceiptList, type ReceiptRow } from "../../api/client";
import { useLink } from "../../api/link";
import { noText } from "../../app/docNumber";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useAnswered, useListState } from "../../app/listState";
import { PrintExport, listForm } from "../print/PrintExport";
import { tr, trForms } from "../../i18n";

interface Filters {
  days: string;
  kind: string;
  seller: string;
  pay: string;
}

const LIST = "sales.receipts";
/** Первый заход — «30 дней», дальше выбор сотрудника (замечание 381, ADR-0031). */
const DEFAULTS: Filters = { days: "30", kind: "", seller: "", pay: "" };
const ALL: Filters = { ...DEFAULTS, days: "0" };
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
const PAIRS: [string, string, string] = trForms("common.pair_forms");
const CHECKS: [string, string, string] = trForms("common.check_forms");
const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;

/** «№ 418», возврат — своя серия «№ 412‑В» (замечание 276). */
export const receiptNo = (kind: string, n: number | null) => `№ ${noText(n)}${kind === "return" ? tr("common.return_suffix") : ""}`;

/** Сумма чека: возврат — с минусом. */
const signed = (r: ReceiptRow, n: number) => (r.kind === "return" ? -n : n);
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
 * скану штрихкода чека, «Фильтры» (Период, Тип, Продавец, Оплата) и таблетки; строка целиком открывает чек. Фильтры,
 * поиск и сортировка запоминаются для сотрудника; прибыль — столбцом ⚙ с правом `money.profit.view`.
 */
export function Receipts({ session, storeName, profit, onLock }: { session: string; storeName: string; profit: boolean; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const { filters, setFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, () => DEFAULTS, null, ALL);
  const [draft, setDraft] = useState<Filters>(filters);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ReceiptList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [tick, setTick] = useState(0);
  // ⚙ столбцов, сортировка и выбор строк — как в «Товарах» (замечание 370).
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Окно фильтров показывает то, что применено: сброс и снятие таблетки меняют и его (замечание 381).
  const { stale, answered } = useAnswered(filters, search);
  useEffect(() => {
    setDraft(filters);
    setPage(0);
  }, [filters, search]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      const ask = (offset: number) =>
        api.receipts(session, {
          days: Number(filters.days) || null,
          kind: filters.kind || null,
          seller: filters.seller || null,
          pay: filters.pay || null,
          q: search.trim() || null,
          offset,
        });
      const show = (r: ReceiptList) => {
        if (live) setList(r);
        return live;
      };
      ask(0)
        .then((r) => {
          if (!show(r)) return;
          answered();
          setError(null);
          return loadRest(r, ask, show);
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
  }, [session, filters, search, tick, answered]);

  const sellers: [string, string][] = [["", tr("kit.all")], ...(list?.sellers ?? []).map((s): [string, string] => [s.user_id, s.name])];
  const chips = [
    ...(filters.days !== "0" ? [{ key: "days", label: label(PERIODS, filters.days), onRemove: () => setFilters({ ...filters, days: "0" }) }] : []),
    ...(filters.kind ? [{ key: "kind", label: label(KINDS, filters.kind), onRemove: () => setFilters({ ...filters, kind: "" }) }] : []),
    ...(filters.seller ? [{ key: "seller", label: label(sellers, filters.seller), onRemove: () => setFilters({ ...filters, seller: "" }) }] : []),
    ...(filters.pay ? [{ key: "pay", label: label(PAYS, filters.pay), onRemove: () => setFilters({ ...filters, pay: "" }) }] : []),
  ];
  const typeText = (r: ReceiptRow) => (r.kind === "return" ? tr("common.return") : tr("common.sale"));
  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков»: прибыль — с правом.
  const known: ListColumn<ReceiptRow>[] = [
    { key: "no", title: "№", sortValue: (r) => r.number ?? 0, text: (r) => receiptNo(r.kind, r.number), render: (r) => <b>{receiptNo(r.kind, r.number)}</b> },
    { key: "at", title: tr("common.date_time"), sortValue: (r) => r.at, text: (r) => formatDateTime(r.at), render: (r) => receiptTime(r.at) },
    { key: "kind", title: tr("common.type"), text: typeText, render: (r) => <StatusPill kind={r.kind === "return" ? "warn" : "ok"}>{typeText(r)}</StatusPill> },
    {
      key: "items",
      title: tr("common.goods"),
      wrap: true,
      text: (r) => [...r.items, ...(r.more > 0 ? [tr("common.and_more", { more: r.more })] : [])].join(", "),
      render: (r) => (
        <span className="uk-nt-cell">
          {r.items.map((i) => (
            <span key={i}>{i}</span>
          ))}
          {r.more > 0 && <small>{tr("common.and_more", { more: r.more })}</small>}
        </span>
      ),
    },
    { key: "seller", hideBelow: 760, title: tr("common.seller"), sortValue: (r) => r.seller ?? "", text: (r) => r.seller ?? "—" },
    { key: "pay", hideBelow: 640, title: tr("common.payment"), text: (r) => PAY_TEXT[r.pay] ?? "—" },
    { key: "sum", title: tr("kit.sum"), align: "right", sortValue: (r) => signed(r, r.total), text: (r) => signedMoney(signed(r, r.total)), render: (r) => <b>{signedMoney(signed(r, r.total))}</b> },
    { key: "customer", off: true, title: tr("sales.customer"), sortValue: (r) => r.customer ?? "", text: (r) => r.customer ?? "—" },
    { key: "qty", off: true, title: tr("kit.quantity"), align: "right", sortValue: (r) => r.qty, text: (r) => `${r.qty} ${plural(r.qty, PAIRS)}`, cell: (r) => r.qty },
    { key: "discount", off: true, title: tr("kit.discount"), align: "right", sortValue: (r) => r.discount, text: (r) => (r.discount ? formatMoney(r.discount) : "—") },
    ...(profit
      ? [{ key: "profit", off: true, title: tr("money.profit"), align: "right" as const, sortValue: (r: ReceiptRow) => r.profit ?? 0, text: (r: ReceiptRow) => (r.profit === null ? "—" : signedMoney(r.profit)) }]
      : []),
    { key: "shift", off: true, title: tr("money.shift_number"), sortValue: (r) => r.shift ?? 0, text: (r) => (r.shift === null ? "—" : `№ ${noText(r.shift)}`) },
    { key: "fiscal", off: true, title: tr("sales.fiscal_no"), text: (r) => r.fiscal_number ?? "—" },
  ];
  const { columns, view, saveView, shown, menu, sheet } = useListColumns(LIST, known, () => setPage(0));
  // Сортировка — по всему списку, потом страница.
  const rows = sortRows(list?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((r) => selected.has(r.id));
  const sheetRows = chosen.length ? chosen : rows;
  const subtitle = chosen.length ? tr("sales.checks_selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, CHECKS) }), ...chips.map((c) => c.label)].join(" · ");
  const total = sheetRows.reduce((n, r) => n + signed(r, r.total), 0);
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
        columns: menu,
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
            filtered={Boolean(search.trim()) || chips.length > 0}
            count={`${list.count} ${plural(list.count, CHECKS)}`}
            rest={[tr("sales.sales_total", { salesTotal: formatMoney(list.sales_total) }), tr("sales.returns_total", { returnsTotal: formatMoney(list.returns_total) })]}
            selected={chosen.length ? [String(chosen.length), signedMoney(total)] : null}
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
      stale={stale}
      loadingLabel={tr("sales.checks_loading")}
      empty={rows.length === 0}
      filtered={Boolean(search.trim()) || chips.length > 0}
      emptyText={tr("sales.no_checks_yet")}
      onClear={() => {
        setSearch("");
        setFilters({ ...DEFAULTS, days: "0" });
      }}
      after={
        // В печать и файл уходит весь список: окно ждёт последнюю порцию.
        share &&
        list && (chosen.length > 0 || list.rows.length >= list.count) && (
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
                  ...sheet(sheetRows),
                  total: view.hidden.includes("sum") ? undefined : shown.map((c, i) => (c.key === "sum" ? signedMoney(total) : i === 0 ? tr("kit.total") : "")),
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
        rows={pageRows}
        rowKey={(r) => r.id}
        rowLabel={(r) => `${r.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(r.kind, r.number)}`}
        order={view.order}
        hidden={view.hidden}
        sort={sort}
        onSortChange={(n) => {
          setSort(n);
          setPage(0);
        }}
        onReorder={(order) => saveView({ ...view, order })}
        selected={selected}
        onSelect={(next) => {
          // Выбор на других страницах сохраняется.
          const kept = [...selected].filter((id) => !pageRows.some((r) => r.id === id));
          setSelected(new Set([...kept, ...next]));
        }}
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, CHECKS)} onPage={setPage} />}
        onRowClick={(r) => {
          window.location.hash = `#/sales/checks/${r.id}`;
        }}
      />
    </ListScreen>
  );
}
