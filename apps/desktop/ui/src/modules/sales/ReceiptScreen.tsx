import { useEffect, useState, type ReactNode } from "react";
import { Banner, CardScreen, DataTable, DocActions, DocHeader, DocSection, DocTotals, Skeleton, StatusPill, formatDateTime, formatMoney, plural, dmy, todayIso, type Column } from "@retail/ui-kit";
import { api, RequestError, type CheckEvent, type CheckLineView, type CheckView } from "../../api/client";
import { useMayStart } from "../../app/security";
import { useCrumbs } from "../../app/crumbs";
import { noText } from "../../app/docNumber";
import { CheckTape, promoText } from "../pos/CheckTape";
import { useReceiptLook } from "../pos/receiptLook";
import { PrintExport } from "../print/PrintExport";
import { productRows } from "../stock/env";
import { CONFIRM_TEXT, shortDateTime } from "../stock/receipt/ReceiptDoc";
import { receiptNo } from "./Receipts";
import { orderHref, orderNo } from "./orders/model";
import { tr, trForms } from "../../i18n";
import { partnersHref } from "../partners/links";

const PAY_TEXT: Record<string, string> = { cash: tr("common.cash"), card: tr("common.card") };
const EVENTS: Record<string, string> = { sale: tr("common.sale"), return: tr("common.return"), copy: tr("pos.print_copy"), fiscal: tr("sales.fiscal_check") };
const PAIRS: [string, string, string] = trForms("common.pair_forms");

/**
 * Чек из «Продажи › Чеки» (макет CheckView; замечания 274 / 324): продавец, кассир, смена, фискальный чек, товары,
 * итоги и оплата, связанные возвраты, «История». «Оформить возврат» открывает его в кассе (замечание 420). Пробитый чек не изменяется — ошибку исправляют возвратом в кассе.
 */
export function ReceiptScreen({ session, storeName, id, permissions, onLock }: { session: string; storeName: string; id: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const can = (code: string) => permissions.includes(code);
  const [c, setC] = useState<CheckView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [look] = useReceiptLook(session);
  const [tick, setTick] = useState(0);
  const mayReturn = useMayStart("return");
  useEffect(() => {
    api
      .receipt(session, id)
      .then(setC)
      .catch((e: unknown) => {
        if (e instanceof RequestError && e.status === 401) return onLock(null);
        setError(e instanceof RequestError ? (e.status === 404 ? tr("sales.check_not_found") : e.message) : tr("sales.check_load_failed"));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, id, tick]);
  const title = c ? `${c.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(c.kind, c.number)}` : tr("kit.check");
  useCrumbs([{ label: tr("common.sales"), href: "#/sales" }, { label: tr("sales.checks"), href: "#/sales" }, { label: title }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!c) return <Skeleton />;
  const ret = c.kind === "return";
  const pairs = c.lines.reduce((n, l) => n + l.qty, 0);
  const cols: Column<CheckLineView>[] = [
    { key: "name", title: tr("kit.product"), wrap: true, render: (l) => (l.promo_name ? <span className="uk-nt-cell"><span>{l.name}</span><small>{promoText(l)}</small></span> : l.name) },
    { key: "size", title: tr("kit.size"), render: (l) => <b>{l.size_label ?? "—"}</b> },
    { key: "qty", title: tr("kit.quantity"), align: "right", render: (l) => String(l.qty) },
    { key: "price", title: tr("kit.price"), align: "right", render: (l) => formatMoney(l.price) },
    { key: "disc", title: tr("kit.discount"), align: "right", render: (l) => (l.discount > 0 ? `−${formatMoney(l.discount)}` : "—") },
    { key: "sum", title: tr("kit.sum"), align: "right", render: (l) => <b>{formatMoney(l.amount)}</b> },
  ];
  // У возврата деньги уходят покупателю — суммы оплаты с минусом, как «Итого» (замечание 368).
  const pays = c.payments.map((p) => ({ label: PAY_TEXT[p.method] ?? p.method, value: ret ? `−${formatMoney(p.amount)}` : formatMoney(p.amount) }));
  const returnable = can("pos.sell") && mayReturn && !ret && c.lines.some((l) => l.qty > l.returned_qty);
  const events: Column<CheckEvent>[] = [
    { key: "at", title: tr("common.date_time"), width: 160, render: (e) => shortDateTime(e.at) },
    { key: "what", title: tr("common.action"), render: (e) => <b>{EVENTS[e.action] ?? e.action}</b> },
    { key: "who", title: tr("common.employee"), render: (e) => e.employee || "—" },
    { key: "conf", hideBelow: 760, title: tr("common.confirmation"), render: (e) => CONFIRM_TEXT[e.confirmed_by] ?? e.confirmed_by },
    { key: "note", hideBelow: 600, title: tr("common.comment"), render: (e) => e.comment ?? "—" },
  ];
  // Данные удалены по просьбе покупателя — карточки больше нет, ссылки тоже.
  const buyer = !c.customer ? "—" : c.customer.name === null ? tr("customers.erased") : can("sales.customers.view") ? <a href={partnersHref("customers", c.customer.id)}>{c.customer.name}</a> : c.customer.name;
  const order = c.order && tr("sales.online_order_no", { no: orderNo(c.order.number) });
  const channel = !c.order ? tr("sales.store") : can("sales.orders.manage") ? <a href={orderHref(c.order.id)}>{order}</a> : order;
  const shift = tr("common.shift_no", { shift: noText(c.shift_number) });
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  return (
    <CardScreen
      header={
        <DocHeader
          title={title}
          status={<StatusPill kind={ret ? "warn" : "ok"}>{ret ? tr("common.return") : tr("common.sale")}</StatusPill>}
          meta={tr("sales.check_subtitle", { at: formatDateTime(c.at), pairs, pairs2: plural(pairs, PAIRS) })}
          actions={
            <DocActions
              items={[
                ...(returnable ? [{ icon: "undo" as const, label: tr("pos.make_return"), text: tr("pos.make_return"), onClick: () => (window.location.hash = `#/pos/return/${c.id}`) }] : []),
                { icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setShare(true) },
              ]}
            />
          }
        />
      }
      fields={[
        [tr("common.seller"), [c.seller ?? "—", ...(c.shared_with.length > 0 ? [c.shared_with.join(", ")] : [])].join(": ")],
        [tr("sales.cashier"), c.cashier],
        [tr("sales.device"), c.device],
        [tr("sales.customer"), buyer],
        [tr("sales.channel"), channel],
        // Смена и исходный чек — ссылками (замечание 368); смена — тем, кому её можно открыть.
        [tr("common.shift"), can("money.cash.view") ? <a href={`#/money/shifts/${c.shift_id}`}>{shift}</a> : shift],
        [tr("sales.fiscal_check"), c.fiscal_number ?? "—"],
        ...(ret
          ? ([
              [
                tr("sales.by_check"),
                c.original_check_id && c.original_number !== null ? <a href={`#/sales/checks/${c.original_check_id}`}>{tr("sales.by_check_no", { originalNumber: noText(c.original_number) })}</a> : "—",
              ],
              [tr("common.return_reason"), c.return_reason ? cap(c.return_reason) : "—"],
            ] as [string, ReactNode][])
          : []),
      ]}
      banners={printError && <Banner kind="error">{printError}</Banner>}
    >
      <DocSection title={tr("common.goods_count", { lines: c.lines.length })} label={tr("common.goods")}>
        <DataTable caption={tr("common.goods")} columns={cols} rows={c.lines} rowKey={(l) => l.id} rowHref={productRows(permissions)} rowLabel={(l) => tr("common.line_size", { l: l.name, sizeLabel: l.size_label ?? "—" })} />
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
      <DocSection title={tr("common.history")} label={tr("common.history")}>
        <DataTable caption={tr("sales.check_history")} columns={events} rows={c.history} rowKey={(e) => `${e.at}-${e.action}`} />
      </DocSection>
      {share && (
        <PrintExport
          session={session}
          storeName={storeName}
          title={title}
          subtitle={formatDateTime(c.at)}
          forms={[
            { key: "check", title: tr("kit.check"), desc: tr("print.check_desc"), fileName: `${title} ${dmy(todayIso())}`, tape: <CheckTape check={c} store={storeName} look={look} fiscal={c.fiscal_number ?? ""} /> },
            { key: "copy", title: tr("print.check_copy"), desc: tr("print.check_copy_desc"), fileName: `${title} ${tr("print.copy_word")} ${dmy(todayIso())}`, tape: <CheckTape check={c} store={storeName} look={look} copy fiscal={c.fiscal_number ?? ""} /> },
          ]}
          onError={setPrintError}
          onPrinted={() =>
            void api
              .receiptPrinted(session, c.id)
              .then(() => setTick((t) => t + 1))
              .catch(() => undefined)
          }
          onClose={() => setShare(false)}
        />
      )}
    </CardScreen>
  );
}
