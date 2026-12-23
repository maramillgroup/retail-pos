import { useEffect, useState } from "react";
import { ColumnsMenu, DataTable, FilterField, FilterPanel, FoundLine, Icon, IconButton, ListScreen, PickList, StatusPill, formatMoney, plural, type Column, type SortState, filtersDiffer } from "@retail/ui-kit";
import { api, RequestError, type ReceiptList, type ReceiptRow } from "../../api/client";
import { useLink } from "../../api/link";
import { useStoredView } from "../stock/receipt/ReceiptDoc";

interface Filters {
  days: string;
  kind: string;
  seller: string;
  pay: string;
}

const DEFAULTS: Filters = { days: "2", kind: "", seller: "", pay: "" };
const PERIODS: [string, string][] = [
  ["1", "Сегодня"],
  ["2", "Последние 2 дня"],
  ["7", "7 дней"],
  ["30", "30 дней"],
  ["90", "90 дней"],
  ["0", "Всё время"],
];
const KINDS: [string, string][] = [
  ["", "Продажи и возвраты"],
  ["sale", "Продажи"],
  ["return", "Возвраты"],
];
const PAYS: [string, string][] = [
  ["", "Любая"],
  ["cash", "Наличные"],
  ["card", "Карта"],
  ["mixed", "Смешанная"],
];
const PAY_TEXT: Record<string, string> = { cash: "Наличные", card: "Карта", mixed: "Смешанная" };
const CHECKS: [string, string, string] = ["чек", "чека", "чеков"];
const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;

/** «№ 418», возврат — своя серия «№ 412‑В» (замечание 276). */
export const receiptNo = (kind: string, n: number | null) => `№ ${n ?? ""}${kind === "return" ? "‑В" : ""}`;

/** «12:40» сегодня, «вчера 18:44», раньше — «23.11, 17:05» (макет Trade). */
export function receiptTime(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const pad = (x: number) => String(x).padStart(2, "0");
  const hm = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? hm : days === 1 ? `вчера ${hm}` : `${pad(at.getDate())}.${pad(at.getMonth() + 1)}, ${hm}`;
}

/**
 * «Продажи › Чеки» (макет Trade; замечания 274 / 324): чеки продаж и возвратов магазина, поиск по номеру, товару и
 * скану штрихкода чека, «Фильтры» (Период, Тип, Продавец, Оплата) и таблетки; строка целиком открывает чек. Канал
 * продаж — «Магазин»: сайт и соцсети — этап 2.
 */
export function Receipts({ session, onLock }: { session: string; onLock: (reason: string | null) => void }) {
  const link = useLink();
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Filters>(DEFAULTS);
  const [draft, setDraft] = useState<Filters>(DEFAULTS);
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ReceiptList | null>(null);
  const [error, setError] = useState<string | null>(null);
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
          setError(e instanceof RequestError ? e.message : "Не удалось загрузить чеки");
        });
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, filters, search, tick]);

  const sellers: [string, string][] = [["", "Все"], ...(list?.sellers ?? []).map((s): [string, string] => [s.user_id, s.name])];
  const chips = [
    ...(filters.days !== "0" ? [{ key: "days", label: label(PERIODS, filters.days), onRemove: () => setFilters({ ...filters, days: "0" }) }] : []),
    ...(filters.kind ? [{ key: "kind", label: label(KINDS, filters.kind), onRemove: () => setFilters({ ...filters, kind: "" }) }] : []),
    ...(filters.seller ? [{ key: "seller", label: label(sellers, filters.seller), onRemove: () => setFilters({ ...filters, seller: "" }) }] : []),
    ...(filters.pay ? [{ key: "pay", label: label(PAYS, filters.pay), onRemove: () => setFilters({ ...filters, pay: "" }) }] : []),
  ];
  const rows = list?.rows ?? [];
  const columns: Column<ReceiptRow>[] = [
    { key: "no", title: "Чек", sortValue: (r) => r.number ?? 0, render: (r) => <b>{receiptNo(r.kind, r.number)}</b> },
    { key: "at", title: "Время", sortValue: (r) => r.at, render: (r) => receiptTime(r.at) },
    { key: "kind", title: "Тип", render: (r) => <StatusPill kind={r.kind === "return" ? "warn" : "ok"}>{r.kind === "return" ? "Возврат" : "Продажа"}</StatusPill> },
    {
      key: "items",
      title: "Товары",
      wrap: true,
      render: (r) => (
        <span className="uk-nt-cell">
          {r.items.map((i) => (
            <span key={i}>{i}</span>
          ))}
          {r.more > 0 && <small>{`и ещё ${r.more}`}</small>}
        </span>
      ),
    },
    { key: "seller", title: "Продавец", sortValue: (r) => r.seller ?? "", render: (r) => r.seller ?? "—" },
    { key: "pay", title: "Оплата", render: (r) => PAY_TEXT[r.pay] ?? "—" },
    { key: "channel", title: "Канал", render: () => "Магазин" },
    { key: "sum", title: "Сумма", align: "right", sortValue: (r) => (r.kind === "return" ? -r.total : r.total), render: (r) => <b>{r.kind === "return" ? `−${formatMoney(r.total)}` : formatMoney(r.total)}</b> },
  ];
  const [view, saveView] = useStoredView("sales.receipts", columns);
  const chosen = rows.filter((r) => selected.has(r.id));
  return (
    <ListScreen
      offline={link.offline}
      lead="Чеки продаж и возвратов магазина. Пробитый чек не изменяется — ошибку исправляют возвратом"
      toolbar={{
        search,
        onSearch: setSearch,
        placeholder: "Найти чек: номер, товар или скан штрихкода",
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
            showLabel="Показать"
          >
            <FilterField label="Период">{(id) => <PickList id={id} label="Период" value={draft.days} options={PERIODS} onChange={(v) => setDraft({ ...draft, days: v })} />}</FilterField>
            <FilterField label="Тип">{(id) => <PickList id={id} label="Тип" value={draft.kind} options={KINDS} onChange={(v) => setDraft({ ...draft, kind: v })} />}</FilterField>
            <FilterField label="Продавец">{(id) => <PickList id={id} label="Продавец" value={draft.seller} options={sellers} onChange={(v) => setDraft({ ...draft, seller: v })} />}</FilterField>
            <FilterField label="Оплата">{(id) => <PickList id={id} label="Оплата" value={draft.pay} options={PAYS} onChange={(v) => setDraft({ ...draft, pay: v })} />}</FilterField>
          </FilterPanel>
        )
      }
      chips={chips}
      found={
        list && (
          <FoundLine
            filtered
            count={`${rows.length} ${plural(rows.length, CHECKS)}`}
            rest={[`продажи ${formatMoney(list.sales_total)}`, `возвраты ${formatMoney(list.returns_total)}`]}
            selected={chosen.length ? [String(chosen.length)] : null}
            actions={
              <IconButton label="Снять выбор" onClick={() => setSelected(new Set())}>
                <Icon name="close" size={16} strokeWidth={2} />
              </IconButton>
            }
          />
        )
      }
      error={error}
      onRetry={() => setTick((x) => x + 1)}
      loading={list === null}
      loadingLabel="Загрузка чеков"
      empty={rows.length === 0}
      filtered={Boolean(search.trim()) || chips.length > 0}
      emptyText="Чеков пока нет"
      onClear={() => {
        setSearch("");
        setFilters({ ...DEFAULTS, days: "0" });
      }}
    >
      <DataTable
        caption="Чеки"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        rowLabel={(r) => `${r.kind === "return" ? "Возврат" : "Чек"} ${receiptNo(r.kind, r.number)}`}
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
