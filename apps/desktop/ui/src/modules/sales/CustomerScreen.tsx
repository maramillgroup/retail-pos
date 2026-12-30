import { useEffect, useRef, useState, type ReactNode } from "react";
import { Banner, CardScreen, ColumnsMenu, DataTable, DocActions, DocHeader, DocSection, KpiCards, SettingsNote, Skeleton, Toast, dmy, formatDateTime, formatMoney, formatPhone, localDay, todayIso, type Column } from "@retail/ui-kit";
import { api, RequestError, type CustomerEvent, type CustomerPurchase, type CustomerView } from "../../api/client";
import { ActionConfirm } from "../../app/security";
import { useCrumbs } from "../../app/crumbs";
import type { ListView } from "../../app/prefs";
import { tr } from "../../i18n";
import { PrintExport } from "../print/PrintExport";
import { useStoredView } from "../stock/receipt/ReceiptDoc";
import { CustomerPanel } from "./CustomerPanel";
import { receiptNo } from "./Receipts";
import { birthdayText, customerEvent, customerName, rulesVersion, sizesText } from "./customerModel";
import { PARTNERS_HASH, partnersHref } from "../partners/links";

interface TextColumn<T> extends Omit<Column<T>, "render"> {
  text: (r: T) => string;
  render?: (r: T) => ReactNode;
}
const onScreen = <T,>(cols: TextColumn<T>[]): Column<T>[] => cols.map((c) => ({ ...c, render: c.render ?? c.text }));
const back = (p: CustomerPurchase) => p.kind === "return";
const money = (p: CustomerPurchase, n: number) => (back(p) ? `−${formatMoney(n)}` : formatMoney(n));

const HISTORY: TextColumn<CustomerEvent>[] = [
  { key: "at", title: tr("common.date_time"), sortValue: (h) => h.at, text: (h) => formatDateTime(h.at) },
  { key: "action", title: tr("common.action"), text: (h) => customerEvent(h).action },
  { key: "who", title: tr("common.employee"), text: (h) => customerEvent(h).author },
  { key: "conf", title: tr("common.confirmation"), hideBelow: 760, text: (h) => customerEvent(h).confirmed },
  { key: "note", title: tr("common.comment"), wrap: true, text: (h) => customerEvent(h).note },
];

/**
 * Карточка покупателя (макет CustomerView, ADR-0066): показатели, «Регистрация и согласие», «Покупки», «История».
 * «Удалить по просьбе покупателя» стирает личные данные, чеки остаются в учёте.
 */
export function CustomerScreen({ session, storeName, id, permissions, onLock }: { session: string; storeName: string; id: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const [d, setD] = useState<CustomerView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [panel, setPanel] = useState(false);
  const [erase, setErase] = useState(false);
  const [share, setShare] = useState(false);
  const [tick, setTick] = useState(0);
  const lock = useRef(onLock);
  lock.current = onLock;
  const checks = permissions.includes("sales.receipts.view");
  const purchases: TextColumn<CustomerPurchase>[] = [
    { key: "at", title: tr("common.date"), sortValue: (p) => p.at, text: (p) => formatDateTime(p.at) },
    {
      key: "check",
      title: tr("kit.check"),
      sortValue: (p) => p.number ?? 0,
      text: (p) => receiptNo(p.kind, p.number),
    },
    { key: "goods", title: tr("common.goods"), wrap: true, text: (p) => [p.name, p.size, p.qty > 1 ? `× ${p.qty}` : ""].filter(Boolean).join(" · ") },
    { key: "discount", title: tr("kit.discount"), align: "right", hideBelow: 760, sortValue: (p) => p.discount, text: (p) => (p.discount ? formatMoney(p.discount) : "—") },
    { key: "sum", title: tr("kit.sum"), align: "right", sortValue: (p) => (back(p) ? -p.amount : p.amount), text: (p) => money(p, p.amount) },
  ];
  const buyCols = onScreen(purchases);
  const historyCols = onScreen(HISTORY);
  const [buyView, setBuyView] = useStoredView("customers.purchases", buyCols);
  const [historyView, setHistoryView] = useStoredView("customers.history", historyCols);
  useEffect(() => {
    let live = true;
    api
      .customer(session, id)
      .then((v) => live && setD(v))
      .catch((e: unknown) => {
        if (!live) return;
        if (e instanceof RequestError && e.status === 401) return lock.current(null);
        setError(e instanceof RequestError && e.status === 404 ? tr("customers.not_found") : e instanceof Error ? e.message : tr("customers.card_failed"));
      });
    return () => {
      live = false;
    };
  }, [session, id, tick]);
  const c = d?.customer;
  const name = c ? customerName(c) : tr("sales.customer");
  useCrumbs([{ label: tr("common.partners"), href: PARTNERS_HASH }, { label: tr("common.customers"), href: partnersHref("customers") }, { label: name }]);
  if (error) return <Banner kind="error">{error}</Banner>;
  if (!d || !c) return <Skeleton />;

  const birthday = c.birth_date ? tr("customers.birthday_on", { date: birthdayText(c.birth_date) }) : "";
  const since = tr("customers.since", { date: dmy(localDay(c.registered_at)) });
  const main: [string, string][] = [
    [tr("suppliers.phone"), formatPhone(c.phone)],
    [tr("staff.birth_date"), c.birth_date ? dmy(c.birth_date) : "—"],
    [tr("customers.sizes"), sizesText(c.sizes, d.scales) || "—"],
    [tr("customers.mailing"), c.marketing ? tr("customers.agreed") : tr("customers.not_agreed")],
    [tr("customers.last_purchase"), c.last_purchase_at ? dmy(localDay(c.last_purchase_at)) : "—"],
    [tr("customers.city"), d.city ?? "—"],
    [tr("customers.email"), d.email ?? "—"],
    [tr("customers.note"), d.preferences ?? "—"],
  ];
  const kpis = [
    { label: tr("customers.purchases"), value: String(c.purchases), sub: c.returns ? tr("customers.returns_count", { count: c.returns }) : undefined },
    { label: tr("customers.total"), value: formatMoney(c.total) },
    { label: tr("customers.avg_check"), value: c.avg_check === null ? "—" : formatMoney(c.avg_check) },
    { label: tr("customers.birthday_discount"), value: d.last_birthday_discount_at ? tr("customers.received") : tr("customers.not_received"), sub: d.last_birthday_discount_at ? dmy(d.last_birthday_discount_at) : undefined },
  ];
  const consent = tr(d.source === "link" ? "customers.consent_link" : "customers.consent_qr", { at: formatDateTime(c.registered_at), version: rulesVersion(d.rules_version) });
  const menu = <T,>(cols: Column<T>[], view: ListView, save: (v: ListView | null) => void) => (
    <ColumnsMenu
      columns={cols.map((x, i) => ({ key: x.key, title: x.title, locked: i === 0 }))}
      order={view.order}
      hidden={view.hidden}
      onChange={(n) => save({ ...view, order: n.order, hidden: n.hidden })}
      onReset={() => save(null)}
    />
  );
  const table = <T,>(cols: TextColumn<T>[], rows: T[], view: ListView) => {
    const shown = view.order.flatMap((k) => cols.filter((x) => x.key === k && !view.hidden.includes(k)));
    return { head: shown.map((x) => x.title), rows: rows.map((r) => shown.map((x) => x.text(r))) };
  };
  const none = <div className="uk-ds__empty">{tr("common.no_records")}</div>;

  return (
    <CardScreen
      header={
        <DocHeader
          title={name}
          status={undefined}
          meta={[formatPhone(c.phone), birthday, since].filter(Boolean).join(" · ")}
          actions={
            <DocActions
              items={[
                ...(permissions.includes("sales.customers.edit") ? [{ icon: "pencil" as const, label: tr("common.edit"), text: tr("common.edit"), popup: "dialog" as const, onClick: () => setPanel(true) }] : []),
                { icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setShare(true) },
                ...(permissions.includes("sales.customers.delete") ? [{ icon: "trash" as const, label: tr("customers.erase"), danger: true, popup: "dialog" as const, onClick: () => setErase(true) }] : []),
              ]}
            />
          }
        />
      }
      fields={main}
      banners={
        message && <Banner kind="error">{message}</Banner>
      }
      after={
        <>
          {panel && (
            <CustomerPanel
              session={session}
              view={d}
              canPrivate={permissions.includes("sales.customers.edit_birthdate")}
              onSaved={() => {
                setPanel(false);
                setToast(tr("customers.saved"));
                setTick((t) => t + 1);
              }}
              onClose={() => setPanel(false)}
            />
          )}
          {erase && (
            <ActionConfirm group="customer_delete"
              title={tr("customers.erase_question")}
              text={tr("customers.erase_text")}
              okLabel={tr("customers.erase_ok")}
              onConfirm={async (by) => {
                await api.eraseCustomer(session, id, by);
                window.location.hash = partnersHref("customers");
              }}
              onClose={() => setErase(false)}
            />
          )}
          {toast && <Toast message={toast} onDone={() => setToast(null)} />}
          {share && (
            <PrintExport
              session={session}
              storeName={storeName}
              title={name}
              subtitle={since}
              card
              forms={[
                {
                  key: "card",
                  title: tr("print.card"),
                  desc: tr("print.card_desc"),
                  name: tr("staff.main"),
                  heading: name,
                  subtitle: since,
                  table: { head: [tr("products.indicator"), tr("common.value")], rows: [...main, ...kpis.map((k): [string, string] => [k.label, [k.value, k.sub].filter(Boolean).join(" · ")])] },
                  fileName: `${name} ${dmy(todayIso())}`,
                },
              ]}
              parts={[
                { key: "main", label: tr("staff.main"), title: tr("staff.main"), on: true, locked: true },
                { key: "purchases", label: tr("customers.purchases_list"), title: tr("customers.purchases_list"), on: true, table: table(purchases, d.purchases, buyView) },
                { key: "history", label: tr("common.history"), title: tr("common.history"), table: table(HISTORY, d.history, historyView) },
              ]}
              onError={setMessage}
              onClose={() => setShare(false)}
            />
          )}
        </>
      }
    >
      <KpiCards label={tr("customers.totals")} items={kpis} />
      <DocSection title={tr("customers.consent")} label={tr("customers.consent")}>
        <div className="uk-ds__text">
          <SettingsNote>
            {consent} {c.marketing ? tr("customers.marketing_yes") : tr("customers.marketing_no")}
          </SettingsNote>
        </div>
      </DocSection>
      <DocSection title={tr("customers.purchases_list")} label={tr("customers.purchases_list")} tools={d.purchases.length > 0 && menu(buyCols, buyView, setBuyView)}>
        {d.purchases.length ? <DataTable caption={tr("customers.purchases_list")} columns={buyCols} rows={d.purchases} rowKey={(p) => p.line_id} rowHref={checks ? (p) => `#/sales/checks/${p.check_id}` : undefined} rowLabel={(p) => `${p.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(p.kind, p.number)}`} order={buyView.order} hidden={buyView.hidden} /> : none}
      </DocSection>
      <DocSection title={tr("common.history")} label={tr("common.history")} tools={d.history.length > 0 && menu(historyCols, historyView, setHistoryView)}>
        {d.history.length ? <DataTable caption={tr("common.history")} columns={historyCols} rows={d.history} rowKey={(h) => `${h.at}${h.event}`} order={historyView.order} hidden={historyView.hidden} /> : none}
      </DocSection>
    </CardScreen>
  );
}
