import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DocActions,
  SizePills,
  ColumnsMenu,
  DataTable,
  DocHeader,
  DocSection,
  ErrorBanner,
  FormPanel,
  Skeleton,
  StatusPill,
  ToolButton,
  formatCount,
  formatMoney,
  plural,
  todayIso,
  type Column,
  CardScreen,
  MoreButton,
  ScreenLoading,
  PickList,
  Button,
  Banner,
} from "@retail/ui-kit";
import { RequestError, api, type ProductEvent, type ProductScreen, type ProductSizeView, type PromoPrice, type References, type ZoneView } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { noText } from "../../../app/docNumber";
import { can, errorText, type StockEnv } from "../env";
import { openDraftOf, whenDraftsDropped } from "../drafts";
import { GENDERS, KIND_BY_TYPE, SEASONS, hashParam, stockHref } from "../kinds";
import { useStoredView } from "../receipt/ReceiptDoc";
import { DIFF_TEXT, sizePair } from "../inventory/text";
import { usePhotos } from "../receipt/photos";
import { dmy } from "../pages/ReceiptList";
import { ProductEdit } from "./ProductEdit";
import { PrintExport } from "../../print/PrintExport";
import { labelsOfSkus } from "../../print/model";
import { goodsArticles } from "../goods";
import { tr, trForms } from "../../../i18n";

/**
 * Карточка товара (макет Product, ТЗ 9.4, ADR-0027): шапка с плашкой «В продаже» / «Нет в наличии» и значками
 * «Изменить», «Переоценить», «Поделиться» (по правам); фото, данные, закупочная и наценка (по праву),
 * «Размеры» и «История» с ⚙, панели «Изменить товар» и «История товара».
 */

/** «24.11.2026, 15:40». */
function dateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const rowKeyOf = (e: ProductEvent) => `${e.at}-${e.kind}-${e.doc_id ?? ""}`;

/** «+8», «−1». */
export function qtySigned(q: number | null): string {
  if (q === null) return "—";
  return q > 0 ? `+${q}` : q < 0 ? `−${Math.abs(q)}` : "0";
}

/** Комментарий события: причина, «24 000 → 22 000 ₸» или то и другое — цена вернулась отменой документа. */
export function eventComment(e: Pick<ProductEvent, "old_price" | "new_price" | "comment">): string {
  const price = e.old_price !== null && e.new_price !== null ? `${formatMoney(e.old_price).replace(/\s₸$/, "")} → ${formatMoney(e.new_price)}` : null;
  return [price, e.comment].filter(Boolean).join(" · ") || "—";
}

/** Куда ведёт событие: документ склада, инвентаризация или чек кассы (замечание 404); чеки — с правом их видеть. */
export function eventHref(e: Pick<ProductEvent, "doc_id" | "doc_type">, seeChecks: boolean): string | null {
  if (!e.doc_id || !e.doc_type) return null;
  if (e.doc_type === "pos_sale" || e.doc_type === "pos_return") return seeChecks ? `#/sales/checks/${e.doc_id}` : null;
  if (e.doc_type === "inventory") return stockHref("inventory", e.doc_id);
  return KIND_BY_TYPE[e.doc_type] ? stockHref(KIND_BY_TYPE[e.doc_type], e.doc_id) : null;
}

export function ProductCard({ env, id }: { env: StockEnv; id: string }) {
  const [data, setData] = useState<ProductScreen | null>(null);
  const [refs, setRefs] = useState<References | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"edit" | "history" | null>(null);
  const [history, setHistory] = useState<ProductEvent[] | null>(null);
  const [toast, setToast] = useState<{ text: string; labels: boolean } | null>(null);
  // Окно «Печать и экспорт»: обычное или сразу на этикетках.
  const [share, setShare] = useState<"form" | "labels" | null>(null);
  const [photo, setPhoto] = useState(0);
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;
  const seeCost = can(env, "stock.products.view_cost");
  const canEdit = can(env, "stock.products.edit");

  const card = data?.card;
  useCrumbs([{ label: tr("kit.stock"), href: "#/stock" }, { label: tr("common.goods"), href: stockHref("products") }, { label: card?.name ?? tr("kit.product") }]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [d, r] = await Promise.all([api.productScreen(session, id), api.references(session)]);
      setData(d);
      setRefs(r);
    } catch (e) {
      const t = e instanceof RequestError && e.status === 404 ? tr("products.not_found") : errorText(envRef.current, e, tr("common.load_one_failed"));
      if (t) setError(t);
    }
  }, [session, id]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 6000);
    return () => window.clearTimeout(t);
  }, [toast]);

  // Действующая акция — подсказка у цены; без неё карточка остаётся полной.
  const [promo, setPromo] = useState<PromoPrice | null>(null);
  useEffect(() => {
    void api
      .promoPrices(session, [id])
      .then((p) => setPromo(p[0] ?? null))
      .catch(() => undefined);
  }, [session, id]);

  const photos = usePhotos(session, card?.photo_ids ?? []);
  const [zones, setZones] = useState<ZoneView[]>([]);
  useEffect(() => {
    void api
      .locations(session)
      .then(setZones)
      .catch(() => undefined);
  }, [session]);
  const placeOptions = useMemo(() => zones.flatMap((z) => z.locations.filter((l) => !l.disabled).map((l): [string, string] => [l.id, l.code])), [zones]);
  // По `id` из адреса, а не из `data`: столбцы запоминаются до загрузки товара, и проверка `data` молча
  // отменяла выбор места (замечание 212).
  const setSizePlace = async (sku: string, loc: string | null) => {
    try {
      setData(await api.setSizeLocation(session, id, sku, loc));
    } catch (e) {
      setToast({ text: errorText(env, e, tr("common.place_save_failed")) ?? tr("common.place_save_failed"), labels: false });
    }
  };
  const hasReserved = data?.sizes.some((z) => z.reserved > 0) ?? false;
  const sizeColumns: Column<ProductSizeView>[] = useMemo(
    () => [
      { key: "size", title: tr("kit.size"), render: (z) => <SizePills sizes={[{ label: z.label ?? "—" }]} /> },
      { key: "barcode", title: tr("kit.barcode"), render: (z) => <span className="uk-prod-code">{z.barcode ?? "—"}</span> },
      // Ноль везде — «0», не «нет» (замечание 257); нулевой остаток выделен цветом.
      { key: "qty", title: tr("products.stock_left"), render: (z) => (z.qty > 0 ? z.qty : <span className={z.qty < 0 ? "uk-prod-minus" : "uk-prod-none"}>{formatCount(z.qty)}</span>) },
      // Столбец — только когда что-то отложено для заказов онлайн (ADR-0072).
      ...(hasReserved ? [{ key: "reserved", title: tr("orders.reserved"), hideBelow: 760, render: (z: ProductSizeView) => z.reserved }] : []),
      { key: "sold", title: tr("products.sold_30"), render: (z) => z.sold_30 },
      // Место — у каждого размера, правится здесь же (ADR-0036 п. 7).
      {
        key: "place",
        title: tr("common.place"),
        render: (z) =>
          canEdit ? (
            <PickList
              label={tr("products.place_for_size", { z: z.label ?? "—" })}
              value={z.location_id ?? ""}
              placeholder={tr("common.no")}
              options={[["", tr("common.no")] as [string, string], ...placeOptions]}
              onChange={(v) => void setSizePlace(z.sku_id, v || null)}
            />
          ) : (
            (placeOptions.find(([id]) => id === z.location_id)?.[1] ?? "—")
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, placeOptions, hasReserved],
  );
  const [sizeView, saveSizeView] = useStoredView("product.sizes", sizeColumns);
  const eventColumns: Column<ProductEvent>[] = useMemo(
    () => [
      // Дата — одним начертанием у строк с документом и без (замечание 263).
      { key: "at", title: tr("common.date_time"), width: 160, plain: true, render: (e) => dateTime(e.at) },
      // Все строки истории — одинаковым начертанием (замечание 49 к b1.6).
      { key: "event", title: tr("kit.event"), wrap: true, render: (e) => e.title },
      { key: "doc", hideBelow: 2, title: tr("products.document"), render: (e) => e.document ?? "—" },
      { key: "size", title: tr("kit.size"), render: (e) => <SizePills sizes={e.sizes ? e.sizes.split(", ").map((label) => ({ label })) : []} /> },
      { key: "qty", title: tr("kit.quantity"), render: (e) => <span className={e.qty !== null && e.qty > 0 ? "uk-prod-plus" : e.qty !== null && e.qty < 0 ? "uk-prod-minus" : undefined}>{qtySigned(e.qty)}</span> },
      { key: "author", hideBelow: 3, title: tr("common.employee"), render: (e) => e.author || "—" },
      { key: "comment", hideBelow: 4, title: tr("common.comment"), wrap: true, render: (e) => eventComment(e) },
    ],
    [],
  );
  const [eventView, saveEventView] = useStoredView("product.history", eventColumns);
  // Вся история — те же столбцы, и ни один не прячется: «Документ» и «Комментарий» видны и в панели (замечание 404).
  // Имя вида новое: в прежнем этих столбцов не было, и у настроивших его они остались бы выключенными.
  const allColumns = useMemo(() => eventColumns.map((c) => ({ ...c, hideBelow: undefined })), [eventColumns]);
  const [allView, saveAllView] = useStoredView("product.history.full", allColumns);
  const seeChecks = can(env, "sales.receipts.view");
  const docHref = (e: ProductEvent) => eventHref(e, seeChecks);

  const openHistory = async () => {
    setToast(null);
    setPanel("history");
    try {
      setHistory(await api.productHistory(session, id));
    } catch (e) {
      const t = errorText(env, e, tr("products.history_load_failed"));
      if (t) setToast({ text: t, labels: false });
    }
  };

  // «Переоценить» — черновик переоценки сразу с панелью этого товара (товар целиком, ADR-0022, ADR-0027).
  // Открытый черновик переоценки этого сотрудника есть — товар добавляется в него (ADR-0031 п. 6).
  const discount = async (d: ProductScreen) => {
    try {
      // Черновик, который сейчас удаляется, — не открытый: товар в него не добавить.
      await whenDraftsDropped();
      const open = await openDraftOf(session, "revaluations", env.me.user_id);
      if (open) {
        window.location.hash = `${stockHref("revaluations", open)}?product=${d.card.id}`;
        return;
      }
      const doc = await api.createDocument(session, "revaluations", {
        version: null,
        doc_date: todayIso(),
        supplier_id: null,
        supplier_doc_no: null,
        supplier_doc_date: null,
        reason_id: null,
        comment: null,
        lines: [],
      });
      window.location.hash = `${stockHref("revaluations", doc.id)}?product=${d.card.id}&fresh=1`;
    } catch (e) {
      const t = errorText(env, e, tr("common.revalue_create_failed"));
      if (t) setToast({ text: t, labels: false });
    }
  };

  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;
  if (!data || !card || !refs) {
    return <ScreenLoading label={tr("common.loading_one")} />;
  }

  const unit = refs.units.find((u) => u.code === card.unit_code);
  const forms = (unit?.plural_forms.length === 3 ? unit.plural_forms : trForms("common.piece_forms")) as [string, string, string];
  const gender = GENDERS.find(([k]) => k === card.gender)?.[1] ?? card.gender;
  const season = SEASONS.find(([k]) => k === card.season)?.[1] ?? card.season;
  const meta = [goodsArticles(card), card.product_type ? `${card.category} › ${card.product_type}` : card.category, gender, season].filter(Boolean).join(" · ");
  const fields: [string, string][] = [
    [tr("common.sale_price"), formatMoney(card.sale_price)],
    ...(promo ? [[tr("promos.promo"), `${promo.promo_name} · ${formatMoney(promo.price)}`] as [string, string]] : []),
    ...(seeCost
      ? ([
          [tr("products.last_cost"), data.cost_unknown ? tr("common.not_specified_f") : data.last_cost === null ? "—" : formatMoney(data.last_cost)],
          [tr("products.average_cost"), data.avg_cost === null ? "—" : formatMoney(data.avg_cost)],
          [tr("common.markup"), data.markup === null || data.markup_bp === null ? "—" : `${formatMoney(data.markup)} · ${Math.round(data.markup_bp / 100)} %`],
        ] as [string, string][])
      : []),
    [tr("common.factory_article"), card.factory_article ?? "—"],
    [tr("common.category"), card.category],
    [tr("common.type"), card.product_type || "—"],
    [tr("common.gender"), gender || "—"],
    [tr("common.season"), season || "—"],
    [tr("common.color"), card.color ?? "—"],
    [tr("common.material"), card.material ?? "—"],
    [tr("common.brand"), card.brand ?? "—"],
    [tr("common.country"), card.country ?? "—"],
    ...card.attributes.map((a): [string, string] => [a.name, a.value]),
    [tr("common.sizes"), data.sizes_text || "—"],
    // Нет остатка — «0 пар», как в списке товаров (замечание 211).
    [tr("products.stock_left"), data.qty !== 0 ? tr("products.qty_for_amount", { qty: formatCount(data.qty), forms: plural(data.qty, forms), amount: formatMoney(data.amount) }) : `0 ${plural(0, forms)}`],
    [tr("common.place"), data.places.length ? data.places.join(", ") : "—"],
    [tr("products.in_base_since"), dmy(card.created_at.slice(0, 10))],
  ];

  const shownSizes = sizeView.order.map((k) => sizeColumns.find((c) => c.key === k)).filter((c): c is Column<ProductSizeView> => Boolean(c) && !sizeView.hidden.includes(c?.key ?? ""));
  const shownEvents = eventView.order.map((k) => eventColumns.find((c) => c.key === k)).filter((c): c is Column<ProductEvent> => Boolean(c) && !eventView.hidden.includes(c?.key ?? ""));
  const sizeText = (c: Column<ProductSizeView>, z: ProductSizeView) => (c.key === "size" ? (z.label ?? "—") : c.key === "barcode" ? (z.barcode ?? "—") : c.key === "qty" ? formatCount(z.qty) : c.key === "reserved" ? formatCount(z.reserved) : c.key === "sold" ? String(z.sold_30) : (placeOptions.find(([id]) => id === z.location_id)?.[1] ?? "—"));
  const eventText = (c: Column<ProductEvent>, e: ProductEvent) =>
    c.key === "at" ? dateTime(e.at) : c.key === "event" ? e.title : c.key === "doc" ? (e.document ?? "—") : c.key === "size" ? e.sizes || "—" : c.key === "qty" ? qtySigned(e.qty) : c.key === "author" ? e.author || "—" : eventComment(e);
  // Этикетки — по остатку, на каждую единицу.
  const labelSkus = data.sizes.filter((z) => z.qty > 0).map((z) => z.sku_id);

  return (
    <>
      <CardScreen
        banners={data.reviews.map((r) => (
          <Banner
            key={r.id}
            kind="warn"
            action={
              <a className="uk-inv-link" href={stockHref("inventory", r.inventory_id)}>
                {tr("inventory.title", { n: noText(r.inventory_number) })} ›
              </a>
            }
          >
            <strong>{tr("inventory.reviews")}.</strong> {[`${DIFF_TEXT[r.kind] ?? r.kind} ${sizePair(r.size_label, r.pair_size)}`, r.place_code ? tr("inventory.place_lower", { place: r.place_code }) : ""].filter(Boolean).join(", ")}
          </Banner>
        ))}
        header={
          <DocHeader
            title={card.name}
            status={data.in_stock ? <StatusPill kind="ok">{tr("products.on_sale")}</StatusPill> : <StatusPill kind="mute">{tr("products.out_of_stock")}</StatusPill>}
            meta={meta}
            actions={
              // Узкое окно: «Изменить» — кнопкой, остальное — в «⋯» (замечание 61 к b1.6).
              <DocActions
                primary={canEdit && <ToolButton icon="pencil" label={tr("common.edit")} text={tr("common.edit")} popup="dialog" onClick={() => setPanel("edit")} />}
                items={[
                  ...(can(env, "stock.revalue.draft")
                  ? [
                      // Переоценивать нечего — кнопка неактивна с причиной (замечание 211).
                      data.in_stock
                        ? { icon: "percent" as const, label: tr("products.revalue"), text: tr("products.revalue"), onClick: () => void discount(data) }
                        : { icon: "percent" as const, label: tr("products.revalue"), text: tr("products.revalue"), disabled: true, title: tr("products.nothing_to_revalue") },
                    ]
                  : []),
                  { icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setShare("form") },
                ]}
              />
            }
          />
        }
        photos={{
          urls: card.photo_ids.map((_, i) => photos[i] ?? null),
          alt: card.name,
          current: photo,
          onPick: setPhoto,
          // «+» — фото добавляются в панели «Изменить товар» (до 4).
          onAdd: canEdit ? () => setPanel("edit") : undefined,
        }}
        // Минусовой остаток — красным (замечание 436).
        fields={fields.map(([k, v]): [string, ReactNode] => [k, data.qty < 0 && k === tr("products.stock_left") ? <span className="uk-prod-minus">{v}</span> : v])}
        description={card.description}
      >
        <DocSection
          title={tr("common.sizes")}
          label={tr("common.sizes")}
          tools={
            <ColumnsMenu
              columns={sizeView.order.map((k) => ({ key: k, title: sizeColumns.find((c) => c.key === k)?.title ?? k, locked: k === "size" }))}
              order={sizeView.order}
              hidden={sizeView.hidden}
              onChange={(n) => saveSizeView({ order: n.order, hidden: n.hidden, perPage: sizeView.perPage })}
              onReset={() => saveSizeView(null)}
            />
          }
        >
          <DataTable
            caption={tr("common.sizes")}
            columns={sizeColumns}
            rows={data.sizes}
            rowKey={(z) => z.sku_id}
            order={sizeView.order}
            hidden={sizeView.hidden}
            minWidth={480}
            // Открыли сканом — отсканированный размер подсвечен (замечание 50 к b1.2).
            rowTone={(z) => (z.sku_id === hashParam(window.location.hash, "sku") ? "active" : undefined)}
          />
        </DocSection>
        <DocSection
          title={tr("common.history")}
          label={tr("common.history")}
          tools={
            <ColumnsMenu
              columns={eventView.order.map((k) => ({ key: k, title: eventColumns.find((c) => c.key === k)?.title ?? k, locked: k === "at" }))}
              order={eventView.order}
              hidden={eventView.hidden}
              onChange={(n) => saveEventView({ order: n.order, hidden: n.hidden, perPage: eventView.perPage })}
              onReset={() => saveEventView(null)}
            />
          }
        >
          <DataTable
            caption={tr("products.history")}
            columns={eventColumns}
            rows={data.history}
            rowKey={rowKeyOf}
            rowHref={docHref}
            rowLabel={(e) => e.document ?? e.title}
            order={eventView.order}
            hidden={eventView.hidden}
            minWidth={480}
            footer={
              data.history_count > data.history.length ? (
                <MoreButton onClick={() => void openHistory()}>{tr("products.show_all_history")} {data.history_count} ›</MoreButton>
              ) : undefined
            }
          />
        </DocSection>
      </CardScreen>
      {toast && (
        <div className="uk-toast uk-prod-toast" role="status">
          {toast.text}
          {toast.labels && can(env, "stock.labels.print") && (
            <>
              {" "}
              <Button variant="text" onClick={() => setShare("labels")}>{tr("common.print_labels")}</Button>
            </>
          )}
        </div>
      )}
      {panel === "edit" && (
        <ProductEdit
          env={env}
          refs={refs}
          data={data}
          onSaved={(d, priceChanged) => {
            setData(d);
            setPanel(null);
            setToast({ text: priceChanged ? tr("products.saved_new_price") : tr("products.saved_history"), labels: priceChanged });
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "history" && (
        <FormPanel
          readOnly
          title={tr("products.history")}
          subtitle={tr("products.all_events_count", { historyCount: data.history_count })}
          onClose={() => setPanel(null)}
          tools={
            <ColumnsMenu
              columns={allView.order.map((k) => ({ key: k, title: allColumns.find((c) => c.key === k)?.title ?? k, locked: k === "at" }))}
              order={allView.order}
              hidden={allView.hidden}
              onChange={(n) => saveAllView({ order: n.order, hidden: n.hidden, perPage: allView.perPage })}
              onReset={() => saveAllView(null)}
            />
          }
        >
          {history === null ? (
            <Skeleton />
          ) : (
            <DataTable caption={tr("products.all_events")} columns={allColumns} rows={history} rowKey={rowKeyOf} rowHref={docHref} rowLabel={(e) => e.document ?? e.title} order={allView.order} hidden={allView.hidden} minWidth={620} />
          )}
        </FormPanel>
      )}
      {share && (
        <PrintExport
          session={session}
          storeName={env.me.store_name}
          title={card.name}
          subtitle={meta}
          card
          forms={[
            { key: "card", title: tr("print.card"), desc: tr("print.card_desc"), name: tr("kit.product"), heading: card.name, subtitle: meta, table: { head: [tr("products.indicator"), tr("common.value")], rows: fields }, fileName: tr("products.file", { article: card.article }) },
          ]}
          parts={[
            { key: "main", label: tr("products.main_data"), title: tr("products.main_data"), on: true, locked: true },
            { key: "sizes", label: tr("products.sizes_and_stock"), title: tr("products.sizes_and_stock"), on: true, table: { head: shownSizes.map((c) => c.title), rows: data.sizes.map((z) => shownSizes.map((c) => sizeText(c, z))) } },
            { key: "hist", label: tr("products.history"), title: tr("products.history"), table: { head: shownEvents.map((c) => c.title), rows: data.history.map((e) => shownEvents.map((c) => eventText(c, e))) } },
            ...(card.photo_ids.length ? [{ key: "photos", label: tr("print.product_photos"), title: tr("print.product_photos"), photos: card.photo_ids.map((x) => ({ id: x, caption: card.name })) }] : []),
          ]}
          labels={can(env, "stock.labels.print") ? { kind: "goods", byDoc: false, load: () => labelsOfSkus(session, labelSkus), disabled: labelSkus.length ? undefined : tr("print.nothing_in_stock") } : undefined}
          initial={share === "labels" && labelSkus.length ? "labels" : undefined}
          onError={(text) => setToast({ text, labels: false })}
          onClose={() => setShare(null)}
        />
      )}
    </>
  );
}
