import { useEffect, useRef, useState } from "react";
import { Button, DataTable, FoundLine, Icon, IconButton, ListScreen, Pager, StatusPill, ToolButton, dmy, formatDateTime, formatMoney, plural, sortRows, todayIso, periodDates } from "@retail/ui-kit";
import { api, RequestError, type OrderRow } from "../../../api/client";
import { useLink } from "../../../api/link";
import { useListColumns, type ListColumn } from "../../../app/listColumns";
import { useAnswered, useListState } from "../../../app/listState";
import { useFilters } from "../../../app/filters";
import { tr, trForms } from "../../../i18n";
import { PrintExport, listForm } from "../../print/PrintExport";
import { OrderPanel } from "./OrderPanel";
import { CHANNELS, PAYMENTS, STATUSES, channelText, contactName, contactPhone, deliveryText, goodsText, orderHref, orderNo, ordersCount, paymentText, statusText, statusTone } from "./model";

interface Filters {
  period: string;
  channel: string;
  status: string;
  paid: string;
}

const LIST = "sales.orders";
const ORDER_FORMS: [string, string, string] = trForms("orders.forms");
const NEW_FORMS: [string, string, string] = trForms("orders.new_forms");
const NONE: Filters = { period: "", channel: "", status: "", paid: "" };
const PAID: [string, string][] = [
  ["yes", tr("orders.payment_paid")],
  ["no", tr("orders.payment_unpaid")],
  ["returned", tr("orders.with_return")],
];

function toQuery({ period, ...rest }: Filters, q: string) {
  return { ...rest, ...periodDates(period, todayIso()), q: q.trim() };
}

/** «Продажи › Заказы онлайн» (макет Orders, ADR-0072): заказы по телефону и из соцсетей, товар отложен до выдачи. */
export function Orders({ session, storeName, onLock }: { session: string; storeName: string; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const today = todayIso();
  const { filters, setFilters, clearFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, NONE);
  const [data, setData] = useState<OrderRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [tick, setTick] = useState(0);
  const [share, setShare] = useState(false);
  const [adding, setAdding] = useState(false);
  const lock = useRef(onLock);
  lock.current = onLock;
  const { stale, answered } = useAnswered(filters, search);
  useEffect(() => {
    setPage(0);
  }, [filters, search]);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      api
        .orders(session, toQuery(filters, search))
        .then((r) => {
          if (!live) return;
          setData(r);
          answered();
          setError(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return lock.current(null);
          setError(e instanceof Error ? e.message : tr("orders.load_failed"));
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session, filters, search, tick, answered]);

  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков».
  const known: ListColumn<OrderRow>[] = [
    { key: "number", title: "№", sortValue: (o) => o.number, text: (o) => orderNo(o.number) },
    { key: "at", title: tr("common.date_time"), sortValue: (o) => o.at, text: (o) => formatDateTime(o.at) },
    { key: "name", title: tr("sales.customer"), sortValue: contactName, text: contactName },
    { key: "goods", title: tr("common.goods"), wrap: true, hideBelow: 900, text: (o) => goodsText(o.goods) },
    { key: "total", title: tr("kit.sum"), align: "right", sortValue: (o) => o.total, text: (o) => formatMoney(o.total) },
    { key: "paid", title: tr("orders.payment"), hideBelow: 760, sortValue: (o) => PAYMENTS.findIndex(([k]) => k === o.payment), text: (o) => paymentText(o.payment) },
    {
      key: "status",
      title: tr("orders.status"),
      sortValue: (o) => STATUSES.findIndex(([k]) => k === o.status),
      text: (o) => (o.short ? `${statusText(o.status)} · ${tr("orders.short")}` : statusText(o.status)),
      render: (o) => (
        <>
          <StatusPill kind={statusTone(o.status)}>{statusText(o.status)}</StatusPill> {o.short && <StatusPill kind="danger">{tr("orders.short")}</StatusPill>}
        </>
      ),
    },
    { key: "phone", off: true, title: tr("suppliers.phone"), text: contactPhone },
    { key: "channel", off: true, title: tr("sales.channel"), sortValue: (o) => channelText(o.channel), text: (o) => channelText(o.channel) },
    { key: "delivery", off: true, title: tr("orders.delivery"), sortValue: (o) => deliveryText(o.delivery), text: (o) => deliveryText(o.delivery) },
    { key: "qty", off: true, title: tr("kit.qty"), align: "right", sortValue: (o) => o.qty, text: (o) => String(o.qty), cell: (o) => o.qty },
    { key: "comment", off: true, title: tr("common.comment"), wrap: true, text: (o) => o.comment ?? "—" },
  ];
  const { columns, view, saveView, menu, sheet } = useListColumns(LIST, known, () => setPage(0));
  const rows = sortRows(data ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((o) => selected.has(o.id));
  const sheetRows = chosen.length ? chosen : rows;
  const fresh = rows.filter((o) => o.status === "new").length;
  const bar = useFilters<Filters>({
    filters,
    setFilters,
    clear: clearFilters,
    none: NONE,
    forms: ORDER_FORMS,
    count: data && rows.length,
    countOf: async (f) => (await api.orders(session, toQuery(f, search))).length,
    defs: [
      { key: "period", label: tr("common.period"), at: "period", type: "period" },
      { key: "status", label: tr("orders.status"), at: "status", type: "many", options: STATUSES },
      { key: "channel", label: tr("sales.channel"), at: "kind", type: "many", options: CHANNELS },
      { key: "paid", label: tr("orders.payment"), at: "money", type: "many", options: PAID },
    ],
  });
  const filtered = bar.on || search.trim() !== "";
  const subtitle = chosen.length ? tr("orders.selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, ORDER_FORMS) }), ...bar.chips.map((c) => c.label)].join(" · ");
  const title = tr("sales.online_orders");

  return (
    <ListScreen
      offline={link.offline}
      lead={tr("orders.lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("orders.search"),
        ...bar.toolbar,
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: <ToolButton icon="plus" kind="primary" label={tr("orders.new")} popup="dialog" onClick={() => setAdding(true)} />,
      }}
      filters={bar.panel}
      chips={bar.chips}
      found={
        data && (
          <FoundLine
            filtered={filtered}
            count={ordersCount(rows.length)}
            rest={[formatMoney(rows.reduce((n, o) => n + (o.status === "cancelled" ? 0 : o.total), 0)), fresh ? `${fresh} ${plural(fresh, NEW_FORMS)}` : ""]}
            selected={chosen.length ? [String(chosen.length), formatMoney(chosen.reduce((n, o) => n + o.total, 0))] : null}
            actions={
              <IconButton label={tr("common.clear_selection")} onClick={() => setSelected(new Set())}>
                <Icon name="close" size={16} strokeWidth={2} />
              </IconButton>
            }
          />
        )
      }
      error={error}
      onRetry={() => setTick((t) => t + 1)}
      loading={data === null}
      stale={stale}
      loadingLabel={tr("orders.loading")}
      empty={rows.length === 0}
      filtered={filtered}
      emptyText={tr("orders.none_yet")}
      emptyAction={
        <Button variant="primary" onClick={() => setAdding(true)}>
          {tr("orders.new")}
        </Button>
      }
      onClear={() => {
        setSearch("");
        clearFilters();
      }}
      after={
        <>
          {adding && <OrderPanel session={session} view={null} onLock={onLock} onSaved={(v) => (window.location.hash = orderHref(v.order.id))} onClose={() => setAdding(false)} />}
          {share && (
            <PrintExport
              session={session}
              storeName={storeName}
              title={title}
              subtitle={subtitle}
              forms={[listForm({ title, subtitle, selected: chosen.length > 0, fileName: `${title} ${dmy(today)}`, table: sheet(sheetRows) })]}
              onError={setError}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <DataTable
        caption={title}
        columns={columns}
        rows={pageRows}
        rowKey={(o) => o.id}
        rowHref={(o) => orderHref(o.id)}
        rowLabel={(o) => tr("orders.order_no", { no: orderNo(o.number) })}
        sort={sort}
        onSortChange={(n) => {
          setSort(n);
          setPage(0);
        }}
        order={view.order}
        hidden={view.hidden}
        onReorder={(order) => saveView({ ...view, order })}
        selected={selected}
        onSelect={(next) => setSelected(new Set([...[...selected].filter((id) => !pageRows.some((o) => o.id === id)), ...next]))}
        minWidth={520}
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, ORDER_FORMS)} onPage={setPage} />}
      />
    </ListScreen>
  );
}
