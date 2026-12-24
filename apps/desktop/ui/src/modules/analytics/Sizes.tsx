import { ChartCard, ChartNote, DataTable, EmptyState, HeatMap, SizeTiles, type Column } from "@retail/ui-kit";
import type { SizesReport } from "../../api/client";
import { tr } from "../../i18n";
import { qtyText, stockHref, type Units } from "../stock/kinds";
import { reportForms } from "./forms";

type Scale = SizesReport["scales"][number];
type Out = SizesReport["running_out"][number];

/** «36 — 1, 37 — 2»: размеры, которых в закупе ноль, не называются (макет). */
const packText = (s: Scale) => s.sizes.filter((x) => x.pack > 0).map((x) => `${x.label} — ${x.pack}`).join(", ");
const sizesTitle = (s: Scale) => tr("analytics.sizes_title", { scale: s.name });

/** «Аналитика › Размеры» (макет Analytics; ТЗ §9.6): что продано и осталось, раскладка закупа, что заканчивается. */
export function Sizes({ r, units }: { r: SizesReport; units: Units }) {
  const columns: Column<Out>[] = [
    { key: "name", title: tr("kit.product"), render: (x) => <b>{x.name}</b> },
    { key: "size", title: tr("kit.size"), align: "center", render: (x) => x.size },
    { key: "sold", title: tr("analytics.sold"), align: "right", render: (x) => qtyText(units, x.sold, x.unit_code) },
    { key: "left", title: tr("analytics.left"), align: "right", render: (x) => qtyText(units, x.left, x.unit_code) },
  ];
  return (
    <>
      {r.scales.length === 0 && (
        <div className="uk-card">
          <EmptyState text={tr("analytics.no_sizes")} />
        </div>
      )}
      {r.scales.map((s) => (
        <ChartCard key={s.name} title={sizesTitle(s)}>
          <SizeTiles label={sizesTitle(s)} items={s.sizes.map((x) => ({ key: x.label, title: x.label, level: x.level, lines: [tr("analytics.tile_sold", { count: x.sold }), tr("analytics.tile_left", { count: x.left })] }))} />
          {packText(s) && <ChartNote>{tr("analytics.pack", { qty: qtyText(units, r.pack, s.unit_code), sizes: packText(s) })}</ChartNote>}
          {s.types.length > 1 && (
            <HeatMap
              wide
              caption={tr("analytics.type_sizes", { scale: s.name })}
              head={s.sizes.map((x) => x.label)}
              rows={s.types.map((t) => ({
                key: t.name,
                label: t.name,
                cells: t.cells.map((c) => ({ level: c.level, value: c.sold ? String(c.sold) : "", text: tr("analytics.type_cell", { type: t.name, size: c.label, sold: c.sold, left: c.left }) })),
              }))}
            />
          )}
        </ChartCard>
      ))}
      <ChartCard flush title={tr("analytics.running_out")}>
        {r.running_out.length === 0 ? (
          <EmptyState text={tr("analytics.running_out_none")} />
        ) : (
          <>
            <DataTable caption={tr("analytics.running_out")} columns={columns} rows={r.running_out} rowKey={(x) => `${x.product_id}${x.size}`} rowLabel={(x) => `${x.name} ${x.size}`} rowHref={(x) => stockHref("products", x.product_id)} />
            <ChartNote>{tr("analytics.running_out_note")}</ChartNote>
          </>
        )}
      </ChartCard>
    </>
  );
}

export function sizesForms(r: SizesReport, units: Units) {
  const head = [tr("kit.size"), tr("analytics.sold"), tr("analytics.left")];
  return reportForms([
    ...r.scales.map((s) => ({
      name: sizesTitle(s),
      table: { head, rows: s.sizes.map((x) => [x.label, String(x.sold), String(x.left)]), summary: packText(s) ? tr("analytics.pack", { qty: qtyText(units, r.pack, s.unit_code), sizes: packText(s) }) : undefined },
    })),
    { name: tr("analytics.running_out"), table: { head: [tr("kit.product"), ...head], rows: r.running_out.map((x) => [x.name, x.size, String(x.sold), String(x.left)]) } },
  ]);
}
