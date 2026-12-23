import { useEffect, useState, type ReactNode } from "react";
import { Banner, CardScreen, DataTable, DocHeader, DocSection, DocTotals, Skeleton, StatusPill, formatDateTime, formatMoney, plural, type Column } from "@retail/ui-kit";
import { api, RequestError, type CheckLineView, type CheckView } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { receiptNo } from "./Receipts";
import { tr, trForms } from "../../i18n";

const PAY_TEXT: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card") };
const PAIRS: [string, string, string] = trForms("common.pair_forms");

/**
 * Чек из «Продажи › Чеки» (макет CheckView; замечания 274 / 324): продавец, кассир, смена, фискальный чек, товары,
 * итоги и оплата, связанные возвраты. Пробитый чек не изменяется — ошибку исправляют возвратом в кассе.
 */
export function ReceiptScreen({ session, id, onLock }: { session: string; id: string; onLock: (reason: string | null) => void }) {
  const [c, setC] = useState<CheckView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setC(null);
    api
      .receipt(session, id)
      .then(setC)
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? (e.status === 404 ? tr("sales.check_not_found") : e.message) : tr("sales.check_load_failed"));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, id]);
  const title = c ? `${c.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(c.kind, c.number)}` : tr("kit.check");
  useCrumbs([{ label: tr("common.sales"), href: "#/sales" }, { label: tr("sales.checks"), href: "#/sales" }, { label: title }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!c) return <Skeleton />;
  const ret = c.kind === "return";
  const pairs = c.lines.reduce((n, l) => n + l.qty, 0);
  const cols: Column<CheckLineView>[] = [
    { key: "name", title: tr("kit.product"), wrap: true, render: (l) => l.name },
    { key: "size", title: tr("kit.size"), render: (l) => <b>{l.size_label ?? "—"}</b> },
    { key: "qty", title: tr("kit.qty"), align: "right", render: (l) => String(l.qty) },
    { key: "price", title: tr("kit.price"), align: "right", render: (l) => formatMoney(l.price) },
    { key: "disc", title: tr("kit.discount"), align: "right", render: (l) => (l.discount > 0 ? `−${formatMoney(l.discount)}` : "—") },
    { key: "sum", title: tr("kit.sum"), align: "right", render: (l) => <b>{formatMoney(l.amount)}</b> },
  ];
  // У возврата деньги уходят покупателю — суммы оплаты с минусом, как «Итого» (замечание 368).
  const pays = c.payments.map((p) => ({ label: PAY_TEXT[p.method] ?? p.method, value: ret ? `−${formatMoney(p.amount)}` : formatMoney(p.amount) }));
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  return (
    <CardScreen
      header={
        <DocHeader
          title={title}
          status={<StatusPill kind={ret ? "warn" : "ok"}>{ret ? tr("common.return") : tr("common.sale")}</StatusPill>}
          meta={tr("sales.check_subtitle", { at: formatDateTime(c.at), pairs, pairs2: plural(pairs, PAIRS) })}
          actions={null}
        />
      }
      fields={[
        [tr("common.seller"), c.seller ?? "—"],
        [tr("sales.cashier"), c.cashier],
        [tr("sales.customer"), "—"],
        [tr("sales.channel"), tr("sales.store")],
        // Смена и исходный чек — ссылками (замечание 368).
        [tr("common.shift"), <a href={`#/money/shifts/${c.shift_id}`}>{tr("common.shift_no", { shift: c.shift_number })}</a>],
        [tr("sales.fiscal_check"), c.fiscal_number ?? "—"],
        ...(ret
          ? ([
              [
                tr("sales.by_check"),
                c.original_check_id && c.original_number !== null ? <a href={`#/sales/checks/${c.original_check_id}`}>{tr("sales.by_check_no", { originalNumber: c.original_number })}</a> : "—",
              ],
              [tr("common.return_reason"), c.return_reason ? cap(c.return_reason) : "—"],
            ] as [string, ReactNode][])
          : []),
      ]}
    >
      <DocSection title={tr("common.goods_count", { lines: c.lines.length })} label={tr("common.goods")}>
        <DataTable caption={tr("common.goods")} columns={cols} rows={c.lines} rowKey={(l) => l.id} />
      </DocSection>
      <DocTotals
        items={[
          { label: tr("sales.without_discount"), value: formatMoney(c.subtotal) },
          { label: tr("kit.discount"), value: c.discount_total > 0 ? `−${formatMoney(c.discount_total)}` : formatMoney(0) },
          ...pays,
          { label: tr("kit.total"), value: ret ? `−${formatMoney(c.total)}` : formatMoney(c.total) },
        ]}
      />
      {c.returns.length > 0 && (
        <DocSection title={tr("sales.returns_by_check")} label={tr("sales.returns_by_check")}>
          <DataTable
            caption={tr("sales.returns_by_check")}
            columns={[
              { key: "no", title: tr("kit.check"), render: (r) => receiptNo("return", r.number) },
              { key: "at", title: tr("common.date_time"), render: (r) => formatDateTime(r.at) },
              { key: "sum", title: tr("kit.sum"), align: "right", render: (r) => `−${formatMoney(r.total)}` },
            ]}
            rows={c.returns}
            rowKey={(r) => r.id}
            rowLabel={(r) => tr("sales.return_named", { r: receiptNo("return", r.number) })}
            onRowClick={(r) => {
              window.location.hash = `#/sales/checks/${r.id}`;
            }}
          />
        </DocSection>
      )}
    </CardScreen>
  );
}
