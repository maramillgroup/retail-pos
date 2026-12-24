import { useState } from "react";
import { ChartCard, ChartNote, DataTable, EmptyState, Pager, StatusPill, formatMoney, formatPercentBp, plural, sortRows, type SortState } from "@retail/ui-kit";
import type { GoodsReport, GoodsRow, IdleRow } from "../../api/client";
import { useListColumns, type ListColumn } from "../../app/listColumns";
import { tr, trForms, type StringKey } from "../../i18n";
import { qtyText, stockHref, type Units } from "../stock/kinds";
import { reportForms } from "./forms";

const GROUP = { A: "ok", B: "info", C: "warn" } as const;
const money = (v: number | null) => (v === null ? "—" : formatMoney(v));
const percent = (v: number | null) => (v === null ? "—" : formatPercentBp(v));

function goodsColumns(units: Units, profit: boolean): ListColumn<GoodsRow>[] {
  return [
    { key: "name", title: tr("kit.product"), sortValue: (g) => g.name, text: (g) => g.name, render: (g) => <b>{g.name}</b> },
    { key: "article", off: true, title: tr("common.article"), sortValue: (g) => g.article, text: (g) => g.article || "—" },
    { key: "category", off: true, title: tr("common.type"), sortValue: (g) => g.category, text: (g) => g.category },
    { key: "group", title: tr("analytics.group"), align: "center", sortValue: (g) => g.group ?? "D", text: (g) => g.group ?? "—", render: (g) => (g.group ? <StatusPill kind={GROUP[g.group as keyof typeof GROUP]}>{g.group}</StatusPill> : "—") },
    { key: "sold", title: tr("analytics.sold"), align: "right", sortValue: (g) => g.sold, text: (g) => qtyText(units, g.sold, g.unit_code), cell: (g) => g.sold },
    { key: "revenue", title: tr("common.revenue"), align: "right", sortValue: (g) => g.revenue, text: (g) => formatMoney(g.revenue) },
    ...(profit
      ? ([
          { key: "profit", title: tr("analytics.profit"), align: "right", sortValue: (g) => g.profit ?? Number.MIN_SAFE_INTEGER, text: (g) => money(g.profit) },
          { key: "margin", off: true, title: tr("analytics.margin"), align: "right", sortValue: (g) => g.margin_bp ?? Number.MIN_SAFE_INTEGER, text: (g) => percent(g.margin_bp) },
        ] satisfies ListColumn<GoodsRow>[])
      : []),
    { key: "through", hideBelow: 760, title: tr("analytics.sell_through"), align: "right", sortValue: (g) => g.sell_through_bp ?? -1, text: (g) => percent(g.sell_through_bp) },
    { key: "left", hideBelow: 640, title: tr("analytics.left"), align: "right", sortValue: (g) => g.left, text: (g) => qtyText(units, g.left, g.unit_code), cell: (g) => g.left },
  ];
}

const daysText = (n: number) => `${n} ${plural(n, trForms("analytics.days_forms"))}`;
const adviceText = (g: IdleRow) => tr(`analytics.advice_${g.advice}` as StringKey, { percent: g.percent });

function idleColumns(units: Units, cost: boolean): ListColumn<IdleRow>[] {
  return [
    { key: "name", title: tr("kit.product"), sortValue: (g) => g.name, text: (g) => g.name, render: (g) => <b>{g.name}</b> },
    { key: "article", off: true, title: tr("common.article"), sortValue: (g) => g.article, text: (g) => g.article || "—" },
    { key: "days", title: tr("analytics.idle_days"), align: "right", sortValue: (g) => g.days, text: (g) => daysText(g.days), cell: (g) => g.days },
    { key: "left", title: tr("analytics.left"), align: "right", sortValue: (g) => g.left, text: (g) => qtyText(units, g.left, g.unit_code), cell: (g) => g.left },
    ...(cost ? ([{ key: "frozen", title: tr("analytics.frozen"), align: "right", sortValue: (g) => g.frozen ?? 0, text: (g) => money(g.frozen) }] satisfies ListColumn<IdleRow>[]) : []),
    { key: "advice", hideBelow: 900, wrap: true, title: tr("analytics.advice"), sortValue: (g) => g.advice, text: adviceText },
    { key: "price", off: true, title: tr("analytics.stock_sale"), align: "right", sortValue: (g) => g.price, text: (g) => formatMoney(g.price) },
    {
      key: "new",
      title: tr("analytics.new_price"),
      align: "right",
      sortValue: (g) => g.new_price,
      text: (g) => formatMoney(g.new_price),
      render: (g) => (
        <>
          {formatMoney(g.new_price)} {g.below_cost && <StatusPill kind="danger">{tr("analytics.below_cost")}</StatusPill>}
        </>
      ),
    },
  ];
}

/** Таблица отчёта: ⚙, сортировка, страницы; строка открывает карточку товара. */
function GoodsTable<T extends { product_id: string; name: string }>({ list, title, note, known, rows, empty }: { list: string; title: string; note: string; known: ListColumn<T>[]; rows: T[]; empty: string }) {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<SortState | null>(null);
  const { columns, view, saveView, menu } = useListColumns(list, known, () => setPage(0));
  // Другой период — меньше страниц: показывается последняя, а не пустая.
  const at = Math.min(page, Math.max(0, Math.ceil(rows.length / view.perPage) - 1));
  const shown = sortRows(rows, columns, sort).slice(at * view.perPage, (at + 1) * view.perPage);
  return (
    <ChartCard flush title={title} aside={menu}>
      {rows.length === 0 ? (
        <EmptyState text={empty} />
      ) : (
        <>
          <DataTable
            caption={title}
            columns={columns}
            rows={shown}
            rowKey={(g) => g.product_id}
            rowLabel={(g) => g.name}
            rowHref={(g) => stockHref("products", g.product_id)}
            order={view.order}
            hidden={view.hidden}
            sort={sort}
            onSortChange={(s) => {
              setSort(s);
              setPage(0);
            }}
            onReorder={(order) => saveView({ ...view, order })}
            footer={<Pager page={at} pageSize={view.perPage} total={rows.length} unit={plural(rows.length, trForms("common.product_forms"))} onPage={setPage} />}
          />
          <ChartNote>{note}</ChartNote>
        </>
      )}
    </ChartCard>
  );
}

const abcTitle = (r: GoodsReport) => tr(r.by_profit ? "analytics.abc_profit" : "analytics.abc_revenue");

/** «Аналитика › Товары» (макет Analytics): вклад в прибыль и залежавшийся товар с советом. */
export function Goods({ r, units }: { r: GoodsReport; units: Units }) {
  const note = [tr(r.by_profit ? "analytics.abc_note_profit" : "analytics.abc_note_revenue"), r.delivery ? tr("analytics.delivery_note", { sum: formatMoney(r.delivery) }) : ""].filter(Boolean).join(" ");
  return (
    <>
      <GoodsTable list="analytics.goods" title={abcTitle(r)} note={note} known={goodsColumns(units, r.by_profit)} rows={r.rows} empty={tr("analytics.no_sales")} />
      <GoodsTable list="analytics.idle" title={tr("analytics.idle")} note={tr("analytics.idle_note", { days: r.idle_days })} known={idleColumns(units, r.by_profit)} rows={r.idle} empty={tr("analytics.idle_none")} />
    </>
  );
}

/** Лист печати — все столбцы, и выключенные в ⚙. */
function sheet<T>(known: ListColumn<T>[], rows: T[]) {
  return { head: known.map((c) => c.title), rows: rows.map((x) => known.map((c) => c.text(x))), cells: rows.map((x) => known.map((c) => (c.cell ? c.cell(x) : c.text(x)))) };
}

export function goodsForms(r: GoodsReport, units: Units) {
  return reportForms([
    { name: abcTitle(r), table: sheet(goodsColumns(units, r.by_profit), r.rows) },
    { name: tr("analytics.idle"), table: sheet(idleColumns(units, r.by_profit), r.idle) },
  ]);
}
