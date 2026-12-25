import { CheckReceipt, formatDateTime, formatMoney } from "@retail/ui-kit";
import type { CheckLineView, CheckView } from "../../api/client";
import { noText } from "../../app/docNumber";
import { prefs } from "../../app/prefs";
import { tr } from "../../i18n";
import type { ReceiptLook } from "./receiptLook";

/** Товарный чек продажи или возврата на ленте — один и тот же в кассе и в «Продажи › Чеки»; `copy` — «копия». */
export function CheckTape({ check, store, look, copy = false, fiscal = "" }: { check: CheckView; store: string; look: ReceiptLook | null; copy?: boolean; fiscal?: string }) {
  const name = check.kind === "return" ? tr("common.return") : tr("common.sales_check");
  const no = checkNo(check.kind, check.number);
  return (
    <CheckReceipt
      tape={prefs.receiptTape()}
      store={store}
      head={look?.head}
      title={copy ? tr("pos.check_copy", { ret: name, c: no }) : `${name} № ${no}`}
      barcode={checkCode(check.kind, check.number)}
      meta={[
        formatDateTime(check.at),
        tr("pos.cashier_named", { cashier: check.cashier }),
        ...(check.seller && !check.shared ? [tr("pos.seller_named", { p: check.seller })] : []),
        ...(fiscal.trim() ? [tr("pos.fiscal_check_no", { fiscal: fiscal.trim() })] : []),
      ]}
      lines={check.lines.map(receiptLine)}
      totals={receiptTotals(check)}
      footer={look?.settings.footer || undefined}
      logo={look?.logo}
      size={look?.size}
    />
  );
}

/** Номер чека: продажа — «418», возврат — своя серия «2‑В» (замечание 276). */
export function checkNo(kind: string, n: number | null): string {
  return n === null ? "" : kind === "return" ? tr("pos.return_no", { n: noText(n) }) : noText(n);
}

/** Штрихкод номера чека продажи: «99» + номер из 10 цифр (ADR-0040 п. 2). */
function checkCode(kind: string, n: number | null): string | undefined {
  return kind === "sale" && n !== null ? `99${String(n).padStart(10, "0")}` : undefined;
}

/** «Ботильоны замша · 38». */
export function lineTitle(l: { name: string; size_label: string | null }): string {
  return `${l.name} · ${l.size_label ?? "—"}`;
}

/** «акция «Осень»» — откуда скидка строки; у ручной и без скидки — ничего. */
export function promoText(l: { promo_name: string | null }): string | undefined {
  return l.promo_name ? tr("pos.promo_named", { name: l.promo_name }) : undefined;
}

function receiptTotals(c: CheckView): [string, string][] {
  const ret = c.kind === "return";
  const out: [string, string][] = [[ret ? tr("pos.to_return") : tr("kit.total"), formatMoney(c.total)]];
  for (const p of c.payments) {
    out.push([p.method === "cash" ? tr("common.in_cash") : tr("common.by_card"), formatMoney(p.amount)]);
    if (p.cash_given !== null && p.cash_given > 0) out.push([tr("pos.received"), formatMoney(p.cash_given)]);
  }
  if (c.change > 0) out.push([tr("pos.change"), formatMoney(c.change)]);
  return out;
}

function receiptLine(l: CheckLineView) {
  return { name: lineTitle(l), qty: l.qty, price: formatMoney(l.price), discount: l.discount > 0 ? formatMoney(l.discount) : undefined, promo: promoText(l), amount: formatMoney(l.amount) };
}
