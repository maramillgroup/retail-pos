import { formatMoney } from "@retail/ui-kit";
import type { InventorySheetRow, InventoryView } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr } from "../../../i18n";
import type { PrintForm } from "../../print/PrintExport";
import type { Units } from "../kinds";
import { DIFF_TEXT, STATUS_TEXT, metaText, signedMoney, signedQty } from "./text";

/** Листы, которые собирает сервер: «Лист счёта» и, с правом сверки, «Инвентаризационная опись». */
export interface InventorySheets {
  sheet: InventorySheetRow[];
  act: InventorySheetRow[] | null;
}

/**
 * Печатные формы инвентаризации (макет InventoryDoc, ТЗ §10): отчёт, лист счёта — без числящегося количества, опись и
 * сличительная ведомость ИНВ-18. До проведения на них отметка статуса.
 */
export function inventoryForms(units: Units, doc: InventoryView, sheets: InventorySheets, seeCost: boolean): PrintForm[] {
  const heading = tr("inventory.title", { n: noText(doc.number) });
  const subtitle = metaText(doc, true);
  const mark = doc.status === "posted" ? undefined : STATUS_TEXT[doc.status];
  const unit = (code: string) => units.get(code)?.name_short ?? code;
  const file = (form: string) => tr("inventory.form_file", { form, n: noText(doc.number) });
  const goods = [tr("kit.product"), tr("common.article"), tr("kit.size"), tr("inventory.unit")];
  const cells = (r: { name: string; article: string; size_label: string | null; unit_code: string }) => [r.name, r.article, r.size_label ?? "—", unit(r.unit_code)];
  const { review } = doc;
  const forms: PrintForm[] = [];

  if (review)
    forms.push({
      key: "report",
      title: tr("inventory.report"),
      name: tr("inventory.report"),
      heading,
      subtitle,
      mark,
      fileName: file(tr("inventory.report")),
      table: {
        head: [tr("kit.product"), tr("common.article"), tr("kit.size"), tr("common.place"), tr("inventory.book_was"), tr("inventory.fact"), tr("inventory.diff"), ...(seeCost ? [tr("inventory.sum")] : []), tr("inventory.result")],
        rows: review.rows.map((r) => [
          r.name,
          r.article,
          r.size_label ?? "—",
          r.place_code ?? "—",
          String(r.qty_book),
          String(r.qty_fact),
          signedQty(r.qty_diff),
          ...(seeCost ? [signedMoney(r.cost_diff)] : []),
          DIFF_TEXT[r.kind] ?? r.kind,
        ]),
        summary: review.rows.length === 0 ? tr("inventory.all_matches") : seeCost ? tr("inventory.sums", { shortage: signedMoney(review.shortage), surplus: signedMoney(review.surplus) }) : undefined,
      },
    });

  forms.push({
    key: "sheet",
    title: tr("inventory.sheet"),
    desc: tr("inventory.sheet_hint"),
    name: tr("inventory.sheet"),
    heading: `${tr("inventory.sheet")} · ${heading}`,
    subtitle,
    fileName: file(tr("inventory.sheet")),
    sign: true,
    table: { head: [tr("common.place"), ...goods, tr("inventory.fact")], rows: sheets.sheet.map((r) => [r.place || "—", ...cells(r), ""]) },
  });

  if (sheets.act)
    forms.push({
      key: "act",
      title: tr("inventory.act"),
      name: tr("inventory.act_short"),
      heading: `${tr("inventory.act")} · ${heading}`,
      subtitle,
      mark,
      fileName: file(tr("inventory.act")),
      sign: true,
      table: {
        head: [tr("common.place"), ...goods, tr("kit.quantity"), tr("inventory.sale_price")],
        rows: sheets.act.map((r) => [r.place || "—", ...cells(r), String(r.qty ?? 0), r.sale_price === null ? "—" : formatMoney(r.sale_price)]),
      },
    });

  if (review)
    forms.push({
      key: "inv18",
      title: tr("inventory.inv18"),
      name: tr("inventory.inv18_short"),
      heading: `${tr("inventory.inv18_heading")} · ${heading}`,
      subtitle,
      mark,
      official: tr("inventory.inv18_law"),
      fileName: file(tr("inventory.inv18_heading")),
      sign: true,
      table: {
        head: ["№", ...goods, tr("inventory.in_fact"), tr("inventory.in_book"), tr("inventory.surplus"), tr("inventory.shortage"), ...(seeCost ? [tr("inventory.sum")] : [])],
        rows: review.rows.map((r, i) => [
          String(i + 1),
          ...cells(r),
          String(r.qty_fact),
          String(r.qty_book),
          r.qty_diff > 0 ? String(r.qty_diff) : "—",
          r.qty_diff < 0 ? String(-r.qty_diff) : "—",
          ...(seeCost ? [signedMoney(r.cost_diff)] : []),
        ]),
        summary: tr("inventory.regrade_included"),
      },
    });
  return forms;
}
