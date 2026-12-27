import { useEffect, useRef, useState } from "react";
import {
  Button,
  DataTable,
  FoundLine,
  Icon,
  IconButton,
  ListScreen,
  Pager,
  PlusButton,
  StatusPill,
  dmy,
  formatMoney,
  formatPhone,
  localDay,
  plural,
  sortRows,
  todayIso,
  periodDates,
} from "@retail/ui-kit";
import { api, RequestError, type Customer, type CustomerList } from "../../api/client";
import { useLink } from "../../api/link";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { useAnswered, useListState } from "../../app/listState";
import { useFilters, type Option } from "../../app/filters";
import { tr, trForms } from "../../i18n";
import { PrintExport, listForm } from "../print/PrintExport";
import { InviteDialog } from "./SignupInvite";
import { CUSTOMER_FORMS, birthdayText, customerName, customersCount, sizesText } from "./customerModel";

interface Filters {
  /** Дата регистрации. */
  period: string;
  birthday: string;
  purchases: string;
  idle_months: string;
  birthday_discount: string;
  marketing: string;
  size: string;
}
type Choice = Exclude<keyof Filters, "period" | "size">;

const LIST = "sales.customers";
const BIRTHDAYS: [string, string, string] = trForms("customers.birthday_forms");
const NONE: Filters = { period: "", birthday: "", purchases: "", idle_months: "", birthday_discount: "", marketing: "", size: "" };

/** Фильтры с готовыми ответами: подпись, варианты и текст таблетки. */
const CHOICES: { key: Choice; label: string; options: [string, string][] }[] = [
  {
    key: "purchases",
    label: tr("customers.purchases_list"),
    options: [
      ["yes", tr("customers.has_purchases")],
      ["no", tr("customers.no_purchases")],
    ],
  },
  {
    key: "idle_months",
    label: tr("customers.idle"),
    options: [
      ["6", tr("customers.idle_6")],
      ["12", tr("customers.idle_12")],
      ["24", tr("customers.idle_24")],
      ["36", tr("customers.idle_36")],
    ],
  },
  {
    key: "birthday",
    label: tr("customers.birthday"),
    options: [
      ["week", tr("customers.next_7_days")],
      ["month", tr("customers.this_month")],
    ],
  },
  {
    key: "birthday_discount",
    label: tr("customers.birthday_discount"),
    options: [
      ["yes", tr("customers.received_this_year")],
      ["no", tr("customers.not_received_this_year")],
    ],
  },
  {
    key: "marketing",
    label: tr("customers.mailing"),
    options: [
      ["yes", tr("customers.agreed")],
      ["no", tr("customers.not_agreed")],
    ],
  },
];

function toQuery({ period, ...rest }: Filters, q: string) {
  return { ...rest, ...periodDates(period, todayIso()), idle_months: rest.idle_months ? Number(rest.idle_months) : null, q: q.trim() };
}

/** «Продажи › Покупатели» (макет Customers, ADR-0066). Добавить покупателя сотрудник не может: он регистрируется сам. */
export function Customers({ session, storeName, canSettings, onLock }: { session: string; storeName: string; canSettings: boolean; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const today = todayIso();
  const { filters, setFilters, clearFilters, search, setSearch, sort, setSort } = useListState<Filters>(LIST, NONE);
  const [data, setData] = useState<CustomerList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [tick, setTick] = useState(0);
  const [share, setShare] = useState(false);
  const [invite, setInvite] = useState<"qr" | "link" | null>(null);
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
        .customers(session, toQuery(filters, search))
        .then((r) => {
          if (!live) return;
          setData(r);
          answered();
          setError(null);
        })
        .catch((e: unknown) => {
          if (!live) return;
          if (e instanceof RequestError && e.status === 401) return lock.current(null);
          setError(e instanceof Error ? e.message : tr("customers.load_failed"));
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session, filters, search, tick, answered]);

  const scales = data?.scales ?? [];
  // Состав и порядок — ТЗ, решение 23.12.2026 «столбцы списков».
  const known: ListColumn<Customer>[] = [
    { key: "name", title: tr("sales.customer"), sortValue: customerName, text: customerName },
    { key: "phone", title: tr("suppliers.phone"), text: (c) => formatPhone(c.phone) },
    { key: "purchases", title: tr("customers.purchases"), align: "right", hideBelow: 640, sortValue: (c) => c.purchases, text: (c) => String(c.purchases), cell: (c) => c.purchases },
    { key: "total", title: tr("kit.sum"), align: "right", sortValue: (c) => c.total, text: (c) => formatMoney(c.total) },
    { key: "last", title: tr("customers.last_purchase"), hideBelow: 760, sortValue: (c) => c.last_purchase_at ?? "", text: (c) => (c.last_purchase_at ? dmy(localDay(c.last_purchase_at)) : "—") },
    {
      key: "birthday",
      off: true,
      title: tr("customers.birthday"),
      sortValue: (c) => c.birth_date?.slice(5) ?? "",
      text: (c) => (c.birth_date ? birthdayText(c.birth_date) : "—"),
      render: (c) => (c.birth_date && c.birthday_soon ? <StatusPill kind="info">{birthdayText(c.birth_date)}</StatusPill> : c.birth_date ? birthdayText(c.birth_date) : "—"),
    },
    { key: "sizes", off: true, title: tr("customers.sizes"), text: (c) => sizesText(c.sizes, scales) || "—" },
    { key: "avg", off: true, title: tr("customers.avg_check"), align: "right", sortValue: (c) => c.avg_check ?? 0, text: (c) => (c.avg_check === null ? "—" : formatMoney(c.avg_check)) },
    { key: "returns", off: true, title: tr("customers.returns"), align: "right", sortValue: (c) => c.returns, text: (c) => String(c.returns), cell: (c) => c.returns },
    { key: "since", off: true, title: tr("customers.since_col"), sortValue: (c) => c.registered_at, text: (c) => dmy(localDay(c.registered_at)) },
    { key: "marketing", off: true, title: tr("customers.mailing"), sortValue: (c) => String(c.marketing), text: (c) => (c.marketing ? tr("customers.agreed") : tr("customers.not_agreed")) },
  ];
  const { columns, view, saveView, menu, sheet } = useListColumns(LIST, known, () => setPage(0));
  const rows = sortRows(data?.rows ?? [], columns, sort);
  const pageRows = rows.slice(page * view.perPage, (page + 1) * view.perPage);
  const chosen = rows.filter((c) => selected.has(c.id));
  const sheetRows = chosen.length ? chosen : rows;
  const bar = useFilters<Filters>({
    filters,
    setFilters,
    clear: clearFilters,
    none: NONE,
    forms: CUSTOMER_FORMS,
    count: data && rows.length,
    countOf: async (f) => (await api.customers(session, toQuery(f, search))).rows.length,
    defs: [
      { key: "period", label: tr("customers.registered"), at: "period", type: "period", chip: (period) => tr("customers.registered_chip", { period }) },
      ...CHOICES.map((c) => ({ ...c, at: "status" as const, type: "one" as const, chip: (text: string) => `${c.label}: ${text.toLowerCase()}` })),
      {
        key: "size",
        label: tr("customers.size"),
        at: "goods",
        type: "many",
        options: scales.flatMap((x) => x.values.map((v): Option => [v, v, x.name])),
        chip: (size) => tr("customers.size_chip", { size }),
      },
    ],
  });
  const filtered = bar.on || search.trim() !== "";
  const subtitle = chosen.length ? tr("customers.selected") : [tr("common.whole_list", { count: rows.length, count2: plural(rows.length, CUSTOMER_FORMS) }), ...bar.chips.map((c) => c.label)].join(" · ");
  const title = tr("common.customers");

  return (
    <ListScreen
      offline={link.offline}
      lead={tr("customers.lead")}
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: tr("customers.search"),
        ...bar.toolbar,
        columns: menu,
        onShare: () => setShare(true),
        shareCount: chosen.length || undefined,
        plus: (
          <PlusButton
            label={tr("customers.invite")}
            items={[
              { label: tr("customers.invite_qr"), onClick: () => setInvite("qr") },
              { label: tr("customers.invite_link"), onClick: () => setInvite("link") },
            ]}
          />
        ),
      }}
      filters={bar.panel}
      chips={bar.chips}
      found={
        data && (
          <FoundLine
            filtered={filtered}
            count={customersCount(rows.length)}
            rest={data.birthdays ? [tr("customers.birthdays_soon", { count: data.birthdays, forms: plural(data.birthdays, BIRTHDAYS) })] : []}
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
      onRetry={() => setTick((t) => t + 1)}
      loading={data === null}
      stale={stale}
      loadingLabel={tr("customers.loading")}
      empty={rows.length === 0}
      filtered={filtered}
      emptyText={tr("customers.none_yet")}
      emptyAction={
        <Button variant="primary" onClick={() => setInvite("qr")}>
          {tr("customers.invite")}
        </Button>
      }
      onClear={() => {
        setSearch("");
        clearFilters();
      }}
      after={
        <>
          {invite && <InviteDialog session={session} storeName={storeName} by={invite} canSettings={canSettings} onClose={() => setInvite(null)} />}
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
        rowKey={(c) => c.id}
        rowHref={(c) => `#/sales/customers/${c.id}`}
        rowLabel={customerName}
        sort={sort}
        onSortChange={(n) => {
          setSort(n);
          setPage(0);
        }}
        order={view.order}
        hidden={view.hidden}
        onReorder={(order) => saveView({ ...view, order })}
        selected={selected}
        onSelect={(next) => setSelected(new Set([...[...selected].filter((id) => !pageRows.some((c) => c.id === id)), ...next]))}
        minWidth={520}
        footer={<Pager page={page} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, CUSTOMER_FORMS)} onPage={setPage} />}
      />
    </ListScreen>
  );
}
