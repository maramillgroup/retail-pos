import { ColumnsMenu, DataTable, DocSection, DoneBanner, KpiCards, dmy, localDay, plural } from "@retail/ui-kit";
import type { InventoryView } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr, trForms } from "../../../i18n";
import { can, productRows, type StockEnv } from "../env";
import { stockHref, unitsText, type Units } from "../kinds";
import { shortDateTime, useStoredView } from "../receipt/ReceiptDoc";
import { OpenReviews } from "./OpenReviews";
import { diffColumns } from "./ReviewStep";
import { ROW_FORMS, countTime, diffKey, goodsName, placesCount, signedMoney, sizePair } from "./text";

const GOODS: [string, string, string] = trForms("common.product_forms");

/** «Отчёт» проведённой инвентаризации (макет InventoryReport): итог, плитки и расхождения — только просмотр. */
export function ReportStep({ env, doc, units, onDecided }: { env: StockEnv; doc: InventoryView; units: Units; onDecided: () => Promise<void> }) {
  const { review } = doc;
  const full = doc.kind === "full";
  const columns = diffColumns(env, true);
  const [view, setView] = useStoredView("inventory.report", columns);
  const seeCost = can(env, "stock.products.view_cost");
  const none = tr("inventory.none");
  const pairs = (review?.rows ?? []).filter((r) => !r.rejected && r.kind === "regrade" && r.qty_diff < 0).map((r) => `${r.name} ${sizePair(r.size_label, r.pair_size)}`);
  // С правом на закупочную цену — сумма и под ней количество, без него — количество.
  const loss = (label: string, sum: number | null, qty: string) => ({ label, value: seeCost ? signedMoney(sum) : qty || none, sub: seeCost ? (qty ? tr("inventory.qty_by_cost", { qty }) : none) : undefined });
  const moved = review?.moved.length ?? 0;
  // Пересортица — две строки расхождения и одно решение. Не отклонённых больше, чем ждут, — часть подтверждена.
  const accepted = (review?.rows ?? []).filter((r) => !r.rejected && !(r.kind === "regrade" && r.qty_diff > 0)).length > doc.reviews_open;
  const tiles = [
    { label: tr("inventory.fact"), value: unitsText(units, doc.qty) || "0", sub: [placesCount(doc.places_done), countTime(doc.started_at, doc.finished_at)].filter(Boolean).join(" · ") },
    ...(review && full
      ? [
          loss(tr("inventory.shortage"), review.shortage, unitsText(units, review.shortage_qty)),
          loss(tr("inventory.surplus"), review.surplus, unitsText(units, review.surplus_qty)),
          { label: tr("inventory.regrade"), value: unitsText(units, review.regrade_qty) || none, sub: pairs.length > 2 ? `${pairs[0]} ${tr("common.and_more", { more: pairs.length - 1 })}` : pairs.join(", ") || undefined },
        ]
      : []),
    ...(review && !full
      ? [{ label: tr("inventory.reviews"), value: doc.reviews_open ? `${doc.reviews_open} ${plural(doc.reviews_open, ROW_FORMS)}` : none, sub: doc.reviews_open && doc.reviews_due ? tr("inventory.due_by", { date: dmy(localDay(doc.reviews_due)) }) : undefined }]
      : []),
    ...(review ? [{ label: tr("inventory.places_updated"), value: moved ? `${moved} ${plural(moved, GOODS)}` : none, sub: moved ? tr("inventory.found_elsewhere") : undefined }] : []),
  ];

  return (
    <>
      <DoneBanner strong={tr("inventory.posted_at", { at: doc.posted_at ? shortDateTime(doc.posted_at).replace(",", tr("common.at_time")) : "" })}>
        {full ? (
          <>
            {tr("inventory.done_full")}
            {doc.writeoffs.map((w) => (
              <span key={w.id}>
                {" "}
                {tr("inventory.done_writeoff")} <a href={stockHref("writeoffs", w.id)}>{tr("pages.writeoff_doc", { d: ` № ${noText(w.number)}` })}</a>
              </span>
            ))}
            {doc.reviews_open > 0 && ` ${tr("inventory.done_sold")}`}
          </>
        ) : (
          <>
            {accepted && `${tr("inventory.done_accepted")} `}
            {(moved > 0 || !accepted) && tr(moved ? "inventory.done_partial" : "inventory.done_unchanged")}
            {doc.reviews_open > 0 && (
              <>
                {" "}
                {tr("inventory.done_waiting")}
              </>
            )}
          </>
        )}
      </DoneBanner>
      <KpiCards label={tr("kit.totals")} items={tiles} />
      {doc.reviews_open > 0 && can(env, "stock.inventory.post") && <OpenReviews env={env} docId={doc.id} onDecided={onDecided} />}
      {review && (
        <DocSection
          title={tr("inventory.diffs")}
          label={tr("inventory.report")}
          tools={
            <ColumnsMenu
              columns={columns.map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
              order={view.order}
              hidden={view.hidden}
              onChange={(n) => setView({ ...view, order: n.order, hidden: n.hidden })}
              onReset={() => setView(null)}
            />
          }
        >
          {review.rows.length === 0 ? (
            <div className="uk-ds__empty">{tr("inventory.all_matches")}</div>
          ) : (
            <DataTable caption={tr("inventory.diffs")} columns={columns} rows={review.rows} rowKey={diffKey} rowHref={productRows(env.me.permissions)} rowLabel={goodsName} order={view.order} hidden={view.hidden} minWidth={520} />
          )}
        </DocSection>
      )}
    </>
  );
}
