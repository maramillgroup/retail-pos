import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Banner,
  CardScreen,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DocActions,
  DocHeader,
  DocSection,
  GuideCards,
  ScreenLoading,
  StatusPill,
  Toast,
  ToolButton,
  formatDateTime,
  formatMoney,
  openWhatsApp,
  usePhone,
  useScanner,
  type Column,
} from "@retail/ui-kit";
import { api, RequestError, type OrderLineView, type OrderView, type ReasonView } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { noText } from "../../../app/docNumber";
import { tr } from "../../../i18n";
import { PrintExport } from "../../print/PrintExport";
import { sizesText } from "../../stock/docSteps";
import { stockHref } from "../../stock/kinds";
import { OrderPanel } from "./OrderPanel";
import { STEPS, allPicked, contactName, contactPhone, deliveryText, eventText, isActive, orderForms, orderFromText, orderNo, paymentText, pickedText, statusText, statusTone } from "./model";
import { partnersHref } from "../../partners/links";

const OTHER = tr("kit.other");

/**
 * Карточка заказа (макет OrderDetail, ADR-0072): шаги, товары со сборкой по скану, покупатель и оплата. Выдача — чеком
 * в кассе: «Выдать в кассе» открывает чек с товаром заказа.
 */
export function OrderScreen({ session, storeName, id, permissions, onLock }: { session: string; storeName: string; id: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const [d, setD] = useState<OrderView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const phone = usePhone();
  const Goods = phone?.Goods;
  const [dropping, setDropping] = useState<OrderLineView | null>(null);
  const [open, setOpen] = useState<"edit" | "cancel" | "share" | null>(null);
  const [reasons, setReasons] = useState<ReasonView[]>([]);
  const [busy, setBusy] = useState(false);
  const lock = useRef(onLock);
  lock.current = onLock;
  const message = useCallback((e: unknown, fallback: string) => {
    if (e instanceof RequestError && e.status === 401) {
      lock.current(null);
      return null;
    }
    return e instanceof Error ? e.message : fallback;
  }, []);
  useEffect(() => {
    let live = true;
    api
      .order(session, id)
      .then((v) => live && setD(v))
      .catch((e: unknown) => {
        if (live) setError(e instanceof RequestError && e.status === 404 ? tr("orders.not_found") : message(e, tr("orders.card_failed")));
      });
    return () => {
      live = false;
    };
  }, [session, id, message]);

  // Действия с заказом идут по очереди: коробки сканируют подряд, и ни один скан не теряется, пока сохраняется
  // предыдущий (замечание 811). Повторное нажатие кнопки во время сохранения не действует.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  const enqueue = (action: () => Promise<OrderView>, done?: string) => {
    waiting.current += 1;
    setBusy(true);
    queue.current = queue.current.then(async () => {
      setNotice(null);
      try {
        setD(await action());
        if (done) setToast(done);
      } catch (e) {
        setNotice(message(e, tr("common.save_failed")));
      } finally {
        waiting.current -= 1;
        if (waiting.current === 0) setBusy(false);
      }
    });
    return queue.current;
  };
  const run = async (action: () => Promise<OrderView>, done?: string) => {
    if (!busy) await enqueue(action, done);
  };
  const live = d !== null && isActive(d.order.status);
  useScanner((code) => void enqueue(() => api.pickOrder(session, id, { code, line_id: null, picked: null })), live && open === null, undefined, 3, notice ?? (d && pickedText(d.lines)));

  const o = d?.order;
  const title = o ? tr("orders.order_no", { no: orderNo(o.number) }) : tr("orders.order");
  useCrumbs([{ label: tr("common.sales"), href: "#/sales" }, { label: tr("sales.online_orders"), href: "#/sales/orders" }, { label: title }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!d || !o) return <ScreenLoading label={tr("orders.loading_one")} />;

  const ready = allPicked(d.lines);
  const step = STEPS.indexOf(o.status);
  const at = formatDateTime(o.at);
  const paid = o.payment === "paid" && d.paid_at ? tr("orders.paid_at", { at: formatDateTime(d.paid_at) }) : paymentText(o.payment);
  const history = (event: string) => d.history.find((h) => h.event === event);
  const stepNote = (key: string) => {
    const e = history(key === "new" ? "create" : key);
    return e ? [formatDateTime(e.at), e.author].filter(Boolean).join(" · ") : key === "assembling" || key === "assembled" ? pickedText(d.lines) : tr("orders.by_check");
  };
  const goods: Column<OrderLineView>[] = [
    {
      key: "name",
      title: tr("kit.product"),
      wrap: true,
      render: (l) => (
        <span className="uk-nt-cell">
          <span>{l.name}</span>
          <small>{[tr("common.article_short", { article: l.article }), l.promo_name].filter(Boolean).join(" · ")}</small>
          {l.have !== null && l.have < l.qty && <small className="uk-ord-short">{tr("orders.have_only", { count: l.have })}</small>}
        </span>
      ),
    },
    { key: "size", title: tr("kit.size"), render: (l) => l.size ?? "—" },
    { key: "place", title: tr("common.place"), hideBelow: 640, render: (l) => l.place ?? "—" },
    { key: "qty", title: tr("kit.quantity"), align: "right", render: (l) => l.qty },
    { key: "price", title: tr("kit.price"), align: "right", hideBelow: 760, render: (l) => formatMoney(l.price) },
    { key: "sum", title: tr("kit.sum"), align: "right", render: (l) => formatMoney(l.amount) },
    {
      key: "picked",
      title: tr("orders.picked"),
      align: "right",
      render: (l) => (
        <span className="uk-ord-pick">
          {tr("orders.of", { picked: l.picked, qty: l.qty })}
          <Checkbox
            label={tr("orders.pick_line", { name: tr("common.line_size", { l: l.name, sizeLabel: l.size ?? "—" }) })}
            checked={l.picked >= l.qty}
            mixed={l.picked > 0 && l.picked < l.qty}
            disabled={!live || busy}
            onChange={() => void pickLine(l)}
          />
        </span>
      ),
    },
  ];
  const pickLine = (l: OrderLineView) => run(() => api.pickOrder(session, id, { code: null, line_id: l.id, picked: l.picked >= l.qty ? 0 : l.qty }));
  const dropLine = async (l: OrderLineView) => {
    const lines = d.lines.filter((x) => x.id !== l.id).map((x) => ({ sku_id: x.sku_id, qty: x.qty }));
    setD(await api.updateOrder(session, id, { id, channel: o.channel, contact_name: o.contact_name ?? "", contact_phone: o.contact_phone ?? "", delivery: o.delivery, address: d.address, comment: o.comment, paid: o.paid, lines, version: d.version }));
    setDropping(null);
  };
  const to = (status: string) => () => void run(() => api.setOrderStatus(session, id, { status }), statusText(status));
  const canSell = permissions.includes("pos.sell");
  const primary = !live ? null : o.status === "new" ? (
    <ToolButton icon="forward" kind="primary" label={tr("orders.start")} text={tr("orders.start")} disabled={busy} onClick={to("assembling")} />
  ) : o.status === "assembling" ? (
    <ToolButton icon="checkCircle" kind="primary" label={tr("orders.ready")} text={tr("orders.ready")} disabled={busy || !ready} title={ready ? undefined : tr("orders.pick_first")} onClick={to("assembled")} />
  ) : canSell ? (
    <ToolButton icon="pos" kind="primary" label={tr("orders.issue")} text={tr("orders.issue")} href={`#/pos?order=${id}`} />
  ) : null;
  const other = reasons.find((r) => r.name.toLowerCase() === OTHER.toLowerCase());
  const askCancel = async () => {
    try {
      setReasons((await api.references(session)).reasons.filter((r) => r.operation === "order_cancel"));
      setOpen("cancel");
    } catch (e) {
      setNotice(message(e, tr("orders.card_failed")));
    }
  };

  return (
    <CardScreen
      header={
        <DocHeader
          title={title}
          status={<StatusPill kind={statusTone(o.status)}>{statusText(o.status)}</StatusPill>}
          meta={[orderFromText(o.channel), at, d.author, paid].filter(Boolean).join(" · ")}
          actions={
            <DocActions
              doc
              primary={primary}
              items={[
                ...(live ? [{ icon: "pencil" as const, label: tr("common.edit"), text: tr("common.edit"), popup: "dialog" as const, onClick: () => setOpen("edit") }] : []),
                { icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setOpen("share") },
                // Телефон: при сборке — сканер, у собранного «Выдать» — и галочкой вверху, и с подписью внизу.
                ...(phone?.scan && live && o.status === "assembling" && !ready ? [{ icon: "barcode" as const, label: tr("stock.scan"), onClick: phone.scan }] : []),
                ...(live && (phone ? o.status !== "assembling" || ready : o.status !== "assembled") && canSell ? [{ icon: "pos" as const, label: tr("orders.issue"), short: tr("orders.issue_short"), href: `#/pos?order=${id}` }] : []),
                ...(live ? [{ icon: "money" as const, label: tr(o.paid ? "orders.unmark_paid" : "orders.mark_paid"), onClick: () => void run(() => api.setOrderPaid(session, id, { paid: !o.paid })) }] : []),
                ...(o.contact_phone ? [{ icon: "whatsapp" as const, label: tr("orders.write_whatsapp"), onClick: () => void openWhatsApp((o.contact_phone ?? "").replace(/\D/g, ""), tr("orders.whatsapp_text", { store: storeName, no: orderNo(o.number), status: statusText(o.status).toLowerCase(), total: formatMoney(o.total) })) }] : []),
                ...(live ? [{ icon: "xCircle" as const, label: tr("orders.cancel"), short: tr("common.revert"), danger: true, popup: "dialog" as const, onClick: () => void askCancel() }] : []),
              ]}
            />
          }
        />
      }
      banners={
        <>
          {notice && <Banner kind="error">{notice}</Banner>}
          {live && o.short && <Banner kind="warn">{tr("orders.short_text")}</Banner>}
          {o.status === "cancelled" && <Banner kind="warn">{tr(o.paid ? "orders.cancelled_paid" : "orders.cancelled_reason", { reason: d.cancel_reason ?? "—" })}</Banner>}
          {o.status !== "cancelled" && (
            <GuideCards label={tr("orders.steps")} items={STEPS.map((key, i) => ({ key, title: statusText(key), note: stepNote(key), state: i < step || o.status === "issued" ? "done" : i === step ? "active" : "later" }))} />
          )}
        </>
      }
      fields={[
        [tr("sales.customer"), d.customer_id && permissions.includes("sales.customers.view") ? <a className="uk-inv-link" href={partnersHref("customers", d.customer_id)}>{contactName(o)}</a> : contactName(o)],
        [tr("suppliers.phone"), contactPhone(o)],
        [tr("orders.delivery"), [deliveryText(o.delivery), d.address].filter(Boolean).join(" · ")],
        [tr("common.comment"), o.comment ?? "—"],
        ...(d.discount ? [[tr("kit.discount"), formatMoney(d.discount)] as [string, string]] : []),
        [tr("kit.total"), <b key="total">{formatMoney(o.total)}</b>],
        [tr("orders.payment"), paid],
        ...(d.check
          ? [
              [
                tr("orders.issued_by"),
                permissions.includes("sales.receipts.view") ? (
                  <a key="check" className="uk-inv-link" href={`#/sales/checks/${d.check.id}`}>
                    {tr("orders.check_no", { no: noText(d.check.number) || "—", total: formatMoney(d.check.total) })}
                  </a>
                ) : (
                  tr("orders.check_no", { no: noText(d.check.number) || "—", total: formatMoney(d.check.total) })
                ),
              ] as [string, ReactNode],
            ]
          : []),
      ]}
      after={
        <>
          {open === "edit" && (
            <OrderPanel
              session={session}
              view={d}
              onLock={onLock}
              onSaved={(v) => {
                setD(v);
                setOpen(null);
                setToast(tr("orders.saved"));
              }}
              onClose={() => setOpen(null)}
            />
          )}
          {open === "cancel" && (
            <ConfirmDialog
              title={tr("orders.cancel_question", { no: orderNo(o.number) })}
              text={tr(o.paid ? "orders.cancel_text_paid" : "orders.cancel_text")}
              okLabel={tr("orders.cancel")}
              reasonLabel={tr("kit.reason")}
              reasons={reasons.filter((r) => r !== other).map((r) => r.name)}
              pin={false}
              onConfirm={async (_, reason) => {
                const known = reasons.find((r) => r !== other && r.name === reason);
                setD(await api.cancelOrder(session, id, { reason_id: (known ?? other)?.id ?? "", text: known ? null : reason }));
                setOpen(null);
                setToast(tr("orders.cancelled_toast"));
              }}
              onClose={() => setOpen(null)}
            />
          )}
          {dropping && <ConfirmDialog title={tr("orders.drop_line_q", { goods: dropping.name })} text={tr("orders.drop_line_text")} okLabel={tr("orders.drop_line")} pin={false} onConfirm={() => dropLine(dropping)} onClose={() => setDropping(null)} />}
          {toast && <Toast message={toast} onDone={() => setToast(null)} />}
          {open === "share" && <PrintExport session={session} storeName={storeName} title={title} subtitle={at} forms={orderForms(d, at, formatMoney)} onError={setNotice} onClose={() => setOpen(null)} />}
        </>
      }
    >
      <DocSection title={tr("common.goods")} label={tr("common.goods")} tools={<span className="uk-text-soft" role="status">{pickedText(d.lines)}</span>}>
        {live && !ready && <p className="uk-ds__text">{tr("orders.scan_hint")}</p>}
        {Goods ? (
          <Goods
            label={tr("orders.goods_in_order")}
            rows={d.lines.map((l) => {
              const done = l.picked >= l.qty;
              const can = live && !busy;
              return {
                key: l.id,
                title: l.name,
                sub: [sizesText([{ size_label: l.size, qty: l.qty }]), l.place && tr("inventory.place_lower", { place: l.place }), l.article].filter(Boolean).join(" · "),
                value: formatMoney(l.amount),
                photo: l.photo_file_id,
                tag: l.have !== null && l.have < l.qty ? tr("orders.have_only", { count: l.have }) : done ? tr("orders.picked") : l.picked > 0 ? tr("orders.picked_of", { picked: l.picked, qty: l.qty }) : undefined,
                tone: l.have !== null && l.have < l.qty ? "bad" : done ? "ok" : "warn",
                left: can ? [{ key: "pick", label: tr(done ? "orders.unpick" : "orders.picked"), icon: done ? "undo" : "readAll", tone: "main", run: () => void pickLine(l) }] : [],
                right: can && d.lines.length > 1 ? [{ key: "drop", label: tr("orders.drop_line"), icon: "trash", tone: "bad", run: () => setDropping(l) }] : [],
                picked: live ? done : undefined,
                onCheck: can ? () => void pickLine(l) : undefined,
                onClick: () => (window.location.hash = stockHref("products", l.product_id)),
              };
            })}
          />
        ) : (
          <DataTable caption={tr("orders.goods_in_order")} columns={goods} rows={d.lines} rowKey={(l) => l.id} rowHref={(l) => stockHref("products", l.product_id)} rowLabel={(l) => l.name} />
        )}
      </DocSection>
      <DocSection title={tr("common.history")} label={tr("common.history")}>
        <DataTable
          caption={tr("orders.history")}
          columns={[
            { key: "at", title: tr("common.date_time"), render: (h) => formatDateTime(h.at) },
            { key: "what", title: tr("common.action"), render: (h) => eventText(h.event) },
            { key: "who", title: tr("common.employee"), render: (h) => h.author ?? "—" },
          ]}
          rows={d.history}
          rowKey={(h) => `${h.at}${h.event}`}
        />
      </DocSection>
    </CardScreen>
  );
}
