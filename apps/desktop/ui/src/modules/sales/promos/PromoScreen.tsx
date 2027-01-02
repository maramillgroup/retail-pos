import { useCallback, useEffect, useRef, useState } from "react";
import {
  Banner,
  CardScreen,
  DataTable,
  DocActions,
  DocHeader,
  DocSection,
  ErrorBanner,
  ScreenLoading,
  SizePills,
  StatTiles,
  StatusPill,
  ToolButton,
  dmy,
  formatMoney,
  plural,
  todayIso,
  type Column,
  usePhone,
} from "@retail/ui-kit";
import { RequestError, api, type PromoEvent, type PromoGoods, type PromoSalesView, type PromoView } from "../../../api/client";
import { ActionConfirm } from "../../../app/security";
import { useCrumbs } from "../../../app/crumbs";
import { setHashQuietly } from "../../../app/nav";
import { PrintExport } from "../../print/PrintExport";
import { labelsOfSkus } from "../../print/model";
import { can, errorText, type StockEnv } from "../../stock/env";
import { confirmation } from "../../stock/inventory/text";
import { hashParam, stockHref } from "../../stock/kinds";
import { CONFIRM_TEXT, shortDateTime } from "../../stock/receipt/ReceiptDoc";
import { PromoPanel } from "./PromoPanel";
import { appliesText, discountText, hasUnitPrice, kindText, percentText, periodText, statusText, statusTone, wholeCheck } from "./model";
import { tr, trForms } from "../../../i18n";

const PAIRS: [string, string, string] = trForms("common.pair_forms");
const GOODS: [string, string, string] = trForms("promos.goods_forms");
const DAYS: [string, string, string] = trForms("common.day_forms");
const EVENTS: Record<string, string> = { create: tr("promos.event_create"), update: tr("promos.event_update"), finish: tr("promos.event_finish") };
const FIELDS: Record<string, string> = {
  name: tr("promos.field_name"),
  discount: tr("promos.field_discount"),
  period: tr("promos.field_period"),
  goods: tr("promos.field_goods"),
  birthday: tr("promos.field_birthday"),
};

/** Правила вида словами — «Условия» (макет PromoView). */
function rules(p: PromoView["promo"], goods: string): string {
  const disc = discountText(p).replace(/^−/, "");
  if (p.kind === "birthday") return tr("promos.rule_birthday", { disc, days: p.window_days ?? 0, signup: p.signup_days ?? 0 });
  if (p.kind === "check_sum") return tr("promos.rule_check_sum", { disc, sum: formatMoney(p.check_from ?? 0) });
  const text = { percent: "promos.rule_percent", amount: "promos.rule_amount", fixed_price: "promos.rule_fixed_price", second_item: "promos.rule_second_item" } as const;
  return tr(text[p.kind], { disc, goods });
}

/**
 * Карточка акции (макет PromoView; ADR-0065): плитки продаж, условия, товары с ценой по акции, история; «Изменить»,
 * «Поделиться», «Завершить досрочно» с бейджем или PIN-кодом.
 */
export function PromoScreen({ env, id }: { env: StockEnv; id: string }) {
  const session = env.session;
  const envRef = useRef(env);
  envRef.current = env;
  const [d, setD] = useState<PromoView | null>(null);
  const [sales, setSales] = useState<PromoSalesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const phone = usePhone();
  const [open, setOpen] = useState<"edit" | "finish" | null>(null);
  // Сразу после «Запустить акцию» с галочкой — окно печати на этикетках.
  const [share, setShare] = useState<"form" | "labels" | null>(() => (hashParam(window.location.hash, "labels") ? "labels" : null));
  const p = d?.promo;
  useCrumbs([{ label: tr("common.sales"), href: "#/sales" }, { label: tr("sales.promos"), href: "#/sales/promos" }, { label: p?.name ?? tr("promos.promo") }]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [v, s] = await Promise.all([api.promo(session, id), api.promoSalesOf(session, id)]);
      setD(v);
      setSales(s);
    } catch (e) {
      const t = e instanceof RequestError && e.status === 404 ? tr("promos.not_found") : errorText(envRef.current, e, tr("promos.load_one_failed"));
      if (t) setError(t);
    }
  }, [session, id]);
  useEffect(() => {
    if (hashParam(window.location.hash, "labels")) setHashQuietly(`#/sales/promos/${id}`);
    void load();
  }, [load, id]);

  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;
  if (!d || !p || !sales) return <ScreenLoading label={tr("promos.loading_one")} />;

  const goodsText = (n: number) => `${n} ${plural(n, GOODS)}`;
  const pairs = (n: number) => `${n} ${plural(n, PAIRS)}`;
  const t = sales.total;
  const sold = new Map(sales.products.map((x) => [x.product_id, x.qty]));
  const inStock = d.goods.reduce((n, g) => n + Math.max(g.qty, 0), 0);
  const live = p.status !== "finished";
  const unit = hasUnitPrice(p.kind);
  const meta = [kindText(p.kind), discountText(p), appliesText(p, goodsText), periodText(p), d.days_left !== null ? tr("promos.days_left", { days: d.days_left, forms: plural(d.days_left, DAYS) }) : ""].filter(Boolean).join(" · ");
  const goodsCols: Column<PromoGoods>[] = [
    {
      key: "name",
      title: tr("kit.product"),
      wrap: true,
      render: (g) => (
        <span className="uk-nt-cell">
          <span>{g.name}</span>
          <small>{tr("common.article_short", { article: g.article })}</small>
        </span>
      ),
    },
    { key: "sizes", hideBelow: 760, title: tr("common.sizes_in_stock"), render: (g) => <SizePills sizes={g.sizes.filter((s) => s.qty > 0).map((s) => ({ label: s.label ?? "—" }))} /> },
    { key: "qty", title: tr("kit.quantity"), align: "right", render: (g) => String(g.qty) },
    { key: "price", title: tr("kit.price"), align: "right", render: (g) => formatMoney(g.price) },
    ...(unit ? [{ key: "promo", title: tr("promos.by_promo"), align: "right" as const, render: (g: PromoGoods) => <b>{formatMoney(g.promo_price ?? g.price)}</b> }] : []),
    { key: "sold", title: tr("promos.sold"), align: "right", render: (g) => String(sold.get(g.product_id) ?? 0) },
  ];
  const comment = (e: PromoEvent) => e.fields.map((f) => FIELDS[f] ?? f).join(", ") || "—";
  const eventCols: Column<PromoEvent>[] = [
    { key: "at", title: tr("common.date_time"), width: 160, render: (e) => shortDateTime(e.at) },
    { key: "what", title: tr("common.action"), render: (e) => <b>{EVENTS[e.action] ?? e.action}</b> },
    { key: "who", title: tr("common.employee"), render: (e) => e.employee || "—" },
    { key: "conf", hideBelow: 760, title: tr("common.confirmation"), render: (e) => CONFIRM_TEXT[e.confirmed_by] ?? e.confirmed_by },
    { key: "note", hideBelow: 600, title: tr("common.comment"), wrap: true, render: comment },
  ];
  const goodsHead = [tr("kit.product"), tr("common.article"), tr("common.sizes_in_stock"), tr("kit.qty"), tr("kit.price"), ...(unit ? [tr("promos.by_promo")] : []), tr("promos.sold")];
  const goodsRows = d.goods.map((g) => [
    g.name,
    g.article,
    g.sizes.filter((s) => s.qty > 0).map((s) => s.label ?? "—").join(", ") || "—",
    String(g.qty),
    formatMoney(g.price),
    ...(unit ? [formatMoney(g.promo_price ?? g.price)] : []),
    String(sold.get(g.product_id) ?? 0),
  ]);
  const labelSkus = d.goods.flatMap((g) => g.sizes.filter((s) => s.qty > 0).map((s) => s.sku_id));
  const running = p.status === "active" || p.status === "permanent";

  return (
    <CardScreen
      header={
        <DocHeader
          title={p.name}
          status={<StatusPill kind={statusTone(p.status)}>{statusText(p.status)}</StatusPill>}
          meta={meta}
          actions={
            <DocActions
              doc
              primary={live && <ToolButton icon="pencil" label={tr("common.edit")} text={tr("common.edit")} popup="dialog" onClick={() => setOpen("edit")} />}
              items={[
                { icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setShare("form") },
                ...(live ? [{ icon: "undo" as const, label: tr("promos.finish"), text: tr("promos.finish"), short: tr("promos.finish_short"), danger: phone !== null, popup: "dialog" as const, onClick: () => setOpen("finish") }] : []),
              ]}
            />
          }
        />
      }
      banners={
        <>
          {notice && <Banner kind="error">{notice}</Banner>}
          <StatTiles
            label={tr("promos.results")}
            items={[
              { label: tr("promos.sold_by_promo"), value: pairs(t?.qty ?? 0), note: formatMoney(t?.amount ?? 0) },
              { label: tr("promos.given"), value: formatMoney(t?.discount ?? 0) },
              ...(can(env, "money.profit.view")
                ? [{ label: tr("promos.margin"), value: t?.margin_bp != null ? percentText(Math.round(t.margin_bp / 100) * 100) : "—", note: t?.margin_full_bp != null ? tr("promos.margin_without", { margin: percentText(Math.round(t.margin_full_bp / 100) * 100) }) : undefined }]
                : []),
              { label: tr("promos.goods_in_promo"), value: p.all_products ? tr("promos.all") : goodsText(p.products), note: tr("promos.in_stock", { qty: pairs(inStock) }) },
            ]}
          />
        </>
      }
      fields={[
        [tr("promos.conditions"), rules(p, p.all_products ? tr("promos.all_goods").toLowerCase() : goodsText(p.products))],
        [tr("common.period"), periodText(p)],
        [tr("promos.author"), p.author],
      ]}
    >
      {!wholeCheck(p.kind) && (
        <DocSection title={tr("promos.promo_goods", { count: d.goods.length })} label={tr("promos.promo_goods_label")}>
          <DataTable caption={tr("promos.promo_goods_label")} columns={goodsCols} rows={d.goods} rowKey={(g) => g.product_id} rowLabel={(g) => g.name} rowHref={(g) => stockHref("products", g.product_id)} />
        </DocSection>
      )}
      <DocSection title={tr("common.history")} label={tr("common.history")}>
        <DataTable caption={tr("promos.history")} columns={eventCols} rows={d.history} rowKey={(e) => `${e.at}-${e.action}`} />
      </DocSection>
      {open === "edit" && (
        <PromoPanel
          env={env}
          promo={d}
          onClose={() => setOpen(null)}
          onSaved={(v) => {
            setD(v);
            setOpen(null);
          }}
        />
      )}
      {open === "finish" && (
        <ActionConfirm group="promo"
          variant="pin"
          title={tr("promos.finish_question")}
          text={tr("promos.finish_text")}
          okLabel={tr("promos.finish_ok")}
          onConfirm={async (by) => {
            setD(await api.finishPromo(session, id, confirmation(by)));
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      )}
      {share && (
        <PrintExport
          session={session}
          storeName={env.me.store_name}
          title={p.name}
          subtitle={meta}
          card
          forms={[
            {
              key: "goods",
              title: tr("promos.promo_goods_label"),
              desc: tr("print.table_hint", { rows: goodsRows.length, columns: goodsHead.length }),
              name: tr("promos.promo"),
              heading: p.name,
              subtitle: meta,
              table: { head: goodsHead, rows: goodsRows },
              fileName: `${p.name} ${dmy(todayIso())}`,
              stamp: true,
            },
          ]}
          parts={[
            {
              key: "hist",
              label: tr("common.history"),
              title: tr("common.history"),
              table: { head: eventCols.map((c) => c.title), rows: d.history.map((e) => [shortDateTime(e.at), EVENTS[e.action] ?? e.action, e.employee || "—", CONFIRM_TEXT[e.confirmed_by] ?? e.confirmed_by, comment(e)]) },
            },
          ]}
          labels={
            unit && can(env, "stock.labels.print")
              ? { kind: "goods", load: () => labelsOfSkus(session, labelSkus), byDoc: false, disabled: !running ? tr("promos.labels_not_running") : labelSkus.length === 0 ? tr("promos.labels_no_stock") : undefined }
              : undefined
          }
          initial={share === "labels" ? "labels" : undefined}
          onError={setNotice}
          onClose={() => setShare(null)}
        />
      )}
    </CardScreen>
  );
}
