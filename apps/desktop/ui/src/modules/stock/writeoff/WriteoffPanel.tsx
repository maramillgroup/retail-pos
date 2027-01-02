import { useEffect, useMemo, useRef, useState } from "react";
import {
  ColumnsMenu,
  DisclosureRow,
  PanelRow,
  PanelSection,
  PhotoPicker,
  PhotoViewer,
  ProductSummary,
  FormPanel,
  SizeTable,
  formatCount,
  plural,
  type SizeRow,
  ProductResult,
  ProductSearch,
  Pill,
  scrollToFirstError,
  usePhone,
} from "@retail/ui-kit";
import { api, type ProductCard, type ProductRow, type ReasonView, type StockProduct } from "../../../api/client";
import { noBarcodeText } from "../../../app/scan";
import { prefs } from "../../../app/prefs";
import { GENDERS, SEASONS, reasonTitle } from "../kinds";
import { compress, usePhotos } from "../receipt/photos";
import { GoodsPick, LeavePicked, pickTools, stockOf as stockByRow, useGoods } from "../GoodsPick";
import { sizedOf, type SizedGoods } from "../SizesMany";
import { WriteoffMany } from "./WriteoffMany";
import { exactGoods, goodsArticles } from "../goods";
import { tr, trForms } from "../../../i18n";
import { REASON_INVENTORY, REASON_OTHER, WRITEOFF_ORDER, WRITEOFF_WITH_PHOTO } from "../../../i18n/data";

/**
 * Панели черновика списания (макет WriteoffDoc 02-add, 05-row-panel; ТЗ 9.4; ADR-0019):
 * «Добавить товар» — поиск по складу и размеры кнопками (или скан), «Изменить товар» — группа «товар + причина»:
 * размеры с остатком и «Списать −/+», причина (из справочника и «Другое» своими словами), до 4 фото брака,
 * комментарий.
 */

const FORMS: [string, string, string] = trForms("common.pair_forms");
const SIZE_COLS = ["size", "stock", "barcode", "ntin", "qty"];

/** Порядок ТЗ 7.6; свои причины магазина — после; «Другое» — последней (ADR-0019 п. 2). */
export function writeoffReasons(reasons: ReasonView[]): ReasonView[] {
  const rank = (n: string) => (n === REASON_OTHER ? 99 : WRITEOFF_ORDER.indexOf(n) >= 0 ? WRITEOFF_ORDER.indexOf(n) : 50);
  return reasons.filter((r) => r.operation === "writeoff" && r.name !== REASON_INVENTORY).sort((a, b) => rank(a.name) - rank(b.name));
}

/** Группа строк документа: один товар с одной причиной (ADR-0019 п. 3). */
export interface Group {
  product_id: string;
  name: string;
  article: string;
  reason_id: string;
  reason_text: string | null;
  comment: string | null;
  photo_file_ids: string[];
  /** Количество по размерам. */
  qty: Record<string, number>;
  /** Названия размеров: строка видна целиком, пока сервер сохраняет. */
  sizes?: Record<string, string | null>;
}

export type WriteoffPanelMode =
  | { kind: "add"; scan?: { product: StockProduct; skuId: string }; find?: boolean }
  | { kind: "edit"; group: Group }
  /** Проведённое списание — только просмотр (макет WriteoffDone 04-row-panel). */
  | { kind: "view"; group: Group };

export function groupKey(g: Pick<Group, "product_id" | "reason_id" | "reason_text">): string {
  return `${g.product_id}|${g.reason_id}|${g.reason_text ?? ""}`;
}

export function WriteoffPanel({
  session,
  reasons,
  mode,
  scanned,
  noteOf,
  onSave,
  onSaveMany,
  onRemove,
  onClose,
}: {
  session: string;
  reasons: ReasonView[];
  mode: WriteoffPanelMode;
  /** Скан, пока панель открыта (или код с Enter в поле поиска). */
  scanned?: { code: string; seq: number } | null;
  /** «В документе: 2» у товара в списке выбора. */
  noteOf?: (productId: string) => string | undefined;
  onSave: (old: Group | null, next: Group) => void;
  onSaveMany: (groups: Group[]) => void;
  onRemove: (g: Group) => void;
  onClose: () => void;
}) {
  const edit = mode.kind === "edit" || mode.kind === "view" ? mode.group : null;
  const view = mode.kind === "view";
  const phone = usePhone();
  const [viewer, setViewer] = useState<number | null>(null);
  const [product, setProduct] = useState<StockProduct | null>(mode.kind === "add" ? (mode.scan?.product ?? null) : null);
  const [card, setCard] = useState<ProductCard | null>(null);
  const [qty, setQty] = useState<Record<string, number>>(edit?.qty ?? (mode.kind === "add" && mode.scan ? { [mode.scan.skuId]: 1 } : {}));
  const [reason, setReason] = useState(edit?.reason_id ?? "");
  /** «Укажите количество» — под таблицей размеров, исчезает после ввода (замечание 409). */
  const [qtyErr, setQtyErr] = useState<string | null>(null);
  const [reasonErr, setReasonErr] = useState<string | null>(null);
  const [reasonTextErr, setReasonTextErr] = useState<string | null>(null);
  const [reasonText, setReasonText] = useState(edit?.reason_text ?? "");
  const [comment, setComment] = useState(edit?.comment ?? "");
  const [photoIds, setPhotoIds] = useState<string[]>(edit?.photo_file_ids ?? []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const SIZES = phone ? "writeoff.sizes.phone" : "writeoff.sizes";
  const HIDDEN = phone ? ["barcode", "ntin"] : ["ntin"];
  const [sizeView, setSizeView] = useState(() => prefs.listView(SIZES) ?? { order: SIZE_COLS, hidden: HIDDEN, perPage: 50 });
  const photos = usePhotos(session, photoIds);
  const [cardPhoto] = usePhotos(session, card?.photo_ids.slice(0, 1) ?? []);

  const choices = useMemo(() => writeoffReasons(reasons), [reasons]);
  const isOther = choices.find((r) => r.id === reason)?.name === REASON_OTHER;
  const withPhoto = WRITEOFF_WITH_PHOTO.includes((choices.find((r) => r.id === reason)?.name ?? "").toLowerCase()) || photoIds.length > 0;

  // Товар группы: остатки по размерам — из поиска по складу, карточка — для сводки и характеристик.
  const productId = edit?.product_id ?? product?.product_id ?? null;
  useEffect(() => {
    if (!productId) return;
    let live = true;
    void (async () => {
      try {
        const c = await api.product(session, productId);
        if (!live) return;
        setCard(c);
        if (!product || product.product_id !== productId) {
          const found = (await api.searchProducts(session, c.article)).find((x) => x.product_id === productId);
          // Товара на складе уже нет — размеры из карточки, остаток 0 (видно нехватку, ADR-0019 п. 1).
          const p: StockProduct = found ?? {
            product_id: c.id,
            name: c.name,
            article: c.article,
            factory_article: c.factory_article,
            category: c.category,
            product_type: c.product_type,
            material: c.material,
            brand: c.brand,
            sale_price: c.sale_price,
            unit_code: c.unit_code,
            location_code: c.location_code,
            avg_cost: null,
            last_cost: null,
            skus: c.skus.map((k) => ({
              sku_id: k.id,
              size_value_id: k.size_value_id,
              size_label: k.size_label,
              barcode: k.barcodes.find((b) => b.is_primary)?.code ?? k.barcodes[0]?.code ?? null,
              qty: 0,
              reserved: 0,
            })),
          };
          if (live) setProduct(p);
        }
      } catch {
        if (live) setError(tr("common.product_load_failed_reopen"));
      }
    })();
    return () => {
      live = false;
    };
    // Загрузка — при выборе товара.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, productId]);


  // Скан в открытой панели: тот же товар — +1 к размеру (в пределах остатка); товар ещё не выбран — выбирается;
  // другой товар — подсказка; неизвестный код — сообщение.
  const scan = async (code: string) => {
    setError(null);
    setQtyErr(null);
    let b;
    try {
      b = await api.barcode(session, code);
    } catch {
      return setError(noBarcodeText(code, tr("common.barcode_not_found_search", { q: code })));
    }
    // Отмечают несколько — скан отмечает ещё один; размеры уже задают — встаёт к ним.
    if (picking && !many && picked.size > 0) {
      if (!goods.goods?.some((g) => g.product_id === b.product_id)) return setError(tr("common.nothing_in_stock"));
      return setPicked((ids) => new Set([...ids, b.product_id]));
    }
    if (product && b.product_id !== product.product_id) return setError(tr("common.other_product_scanned"));
    let p = product;
    if (!p) {
      const c = await api.product(session, b.product_id);
      p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id) ?? null;
      if (!p) return setError(tr("writeoff.zero_stock_named", { c: c.name }));
      if (many) {
        if ((p.skus.find((s) => s.sku_id === b.sku_id)?.qty ?? 0) <= 0) return setError(tr("writeoff.zero_stock_named", { c: c.name }));
        return setAdded({ product: p, skuId: b.sku_id });
      }
      setProduct(p);
    }
    const left = p.skus.find((s) => s.sku_id === b.sku_id)?.qty ?? 0;
    const size = p.skus.find((s) => s.sku_id === b.sku_id)?.size_label ?? "—";
    setQty((q) => {
      const n = q[b.sku_id] ?? 0;
      if (n + 1 > left) {
        setError(tr("writeoff.size_limit", { n: size, left: formatCount(left) }));
        return q;
      }
      return { ...q, [b.sku_id]: n + 1 };
    });
  };
  // Скан, пришедший до открытия панели, уже обработан страницей.
  const openedAt = useRef(Date.now());
  useEffect(() => {
    if (scanned && scanned.seq > openedAt.current) void scan(scanned.code);
    // Только на новый скан.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanned?.seq]);

  // Телефон: товар выбирают из списка того, что есть в наличии.
  const [find, setFind] = useState(mode.kind === "add" && mode.find === true);
  const goods = useGoods(session, phone !== null && mode.kind === "add" && !product);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [many, setMany] = useState<SizedGoods[] | null>(null);
  const [added, setAdded] = useState<{ product: StockProduct; skuId: string } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const back = () => {
    setProduct(null);
    setCard(null);
    setQty({});
    setError(null);
    setQtyErr(null);
  };
  const take = async (g: ProductRow) => {
    setError(null);
    try {
      const p = await stockByRow(session, g);
      if (p) setProduct(p);
      else setError(tr("common.nothing_in_stock"));
    } catch {
      setError(tr("common.load_one_failed"));
    }
  };

  const further = async () => {
    setLeaving(false);
    setError(null);
    const rows = (goods.goods ?? []).filter((g) => picked.has(g.product_id));
    if (rows.length === 1) return take(rows[0]);
    try {
      const found = await sizedOf(session, rows);
      if (found.length) setMany(found);
      else setError(tr("common.nothing_in_stock"));
    } catch {
      setError(tr("common.load_one_failed"));
    }
  };

  const total = Object.values(qty).reduce((a, b) => a + b, 0);
  const stockOf = (skuId: string) => product?.skus.find((s) => s.sku_id === skuId)?.qty ?? 0;

  const addPhoto = async (f: File) => {
    setUploading(true);
    setError(null);
    try {
      const ref = await api.uploadFile(session, await compress(f));
      setPhotoIds((p) => [...p, ref.id].slice(0, 4));
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("common.photo_not_loaded"));
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    setError(null);
    if (!product) return setError(tr("writeoff.find_and_choose"));
    if (badQty.size > 0) return scrollToFirstError();
    if (total === 0) {
      setQtyErr(tr("writeoff.qty_one_size"));
      return scrollToFirstError();
    }
    if (!reason) {
      setReasonErr(tr("kit.choose_reason"));
      return scrollToFirstError();
    }
    if (isOther && !reasonText.trim()) {
      // К полю с ошибкой — не под нижней панелью (замечание 197).
      setReasonTextErr(tr("common.write_reason"));
      return scrollToFirstError();
    }
    onSave(edit, {
      product_id: product.product_id,
      name: product.name,
      article: product.article,
      reason_id: reason,
      reason_text: isOther ? reasonText.trim() : null,
      comment: comment.trim() || null,
      photo_file_ids: photoIds,
      qty: Object.fromEntries(Object.entries(qty).filter(([, v]) => v > 0)),
      sizes: Object.fromEntries(product.skus.map((k) => [k.sku_id, k.size_label])),
    });
  };

  /** Размеры, где количество набрано неверно — итог не показывается (замечание 15 к b1.5). */
  const [badQty, setBadQty] = useState<Set<string>>(new Set());
  const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const rows: SizeRow[] = (product?.skus ?? []).filter((s) => !view || (qty[s.sku_id] ?? 0) > 0).map((s) => {
    const left = stockOf(s.sku_id);
    const n = qty[s.sku_id] ?? 0;
    return {
      key: s.sku_id,
      size: s.size_label ?? "—",
      // Остаток — сейчас: если его стало меньше, чем в списании, видно сразу (ADR-0019 п. 1).
      stock: `${formatCount(left)} ${plural(left, FORMS)}`,
      barcode: s.barcode ?? "—",
      ntin: "—",
      qty: n,
      // Больше остатка — можно: число не урезается, под ним «Не хватает N», а «Провести» в документе неактивна
      // (ADR-0019 п. 1; замечание 4 к b1.3).
      off: left <= 0 && n === 0,
      warn: n > 0 && n > left ? tr("writeoff.not_enough", { left: n - Math.max(0, left) }) : undefined,
      onQty: view
        ? undefined
        : (v) => {
            setQty((q) => ({ ...q, [s.sku_id]: v }));
            setQtyErr(null);
          },
      onInvalid: (bad) => {
        if (bad) setQtyErr(null);
        setBadQty((b) => (bad === b.has(s.sku_id) ? b : bad ? new Set([...b, s.sku_id]) : new Set([...b].filter((k) => k !== s.sku_id))));
      },
    };
  });
  const shown = (k: string) => !sizeView.hidden.includes(k);

  const picking = phone !== null && !product && !edit;
  const title = picking ? tr("stock.pick_products") : view || edit ? tr("writeoff.line_title") : tr("common.add_product");
  const subtitle = edit ? edit.name : product ? product.name : phone ? (picked.size ? tr("promos.picked", { count: picked.size }) : undefined) : tr("common.panel_hint");

  if (many)
    return (
      <WriteoffMany
        choices={choices}
        items={many}
        added={added}
        error={error}
        count={many.length}
        onSave={(reason_id, reason_text, items) =>
          onSaveMany(
            items.map((x) => ({
              product_id: x.product.product_id,
              name: x.product.name,
              article: x.product.article,
              reason_id,
              reason_text,
              comment: null,
              photo_file_ids: [],
              qty: Object.fromEntries(Object.entries(x.qty).filter(([, n]) => n > 0)),
              sizes: Object.fromEntries(x.product.skus.map((k) => [k.sku_id, k.size_label])),
            })),
          )
        }
        onClose={() => {
          setMany(null);
          setAdded(null);
          setError(null);
        }}
      />
    );
  return (
    <FormPanel
      doc
      step={mode.kind === "add" && !mode.scan && product !== null}
      readOnly={view}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      // «Итого: 2 пары» — что считается, видно сразу (замечание 80 к b1.6).
      remove={!view && edit ? { label: tr("common.remove_from_doc"), onClick: () => onRemove(edit) } : undefined}
      dockStart={picking ? pickTools(phone, find, setFind) : phone && !view ? [{ icon: "photo", label: tr("kit.add_photo"), disabled: uploading || photoIds.length >= 4, onClick: () => photoInput.current?.click() }] : undefined}
      // Телефон: «Назад» из товара — к списку, а не сразу в документ.
      onCancel={picking && picked.size > 0 ? () => setLeaving(true) : phone && mode.kind === "add" && !mode.scan && product ? back : undefined}
      total={view || picking ? undefined : `${total} ${plural(total, FORMS)}`}
      primary={picking ? (picked.size ? { label: tr("stock.next"), next: true, onClick: () => void further() } : undefined) : {
        // Как в приходе: кнопка не гаснет, без количества — без «· 0»; нажатие показывает, чего не хватает (замечание 239).
        label: badQty.size > 0 || total === 0 ? (edit ? tr("kit.save") : tr("writeoff.add")) : edit ? tr("common.save_total", { total, forms: plural(total, FORMS) }) : tr("writeoff.add_total", { total }),
        disabled: uploading,
        onClick: submit,
      }}
      error={error}
    >
      {picking ? (
        <>
          <GoodsPick list={goods} find={find} picked={picked} noteOf={noteOf && ((g) => noteOf(g.product_id))} onPicked={setPicked} onPick={(g) => void take(g)} />
          {leaving && <LeavePicked onAdd={() => void further()} onDrop={onClose} onStay={() => setLeaving(false)} />}
        </>
      ) : !product && !edit ? (
        <PanelSection title={tr("common.find_product")}>
          {/* Один поиск во всех документах (ADR-0031 п. 4); поле сканирования в фокусе. */}
          <ProductSearch
            label={tr("common.find_product")}
            placeholder={tr("common.search_placeholder")}
            search={(q) => api.searchProducts(session, q)}
            exact={exactGoods}
            keyOf={(p) => p.product_id}
            onPick={(p) => setProduct(p)}
            onCode={(code) => void scan(code)}
            empty={tr("common.nothing_in_stock")}
            renderRow={(p) => {
              const left = p.skus.reduce((a, s) => a + s.qty, 0);
              return (
                <ProductResult
                  name={p.name}
                  meta={[goodsArticles(p), p.product_type, tr("common.in_stock_left", { left: formatCount(left), left2: plural(left, FORMS) })].filter(Boolean).join(" · ")}
                  sizes={p.skus
                    .filter((s) => s.qty > 0)
                    .map((s) => ({
                      key: s.sku_id,
                      label: s.size_label ?? "—",
                      ariaLabel: tr("common.line_size", { l: p.name, sizeLabel: s.size_label ?? "—" }),
                      onClick: () => {
                        setProduct(p);
                        setQty({ [s.sku_id]: 1 });
                      },
                    }))}
                />
              );
            }}
          />
          <div className="uk-wo-scan">
            <span aria-hidden="true">▥</span> {tr("common.scan_hint")}
          </div>
        </PanelSection>
      ) : (
        <>
          {card && (
            <>
              <ProductSummary
                name={card.name}
                meta={[goodsArticles(card), card.product_type, card.supplier].filter(Boolean).join(" · ")}
                photo={cardPhoto}
                href={card.is_draft ? undefined : `#/stock/products/${card.id}`}
                hint={card.is_draft ? tr("common.card_after_post") : undefined}
              />
              <DisclosureRow title={tr("common.attributes_and_description")}>
                {(
                  [
                    [tr("common.category"), card.category],
                    [tr("common.gender"), label(GENDERS, card.gender)],
                    [tr("common.season"), label(SEASONS, card.season)],
                    [tr("common.color"), card.color],
                    [tr("common.material"), card.material],
                    [tr("common.brand"), card.brand],
                    [tr("common.country"), card.country],
                    ...card.attributes.map((a): [string, string] => [a.name, a.value]),
                    [tr("kit.description"), card.description],
                  ] as [string, string | null][]
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="uk-contents">
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
              </DisclosureRow>
            </>
          )}
          <PanelSection
            title={tr("kit.sizes_and_qty")}
            tools={
              <ColumnsMenu
                columns={[
                  { key: "size", title: tr("kit.size"), locked: true },
                  { key: "stock", title: tr("kit.in_stock_col") },
                  { key: "barcode", title: tr("kit.barcode") },
                  { key: "ntin", title: tr("kit.ntin") },
                  { key: "qty", title: tr("writeoff.write_off"), locked: true },
                ]}
                order={sizeView.order}
                hidden={sizeView.hidden}
                onChange={(n) => {
                  const v = { ...sizeView, order: n.order, hidden: n.hidden };
                  setSizeView(v);
                  prefs.saveListView(SIZES, v);
                }}
                onReset={() => {
                  setSizeView({ order: SIZE_COLS, hidden: HIDDEN, perPage: 50 });
                  prefs.saveListView(SIZES, null);
                }}
              />
            }
          >
            <SizeTable rows={rows} note={qtyErr} qtyHead={view ? tr("writeoff.written_off") : tr("writeoff.write_off")} showStock={shown("stock")} showBarcode={shown("barcode")} showNtin={shown("ntin")} />
          </PanelSection>
          <PanelSection title={tr("kit.reason")}>
            <div className="uk-wo-reasons" role="radiogroup" aria-label={tr("kit.reason")} data-field-error={reasonErr ? "" : undefined}>
              {/* Проведённое — только выбранная причина (макет WriteoffDone). */}
              {/* Проведённый документ — причина текстом-таблеткой, а не нажатой кнопкой (замечание 58 к b1.6). */}
              {view
                ? choices
                    .filter((r) => r.id === reason)
                    .map((r) => (
                      <span key={r.id} className="uk-pill uk-pill--mute">
                        {reasonTitle(r.name)}
                      </span>
                    ))
                : choices.map((r) => (
                    <Pill
                      radio
                      key={r.id}
                      selected={reason === r.id}
                      onClick={() => {
                        setReason(r.id);
                        setReasonErr(null);
                      }}
                    >
                      {reasonTitle(r.name)}
                    </Pill>
                  ))}
            </div>
            {/* Ошибка — у поля «Причина», место под неё есть заранее (замечание 38 к b1.6). */}
            {!view && (
              <span className={reasonErr ? "uk-sp__err uk-sp__err--block uk-sp__slot" : "uk-sp__under uk-sp__err--block uk-sp__slot"} role={reasonErr ? "alert" : undefined}>
                {reasonErr ?? ""}
              </span>
            )}
            {isOther && (
              // Ошибка — у этого поля, а не полосой вверху (замечание 72 к b1.6).
              <PanelRow label={tr("writeoff.own_reason")} required error={reasonTextErr}>
                {(id) => (
                  <input
                    id={id}
                    maxLength={200}
                    value={reasonText}
                    readOnly={view}
                    onChange={(e) => {
                      setReasonText(e.target.value);
                      setReasonTextErr(null);
                    }}
                  />
                )}
              </PanelRow>
            )}
            {/* Фото брака — при причинах «Брак» и «Порча» (замечание 86 к b1.6); проведённое без фото — блока нет. */}
            {(view ? photos.length > 0 : (withPhoto || phone !== null)) && (
            <PhotoPicker
              urls={photos}
              busy={uploading}
              caption={tr("writeoff.damage_photo_word")}
              input={photoInput}
              onAdd={view ? undefined : (f) => void addPhoto(f)}
              onRemove={view ? undefined : (i) => setPhotoIds((p) => p.filter((_, k) => k !== i))}
              onOpen={setViewer}
            />
            )}
            {viewer !== null && <PhotoViewer urls={photos} start={viewer} title={tr("writeoff.damage_photo")} onClose={() => setViewer(null)} />}
            {/* Проведённое без комментария — поля нет, как и пустого «фото брака». */}
            {(!view || comment !== "") && (
            <PanelRow label={tr("common.comment")} wide>
              {(id) => <input id={id} maxLength={500} value={comment} readOnly={view} onChange={(e) => setComment(e.target.value)} />}
            </PanelRow>
            )}
          </PanelSection>
        </>
      )}
    </FormPanel>
  );
}
