import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DocActions,
  SizePills,
  ColumnsMenu,
  DataTable,
  DocHeader,
  DocSection,
  ErrorBanner,
  ShareDialog,
  ShareSheet,
  FormPanel,
  Skeleton,
  StatusPill,
  ToolButton,
  XLSX_MIME,
  buildXlsx,
  outputFile,
  formatMoney,
  plural,
  todayIso,
  type Column,
  type ShareSettings,
  CardScreen,
  MoreButton,
  ScreenLoading,
  PickList,
} from "@retail/ui-kit";
import { RequestError, api, type ProductEvent, type ProductScreen, type ProductSizeView, type References, type ZoneView } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { can, errorText, type StockEnv } from "../env";
import { openDraftOf } from "../drafts";
import { GENDERS, KIND_BY_TYPE, SEASONS, hashParam, stockHref } from "../kinds";
import { PrintSheet, useStoredView } from "../receipt/ReceiptDoc";
import { usePhotos } from "../receipt/photos";
import { dmy } from "../pages/ReceiptList";
import { ProductEdit } from "./ProductEdit";

/**
 * Карточка товара (макет Product, ТЗ 9.4, ADR-0027): шапка с плашкой «В продаже» / «Нет в наличии» и значками
 * «Изменить», «Переоценить», «Печать этикеток», «Поделиться» (по правам); фото, данные, закупочная и наценка (по праву),
 * «Размеры» и «История» с ⚙, панели «Изменить товар» и «История товара».
 */

/** «24.11.2026, 15:40». */
function dateTime(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Один формат даты и времени во всей программе (замечание 2 к b1.4), и в панели «История товара». */
function shortDate(iso: string): string {
  return dateTime(iso);
}

/** «+8», «−1». */
export function qtySigned(q: number | null): string {
  if (q === null) return "—";
  return q > 0 ? `+${q}` : q < 0 ? `−${Math.abs(q)}` : "0";
}

/** Комментарий события: причина или «24 000 → 22 000 ₸». */
export function eventComment(e: ProductEvent): string {
  if (e.old_price !== null && e.new_price !== null) return `${formatMoney(e.old_price).replace(/\s₸$/, "")} → ${formatMoney(e.new_price)}`;
  return e.comment ?? "—";
}

const docHref = (e: ProductEvent) => (e.doc_id && e.doc_type && KIND_BY_TYPE[e.doc_type] ? stockHref(KIND_BY_TYPE[e.doc_type], e.doc_id) : null);

/**
 * Событие во «Всей истории»: документ с причиной — «Списание № 1 · Брак» (замечание 22), смена цены — «было → стало».
 */
export function allEventText(e: Pick<ProductEvent, "document" | "kind" | "title" | "old_price" | "new_price" | "comment">): string {
  if (e.document && e.kind !== "price") {
    const reason = e.title.split(" · ").slice(1).join(" · ");
    return reason ? `${e.document} · ${reason}` : e.document;
  }
  return e.old_price !== null && e.new_price !== null ? `${e.title} ${eventComment(e as ProductEvent).replace(/\s₸$/, "")}` : e.title;
}

export function ProductCard({ env, id }: { env: StockEnv; id: string }) {
  const [data, setData] = useState<ProductScreen | null>(null);
  const [refs, setRefs] = useState<References | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"edit" | "history" | null>(null);
  const [history, setHistory] = useState<ProductEvent[] | null>(null);
  const [toast, setToast] = useState<{ text: string; labels: boolean } | null>(null);
  const [share, setShare] = useState(false);
  const [printing, setPrinting] = useState<ShareSettings | null>(null);
  const [photo, setPhoto] = useState(0);
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;
  const seeCost = can(env, "stock.products.view_cost");
  const canEdit = can(env, "stock.products.edit");

  const card = data?.card;
  useCrumbs([{ label: "Склад", href: "#/stock" }, { label: "Товары", href: stockHref("products") }, { label: card?.name ?? "Товар" }]);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [d, r] = await Promise.all([api.productScreen(session, id), api.references(session)]);
      setData(d);
      setRefs(r);
    } catch (e) {
      const t = e instanceof RequestError && e.status === 404 ? "Товар не найден — возможно, его удалили вместе с черновиком прихода" : errorText(envRef.current, e, "Не удалось загрузить товар");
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
      setToast({ text: errorText(env, e, "Не удалось сохранить место") ?? "Не удалось сохранить место", labels: false });
    }
  };
  const sizeColumns: Column<ProductSizeView>[] = useMemo(
    () => [
      { key: "size", title: "Размер", render: (z) => <SizePills sizes={[{ label: z.label ?? "—" }]} /> },
      { key: "barcode", title: "Штрихкод", render: (z) => <span className="uk-prod-code">{z.barcode ?? "—"}</span> },
      // Ноль везде — «0», не «нет» (замечание 257); нулевой остаток выделен цветом.
      { key: "qty", title: "Остаток", render: (z) => (z.qty > 0 ? z.qty : <span className="uk-prod-none">0</span>) },
      { key: "sold", title: "Продано за 30 дней", render: (z) => z.sold_30 },
      // Место — у каждого размера, правится здесь же (ADR-0036 п. 7).
      {
        key: "place",
        title: "Место",
        render: (z) =>
          canEdit ? (
            <PickList
              label={`Место, размер ${z.label ?? "—"}`}
              value={z.location_id ?? ""}
              placeholder="нет"
              options={[["", "нет"] as [string, string], ...placeOptions]}
              onChange={(v) => void setSizePlace(z.sku_id, v || null)}
            />
          ) : (
            (placeOptions.find(([id]) => id === z.location_id)?.[1] ?? "—")
          ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, placeOptions],
  );
  const [sizeView, saveSizeView] = useStoredView("product.sizes", sizeColumns);
  const eventColumns: Column<ProductEvent>[] = useMemo(
    () => [
      // Дата — одним начертанием у строк с документом и без (замечание 263).
      { key: "at", title: "Дата и время", width: 160, plain: true, render: (e) => dateTime(e.at) },
      // Все строки истории — одинаковым начертанием (замечание 49 к b1.6).
      { key: "event", title: "Событие", render: (e) => e.title },
      { key: "doc", title: "Документ", render: (e) => e.document ?? "—" },
      { key: "size", title: "Размер", render: (e) => <SizePills sizes={e.sizes ? e.sizes.split(", ").map((label) => ({ label })) : []} /> },
      { key: "qty", title: "Количество", render: (e) => <span className={e.qty !== null && e.qty > 0 ? "uk-prod-plus" : e.qty !== null && e.qty < 0 ? "uk-prod-minus" : undefined}>{qtySigned(e.qty)}</span> },
      { key: "author", title: "Сотрудник", render: (e) => e.author || "—" },
      { key: "comment", title: "Комментарий", wrap: true, render: (e) => eventComment(e) },
    ],
    [],
  );
  const [eventView, saveEventView] = useStoredView("product.history", eventColumns);
  const allColumns: Column<ProductEvent>[] = useMemo(
    () => [
      { key: "at", title: "Дата", plain: true, render: (e) => shortDate(e.at) },
      { key: "event", title: "Событие", wrap: true, render: (e) => allEventText(e) },
      { key: "size", title: "Размер", render: (e) => <SizePills sizes={e.sizes ? e.sizes.split(", ").map((label) => ({ label })) : []} /> },
      { key: "qty", title: "Количество", render: (e) => qtySigned(e.qty) },
      { key: "author", title: "Сотрудник", render: (e) => e.author || "—" },
    ],
    [],
  );
  const [allView, saveAllView] = useStoredView("product.history.all", allColumns);

  const openHistory = async () => {
    setToast(null);
    setPanel("history");
    try {
      setHistory(await api.productHistory(session, id));
    } catch (e) {
      const t = errorText(env, e, "Не удалось загрузить историю");
      if (t) setToast({ text: t, labels: false });
    }
  };

  const labelsHref = (d: ProductScreen) => {
    const skus = d.sizes.filter((z) => z.qty > 0).map((z) => z.sku_id);
    return `${stockHref("labels")}?from=product&product=${d.card.id}${skus.length ? `&skus=${skus.join(",")}` : ""}`;
  };

  // «Переоценить» — черновик переоценки сразу с панелью этого товара (товар целиком, ADR-0022, ADR-0027).
  // Открытый черновик переоценки этого сотрудника есть — товар добавляется в него (ADR-0031 п. 6).
  const discount = async (d: ProductScreen) => {
    try {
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
      const t = errorText(env, e, "Не удалось создать переоценку");
      if (t) setToast({ text: t, labels: false });
    }
  };

  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;
  if (!data || !card || !refs) {
    return <ScreenLoading label="Загрузка товара" />;
  }

  const unit = refs.units.find((u) => u.code === card.unit_code);
  const forms = (unit?.plural_forms.length === 3 ? unit.plural_forms : ["шт", "шт", "шт"]) as [string, string, string];
  const gender = GENDERS.find(([k]) => k === card.gender)?.[1] ?? card.gender;
  const season = SEASONS.find(([k]) => k === card.season)?.[1] ?? card.season;
  const meta = [`арт. ${card.article}`, card.product_type ? `${card.category} › ${card.product_type}` : card.category, gender, season].filter(Boolean).join(" · ");
  const fields: [string, string][] = [
    ["Цена продажи", formatMoney(card.sale_price)],
    ...(seeCost
      ? ([
          ["Закупочная цена, последняя", data.cost_unknown ? "не указана" : data.last_cost === null ? "—" : formatMoney(data.last_cost)],
          ["Средняя себестоимость остатка", data.avg_cost === null ? "—" : formatMoney(data.avg_cost)],
          ["Наценка", data.markup === null || data.markup_bp === null ? "—" : `${formatMoney(data.markup)} · ${Math.round(data.markup_bp / 100)} %`],
        ] as [string, string][])
      : []),
    ["Категория", card.category],
    ["Тип", card.product_type || "—"],
    ["Пол", gender || "—"],
    ["Сезон", season || "—"],
    ["Цвет", card.color ?? "—"],
    ["Материал", card.material ?? "—"],
    ["Бренд", card.brand ?? "—"],
    ["Страна", card.country ?? "—"],
    ...card.attributes.map((a): [string, string] => [a.name, a.value]),
    ["Размеры", data.sizes_text || "—"],
    // Нет остатка — «0 пар», как в списке товаров (замечание 211).
    ["Остаток", data.qty > 0 ? `${data.qty} ${plural(data.qty, forms)} на ${formatMoney(data.amount)}` : `0 ${plural(0, forms)}`],
    ["Место", data.places.length ? data.places.join(", ") : "—"],
    ["В базе с", dmy(card.created_at.slice(0, 10))],
  ];

  const shownSizes = sizeView.order.map((k) => sizeColumns.find((c) => c.key === k)).filter((c): c is Column<ProductSizeView> => Boolean(c) && !sizeView.hidden.includes(c?.key ?? ""));
  const shownEvents = eventView.order.map((k) => eventColumns.find((c) => c.key === k)).filter((c): c is Column<ProductEvent> => Boolean(c) && !eventView.hidden.includes(c?.key ?? ""));
  const sizeText = (c: Column<ProductSizeView>, z: ProductSizeView) => (c.key === "size" ? (z.label ?? "—") : c.key === "barcode" ? (z.barcode ?? "—") : c.key === "qty" ? String(z.qty) : String(z.sold_30));
  const eventText = (c: Column<ProductEvent>, e: ProductEvent) =>
    c.key === "at" ? dateTime(e.at) : c.key === "event" ? e.title : c.key === "doc" ? (e.document ?? "—") : c.key === "size" ? e.sizes || "—" : c.key === "qty" ? qtySigned(e.qty) : c.key === "author" ? e.author || "—" : eventComment(e);
  const cardRows = fields.map(([k, v]) => [k, v]);
  const extra = (s: ShareSettings) => [
    ...(s.parts.includes("sizes") ? [{ title: "Размеры и остатки", head: shownSizes.map((c) => c.title), rows: data.sizes.map((z) => shownSizes.map((c) => sizeText(c, z))) }] : []),
    ...(s.parts.includes("hist") ? [{ title: "История товара", head: shownEvents.map((c) => c.title), rows: data.history.map((e) => shownEvents.map((c) => eventText(c, e))) }] : []),
  ];
  const sheet = (s: ShareSettings) => (
    <ShareSheet settings={s} storeName={env.me.store_name} storeLine="" title={card.name} subtitle={meta} head={["Показатель", "Значение"]} rows={cardRows} extra={extra(s)} date={dmy(todayIso())} sheetName="Товар" />
  );
  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      const rows = [...cardRows, ...extra(s).flatMap((x) => [[], [x.title], x.head, ...x.rows])];
      outputFile(s, s.fileName, buildXlsx("Товар", ["", ""], rows, `${card.name} · ${meta}`), XLSX_MIME);
      return;
    }
    setPrinting(s);
  };

  return (
    <>
      <CardScreen
        header={
          <DocHeader
            title={card.name}
            status={data.in_stock ? <StatusPill kind="ok">В продаже</StatusPill> : <StatusPill kind="mute">Нет в наличии</StatusPill>}
            meta={meta}
            actions={
              // Узкое окно: «Изменить» — кнопкой, остальное — в «⋯» (замечание 61 к b1.6).
              <DocActions
                primary={canEdit && <ToolButton icon="pencil" label="Изменить" text="Изменить" popup="dialog" onClick={() => setPanel("edit")} />}
                items={[
                  ...(can(env, "stock.revalue.draft")
                  ? [
                      // Переоценивать нечего — кнопка неактивна с причиной (замечание 211).
                      data.qty > 0
                        ? { icon: "percent" as const, label: "Переоценить", text: "Переоценить", onClick: () => void discount(data) }
                        : { icon: "percent" as const, label: "Переоценить", text: "Переоценить", disabled: true, title: "Нет остатка — переоценивать нечего" },
                    ]
                  : []),
                  ...(can(env, "stock.labels.print") ? [{ icon: "tag" as const, label: "Печать этикеток", text: "Этикетки", onClick: () => void (window.location.hash = labelsHref(data)) }] : []),
                  { icon: "share", label: "Поделиться: печать, PDF, Excel", popup: "dialog", onClick: () => setShare(true) },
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
        fields={fields}
        description={card.description}
      >
        <DocSection
          title="Размеры"
          label="Размеры"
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
            caption="Размеры"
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
          title="История"
          label="История"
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
            caption="История товара"
            columns={eventColumns}
            rows={data.history}
            rowKey={(e) => `${e.at}-${e.kind}-${e.doc_id ?? ""}`}
            rowHref={docHref}
            rowLabel={(e) => e.document ?? e.title}
            order={eventView.order}
            hidden={eventView.hidden}
            minWidth={480}
            footer={
              data.history_count > data.history.length ? (
                <MoreButton onClick={() => void openHistory()}>Показать всю историю · {data.history_count} ›</MoreButton>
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
              <a href={labelsHref(data)}>Печать этикеток ›</a>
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
            setToast({ text: priceChanged ? "Сохранено. Новая цена действует в кассе — напечатайте этикетки:" : "Сохранено. Изменение записано в историю товара.", labels: priceChanged });
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === "history" && (
        <FormPanel
          readOnly
          title="История товара"
          subtitle={`все события · ${data.history_count}`}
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
            <DataTable caption="Все события товара" columns={allColumns} rows={history} rowKey={(e) => `${e.at}-${e.kind}-${e.doc_id ?? ""}`} order={allView.order} hidden={allView.hidden} minWidth={560} />
          )}
        </FormPanel>
      )}
      {share && (
        <ShareDialog
          title={card.name}
          subtitle={meta}
          defaultFileName={`Товар_${card.article}`}
          canExcel
          parts={[
            { key: "card", label: "Основные данные товара", on: true, form: true, locked: true },
            { key: "sizes", label: "Размеры и остатки", on: true },
            { key: "hist", label: "История товара" },
          ]}
          excelHint="Каждая отмеченная часть — ниже, на том же листе."
          preview={sheet}
          onDone={done}
          onClose={() => setShare(false)}
        />
      )}
      {printing && createPortal(<PrintSheet settings={printing} onDone={() => setPrinting(null)} sheet={sheet(printing)} />, document.body)}
    </>
  );
}
