import { useEffect, useMemo, useRef, useState } from "react";
import {
  ColumnsMenu,
  DisclosureRow,
  PanelRow,
  PanelSection,
  PhotoPicker,
  PhotoViewer,
  ProductSummary,
  SidePanel,
  SizeTable,
  plural,
  type SizeRow,
  ProductSearch,
  fold,
} from "@retail/ui-kit";
import { api, type ProductCard, type ReasonView, type StockProduct } from "../../../api/client";
import { prefs } from "../../../app/prefs";
import { GENDERS, SEASONS } from "../kinds";
import { reasonTitle } from "../pages/WriteoffList";
import { compress, usePhotos } from "../receipt/photos";

/**
 * Панели черновика списания (макет WriteoffDoc 02-add, 05-row-panel; ТЗ 9.4; ADR-0019):
 * «Добавить товар» — поиск по складу и размеры кнопками (или скан), «Изменить товар» — группа «товар + причина»:
 * размеры с остатком и «Списать −/+», причина (из справочника и «Другое» своими словами), до 4 фото брака,
 * комментарий.
 */

const FORMS: [string, string, string] = ["пара", "пары", "пар"];
const SIZE_COLS = ["size", "stock", "barcode", "ntin", "qty"];
/** Системная причина «другое» — текст своими словами (ТЗ 7.6). */
export const OTHER = "другое";
/** Вручную не выбирается — её ставит инвентаризация (ТЗ 7.6). */
const SYSTEM_ONLY = "недостача по инвентаризации";
const ORDER = ["брак", "порча", "утеря или кража", "подарок или для себя"];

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
}

export type WriteoffPanelMode =
  | { kind: "add"; scan?: { product: StockProduct; skuId: string } }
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
  onSave,
  onRemove,
  onClose,
}: {
  session: string;
  reasons: ReasonView[];
  mode: WriteoffPanelMode;
  /** Скан, пока панель открыта (или код с Enter в поле поиска). */
  scanned?: { code: string; seq: number } | null;
  onSave: (old: Group | null, next: Group) => void;
  onRemove: (g: Group) => void;
  onClose: () => void;
}) {
  const edit = mode.kind === "edit" || mode.kind === "view" ? mode.group : null;
  const view = mode.kind === "view";
  const [viewer, setViewer] = useState<number | null>(null);
  const [product, setProduct] = useState<StockProduct | null>(mode.kind === "add" ? (mode.scan?.product ?? null) : null);
  const [card, setCard] = useState<ProductCard | null>(null);
  const [qty, setQty] = useState<Record<string, number>>(edit?.qty ?? (mode.kind === "add" && mode.scan ? { [mode.scan.skuId]: 1 } : {}));
  const [reason, setReason] = useState(edit?.reason_id ?? "");
  const [reasonErr, setReasonErr] = useState<string | null>(null);
  const [reasonTextErr, setReasonTextErr] = useState<string | null>(null);
  const [reasonText, setReasonText] = useState(edit?.reason_text ?? "");
  const [comment, setComment] = useState(edit?.comment ?? "");
  const [photoIds, setPhotoIds] = useState<string[]>(edit?.photo_file_ids ?? []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sizeView, setSizeView] = useState(() => prefs.listView("writeoff.sizes") ?? { order: SIZE_COLS, hidden: ["ntin"], perPage: 50 });
  const photos = usePhotos(session, photoIds);
  const [cardPhoto] = usePhotos(session, card?.photo_ids.slice(0, 1) ?? []);

  const choices = useMemo(() => {
    // Порядок ТЗ 7.6; свои причины магазина — после; «Другое» — последней (ADR-0019 п. 2).
    const rank = (n: string) => (n === OTHER ? 99 : ORDER.indexOf(n) >= 0 ? ORDER.indexOf(n) : 50);
    return reasons.filter((r) => r.operation === "writeoff" && r.name !== SYSTEM_ONLY).sort((a, b) => rank(a.name) - rank(b.name));
  }, [reasons]);
  const isOther = choices.find((r) => r.id === reason)?.name === OTHER;
  const withPhoto = ["брак", "порча"].includes((choices.find((r) => r.id === reason)?.name ?? "").toLowerCase()) || photoIds.length > 0;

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
            })),
          };
          if (live) setProduct(p);
        }
      } catch {
        if (live) setError("Не удалось загрузить товар. Закройте панель и откройте снова");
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
    let b;
    try {
      b = await api.barcode(session, code);
    } catch {
      return setError(`Штрихкод ${code} не найден — проверьте этикетку или найдите товар поиском`);
    }
    if (product && b.product_id !== product.product_id) return setError("Это другой товар — сохраните этот и отсканируйте снова");
    let p = product;
    if (!p) {
      const c = await api.product(session, b.product_id);
      p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id) ?? null;
      if (!p) return setError(`«${c.name}»: на складе 0 — списывать нечего`);
      setProduct(p);
    }
    const left = p.skus.find((s) => s.sku_id === b.sku_id)?.qty ?? 0;
    const size = p.skus.find((s) => s.sku_id === b.sku_id)?.size_label ?? "—";
    setQty((q) => {
      const n = q[b.sku_id] ?? 0;
      if (n + 1 > left) {
        setError(`Размер ${size}: на складе ${left} — больше не списать`);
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

  const total = Object.values(qty).reduce((a, b) => a + b, 0);
  const stockOf = (skuId: string) => product?.skus.find((s) => s.sku_id === skuId)?.qty ?? 0;

  const addPhoto = async (f: File) => {
    setUploading(true);
    setError(null);
    try {
      const ref = await api.uploadFile(session, await compress(f));
      setPhotoIds((p) => [...p, ref.id].slice(0, 4));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Фото не загрузилось");
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    setError(null);
    if (!product) return;
    if (total === 0) return setError("Укажите количество хотя бы у одного размера");
    if (!reason) return setReasonErr("Выберите причину");
    if (isOther && !reasonText.trim()) return setReasonTextErr("Напишите причину своими словами");
    onSave(edit, {
      product_id: product.product_id,
      name: product.name,
      article: product.article,
      reason_id: reason,
      reason_text: isOther ? reasonText.trim() : null,
      comment: comment.trim() || null,
      photo_file_ids: photoIds,
      qty: Object.fromEntries(Object.entries(qty).filter(([, v]) => v > 0)),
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
      stock: `${left} ${plural(left, FORMS)}`,
      barcode: s.barcode ?? "—",
      ntin: "—",
      qty: n,
      // Больше остатка — можно: число не урезается, под ним «Не хватает N», а «Провести» в документе неактивна
      // (ADR-0019 п. 1; замечание 4 к b1.3).
      off: left === 0 && n === 0,
      warn: n > left ? `Не хватает ${n - left}` : undefined,
      onQty: view ? undefined : (v) => setQty((q) => ({ ...q, [s.sku_id]: v })),
      onInvalid: (bad) => setBadQty((b) => (bad === b.has(s.sku_id) ? b : bad ? new Set([...b, s.sku_id]) : new Set([...b].filter((k) => k !== s.sku_id)))),
    };
  });
  const shown = (k: string) => !sizeView.hidden.includes(k);

  const title = view ? "Товар" : edit ? "Изменить товар" : "Добавить товар";
  const subtitle = edit ? `${edit.name} · в этом списании` : product ? product.name : "Найдите товар на складе, отметьте размеры и причину";

  return (
    <SidePanel
      cancel={!view}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footerStart={
        view ? (
          null
        ) : edit ? (
          <button type="button" className="uk-btn48 uk-btn48--warn" onClick={() => onRemove(edit)}>
            Убрать из документа
          </button>
        ) : (
          // «Итого: 2 пары» — что считается, видно сразу (замечание 80 к b1.6).
          <span>
            Итого: <strong>{`${total} ${plural(total, FORMS)}`}</strong>
          </span>
        )
      }
      footer={
        view ? (
          <button type="button" className="uk-btn48 uk-btn48--grey" onClick={onClose}>
            Закрыть
          </button>
        ) : (
          <button type="button" className="uk-btn48 uk-btn48--primary" disabled={total === 0 || uploading} onClick={submit}>
            {badQty.size > 0 ? (edit ? "Сохранить" : "Добавить в списание") : edit ? `Сохранить · ${total} ${plural(total, FORMS)}` : `Добавить в списание · ${total}`}
          </button>
        )
      }
    >
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      {!product && !edit ? (
        <PanelSection title="Найдите товар">
          {/* Один поиск во всех документах (ADR-0031 п. 4); поле сканирования в фокусе. */}
          <ProductSearch
            label="Найдите товар"
            placeholder="Артикул, название или штрихкод"
            search={(q) => api.searchProducts(session, q)}
            exact={(p, q) => fold(p.article) === fold(q) || p.skus.some((x) => x.barcode === q)}
            keyOf={(p) => p.product_id}
            onPick={(p) => setProduct(p)}
            onCode={(code) => void scan(code)}
            empty="Ничего не найдено на складе"
            renderRow={(p) => {
              const left = p.skus.reduce((a, s) => a + s.qty, 0);
              return (
                <div className="wo-result">
                  <span className="wo-result__thumb" aria-hidden="true" />
                  <span className="wo-result__text">
                    <b>{p.name}</b>
                    <small>
                      арт. {p.article} · {p.product_type} · на складе {left} {plural(left, FORMS)}
                    </small>
                    <span className="wo-result__sizes">
                      {p.skus
                        .filter((s) => s.qty > 0)
                        .map((s) => (
                          <button
                            key={s.sku_id}
                            type="button"
                            className="uk-szp__p wo-size"
                            aria-label={`${p.name}, размер ${s.size_label ?? "—"}`}
                            onClick={() => {
                              setProduct(p);
                              setQty({ [s.sku_id]: 1 });
                            }}
                          >
                            {s.size_label ?? "—"}
                          </button>
                        ))}
                    </span>
                  </span>
                </div>
              );
            }}
          />
          <div className="wo-scan">
            <span aria-hidden="true">▥</span> Отсканируйте товар — окно откроется сразу с нужным размером.
          </div>
        </PanelSection>
      ) : (
        <>
          {card && (
            <>
              <ProductSummary
                name={card.name}
                meta={[`арт. ${card.article}`, card.product_type, card.supplier].filter(Boolean).join(" · ")}
                photo={cardPhoto}
                href={card.is_draft ? undefined : `#/stock/products/${card.id}`}
                hint={card.is_draft ? "Карточка появится после проведения прихода" : undefined}
              />
              <DisclosureRow title="Характеристики и описание">
                {(
                  [
                    ["Категория", card.category],
                    ["Пол", label(GENDERS, card.gender)],
                    ["Сезон", label(SEASONS, card.season)],
                    ["Цвет", card.color],
                    ["Материал", card.material],
                    ["Бренд", card.brand],
                    ["Страна", card.country],
                    ...card.attributes.map((a): [string, string] => [a.name, a.value]),
                    ["Описание", card.description],
                  ] as [string, string | null][]
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} style={{ display: "contents" }}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
              </DisclosureRow>
            </>
          )}
          <PanelSection
            title="Размеры и количество"
            tools={
              <ColumnsMenu
                columns={[
                  { key: "size", title: "Размер", locked: true },
                  { key: "stock", title: "На складе" },
                  { key: "barcode", title: "Штрихкод" },
                  { key: "ntin", title: "Код НКТ" },
                  { key: "qty", title: "Списать", locked: true },
                ]}
                order={sizeView.order}
                hidden={sizeView.hidden}
                onChange={(n) => {
                  const v = { ...sizeView, order: n.order, hidden: n.hidden };
                  setSizeView(v);
                  prefs.saveListView("writeoff.sizes", v);
                }}
                onReset={() => {
                  setSizeView({ order: SIZE_COLS, hidden: ["ntin"], perPage: 50 });
                  prefs.saveListView("writeoff.sizes", null);
                }}
              />
            }
          >
            <SizeTable rows={rows} qtyHead={view ? "Списано" : "Списать"} showStock={shown("stock")} showBarcode={shown("barcode")} showNtin={shown("ntin")} />
          </PanelSection>
          <PanelSection title="Причина">
            <div className="wo-reasons" role="radiogroup" aria-label="Причина">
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
                    <button
                      key={r.id}
                      type="button"
                      role="radio"
                      aria-checked={reason === r.id}
                      className="wo-reason"
                      onClick={() => {
                        setReason(r.id);
                        setReasonErr(null);
                      }}
                    >
                      {reasonTitle(r.name)}
                    </button>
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
              <PanelRow label="Причина — своими словами" required wide error={reasonTextErr}>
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
            {(view ? photos.length > 0 : withPhoto) && (
            <PhotoPicker
              urls={photos}
              busy={uploading}
              caption="фото брака"
              onAdd={view ? undefined : (f) => void addPhoto(f)}
              onRemove={view ? undefined : (i) => setPhotoIds((p) => p.filter((_, k) => k !== i))}
              onOpen={setViewer}
            />
            )}
            {viewer !== null && <PhotoViewer urls={photos} start={viewer} title="Фото брака" onClose={() => setViewer(null)} />}
            {/* Проведённое без комментария — поля нет, как и пустого «фото брака». */}
            {(!view || comment !== "") && (
            <PanelRow label="Комментарий" wide>
              {(id) => <input id={id} maxLength={500} value={comment} readOnly={view} onChange={(e) => setComment(e.target.value)} />}
            </PanelRow>
            )}
          </PanelSection>
        </>
      )}
    </SidePanel>
  );
}
