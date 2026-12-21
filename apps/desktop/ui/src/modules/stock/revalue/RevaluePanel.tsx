import { useEffect, useMemo, useRef, useState } from "react";
import {
  currencySign,
  ColumnsMenu,
  DisclosureRow,
  PanelRow,
  PanelSection,
  PhotoPicker,
  PhotoViewer,
  ProductSummary,
  FormPanel,
  SizeTable,
  ConfirmDialog,
  formatMoney,
  moneyRules,
  numberError,
  numberField,
  parseMoneyField,
  useNumbers,
  plural,
  type SizeRow,
  ProductSearch,
  fold,
  MoneyInput,
  PercentInput,
  Pill,
} from "@retail/ui-kit";
import { api, type ProductCard, type ReasonView, type StockProduct } from "../../../api/client";
import { prefs } from "../../../app/prefs";
import { GENDERS, SEASONS } from "../kinds";
import { reasonTitle } from "../pages/WriteoffList";
import { compress, usePhotos } from "../receipt/photos";

/**
 * Панели черновика переоценки (макет RevalueDoc 02-add, 05-row-panel; ТЗ 9.4; ADR-0021, ADR-0022):
 * «Добавить товар» — поиск по складу и размеры кнопками (или скан), «Изменить товар» — товар целиком: все размеры
 * с остатком (количество = остаток, без «−/+»), новая цена суммой или процентом (пересчёт — на сервере),
 * «закупочная» и предупреждение «Ниже закупочной», причина, фото дефекта, комментарий.
 */

const FORMS: [string, string, string] = ["пара", "пары", "пар"];
const SIZE_COLS = ["size", "stock", "barcode", "ntin", "qty"];
/** Порядок причин — как в ТЗ 7.6; свои причины магазина — после. */
const ORDER = ["конец сезона", "залежался", "мелкий дефект", "новая закупочная цена", "ошибка в цене"];

/** Товар в переоценке: цена, причина, комментарий и фото — общие для всех его размеров (ADR-0022 п. 2). */
export interface RevalueGroup {
  product_id: string;
  name: string;
  article: string;
  sale_price: number;
  new_price: number;
  reason_id: string;
  comment: string | null;
  photo_file_ids: string[];
  /** Размеры с остатком: sku → количество (остаток). */
  qty: Record<string, number>;
}

export type RevaluePanelMode =
  | { kind: "add"; scan?: { product: StockProduct } }
  | { kind: "edit"; group: RevalueGroup }
  /** Проведённая переоценка — только просмотр (макет RevalueDone 04-row-panel). */
  | { kind: "view"; group: RevalueGroup };

/** Процент изменения для метки и поля: −2000 → «−20», 1250 → «+12,5». */
export function bpText(bp: number): string {
  const v = Math.abs(bp) / 100;
  const n = Number.isInteger(v) ? String(v) : String(v).replace(".", ",");
  return bp < 0 ? `−${n}` : bp > 0 ? `+${n}` : "0";
}

/** Сумма в поле цены: «28 000» (без «₸»). */
function priceField(tiyn: number): string {
  return numberField(tiyn / 100);
}

/** Ввод процента: «−20», «-20 %», «12,5» → сотые доли процента; не число — null. */
export function parseBp(text: string): number | null {
  const t = text.replace(/[\s%]/g, "").replace("−", "-").replace(",", ".");
  if (!/^[+-]?\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export function RevaluePanel({
  session,
  reasons,
  mode,
  scanned,
  seeCost,
  onSave,
  onRemove,
  onClose,
}: {
  session: string;
  reasons: ReasonView[];
  mode: RevaluePanelMode;
  /** Скан, пока панель открыта. */
  scanned?: { code: string; seq: number } | null;
  /** Право «видеть себестоимость» — «закупочная» и предупреждение. */
  seeCost: boolean;
  onSave: (old: RevalueGroup | null, next: RevalueGroup) => void;
  onRemove: (g: RevalueGroup) => void;
  onClose: () => void;
}) {
  const edit = mode.kind === "edit" || mode.kind === "view" ? mode.group : null;
  const view = mode.kind === "view";
  const [viewer, setViewer] = useState<number | null>(null);
  const [product, setProduct] = useState<StockProduct | null>(mode.kind === "add" ? (mode.scan?.product ?? null) : null);
  const [card, setCard] = useState<ProductCard | null>(null);
  const [price, setPrice] = useState(edit ? priceField(edit.new_price) : "");
  const [pct, setPct] = useState("");
  /** Какое поле вводит продавец — второе пересчитывает сервер. */
  const [typing, setTyping] = useState<"price" | "pct" | null>(edit ? "price" : null);
  const [reason, setReason] = useState(edit?.reason_id ?? "");
  const [reasonErr, setReasonErr] = useState<string | null>(null);
  const [comment, setComment] = useState(edit?.comment ?? "");
  const [photoIds, setPhotoIds] = useState<string[]>(edit?.photo_file_ids ?? []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sizeView, setSizeView] = useState(() => prefs.listView("revalue.sizes") ?? { order: SIZE_COLS, hidden: ["ntin"], perPage: 50 });
  const photos = usePhotos(session, photoIds);
  const [cardPhoto] = usePhotos(session, card?.photo_ids.slice(0, 1) ?? []);

  const choices = useMemo(() => {
    const rank = (n: string) => (ORDER.indexOf(n) >= 0 ? ORDER.indexOf(n) : 50);
    return reasons.filter((r) => r.operation === "revalue").sort((a, b) => rank(a.name) - rank(b.name));
  }, [reasons]);
  const defect = choices.find((r) => r.id === reason)?.name.toLowerCase().includes("дефект") ?? false;

  // Товар: остатки по размерам и «закупочная» — из поиска по складу, карточка — для сводки и характеристик.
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
          // Остатка уже нет — размеры из карточки с 0 (строка остаётся, ADR-0022 п. 2).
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


  const oldPrice = edit?.sale_price ?? product?.sale_price ?? 0;
  const mr = moneyRules(useNumbers());
  const newPrice = parseMoneyField(price, mr);

  // Сумма ↔ процент: второе поле пересчитывает сервер, сумма — до целых тенге (ADR-0022 п. 3).
  const input = typing === "pct" ? pct : price;
  const ready = Boolean(product || edit);
  // Цена 0 и снижение на 100 % и больше — нельзя; второе поле не держит прежнее значение (замечание 5 к b1.2).
  const [priceErr, setPriceErr] = useState<string | null>(null);
  const [askBig, setAskBig] = useState<number | null>(null);
  const bigChecked = useRef(false);
  useEffect(() => {
    if (!ready) return;
    setPriceErr(null);
    if (typing === "price" && newPrice === null) return setPct("");
    if (typing === "price" && newPrice === 0) {
      setPct("");
      return setPriceErr("Новая цена должна быть больше нуля");
    }
    const bp = typing === "pct" ? parseBp(pct) : null;
    if (typing === "pct" && bp === null) return setPrice("");
    if (typing === "pct" && bp !== null && bp <= -10_000) {
      setPrice("");
      return setPriceErr("Снижение должно быть меньше 100 %");
    }
    if (typing === null) return;
    let live = true;
    const t = window.setTimeout(() => {
      void api
        .revaluePrice(session, typing === "pct" ? { sale_price: oldPrice, new_price: null, change_bp: bp } : { sale_price: oldPrice, new_price: newPrice, change_bp: null })
        .then((r) => {
          if (!live) return;
          setError(null);
          if (typing === "pct") setPrice(priceField(r.new_price));
          else setPct(r.change_bp === null ? "" : bpText(r.change_bp));
        })
        .catch((e) => {
          if (!live) return;
          if (typing === "pct") setPrice("");
          else setPct("");
          setPriceErr(e instanceof Error ? e.message : "Не удалось пересчитать цену");
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
    // Пересчёт — на ввод в одно из полей.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, typing, input, oldPrice, ready]);

  // Скан в открытой панели: товар ещё не выбран — выбирается; другой товар — подсказка; неизвестный код — сообщение.
  const scan = async (code: string) => {
    setError(null);
    let b;
    try {
      b = await api.barcode(session, code);
    } catch {
      return setError(`Штрихкод ${code} не найден — проверьте этикетку или найдите товар поиском`);
    }
    if (product) {
      if (b.product_id !== product.product_id) setError("Это другой товар — сохраните этот и отсканируйте снова");
      return;
    }
    const c = await api.product(session, b.product_id);
    const p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id) ?? null;
    if (!p || p.skus.every((s) => s.qty === 0)) return setError(`«${c.name}»: на складе 0 — переоценивать нечего`);
    setProduct(p);
  };
  // Скан, пришедший до открытия панели, уже обработан страницей.
  const openedAt = useRef(Date.now());
  useEffect(() => {
    if (scanned && scanned.seq > openedAt.current) void scan(scanned.code);
    // Только на новый скан.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanned?.seq]);

  // Количество — остаток каждого размера (ADR-0022 п. 2); размеры без остатка, которые уже в документе, — с 0.
  // Проведённая — количество, зафиксированное при проведении.
  const qty: Record<string, number> =
    view && edit
      ? edit.qty
      : Object.fromEntries((product?.skus ?? []).filter((s) => s.qty > 0 || (edit && s.sku_id in edit.qty)).map((s) => [s.sku_id, Math.max(0, s.qty)]));
  const total = Object.values(qty).reduce((a, b) => a + b, 0);
  const zeroSizes = (product?.skus ?? []).filter((s) => s.qty <= 0).map((s) => s.size_label ?? "—");
  // Наценка и «ниже закупочной» — от последней закупочной; средняя себестоимость остатка — отдельной строкой (замечание 7 к b1.2).
  const cost = product?.last_cost ?? null;
  const avgCost = product?.avg_cost ?? null;
  const below = seeCost && cost !== null && newPrice !== null && newPrice < cost;
  const bp = parseBp(pct);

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
    if (!product) return setError("Найдите товар");
    if (priceErr) return setError(priceErr);
    if (numberError(price, mr)) return;
    if (newPrice === null) return setError("Укажите новую цену");
    // Изменение больше ±100 % — «Точно?» (замечание 2 к b1.3).
    const change = oldPrice > 0 ? ((newPrice - oldPrice) * 100) / oldPrice : 0;
    if (Math.abs(change) > 100 && !bigChecked.current) return setAskBig(Math.round(change));
    bigChecked.current = false;
    if (!reason) return setReasonErr("Выберите причину");
    onSave(edit, {
      product_id: product.product_id,
      name: product.name,
      article: product.article,
      sale_price: oldPrice,
      new_price: newPrice,
      reason_id: reason,
      comment: comment.trim() || null,
      photo_file_ids: photoIds,
      qty,
    });
  };

  const label = (list: [string, string][], v: string) => list.find(([k]) => k === v)?.[1] ?? v;
  const rows: SizeRow[] = (product?.skus ?? []).filter((s) => !view || s.sku_id in qty).map((s) => ({
    key: s.sku_id,
    size: s.size_label ?? "—",
    stock: `${s.qty} ${plural(s.qty, FORMS)}`,
    barcode: s.barcode ?? "—",
    ntin: "—",
    qty: qty[s.sku_id] ?? 0,
    off: (qty[s.sku_id] ?? 0) === 0,
  }));
  const shown = (k: string) => !sizeView.hidden.includes(k);

  const title = view ? "Товар" : edit ? "Изменить товар" : "Добавить товар";
  const subtitle = edit ? `${edit.name} · в этой переоценке` : product ? product.name : "Найдите товар на складе, отметьте размеры и причину";

  return (
    <FormPanel
      readOnly={view}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      // «Итого: 2 пары»; без новой цены добавлять нечего — кнопка неактивна (замечания 52, 80 к b1.6).
      remove={!view && edit ? { label: "Убрать из документа", onClick: () => onRemove(edit) } : undefined}
      total={view ? undefined : `${product ? total : 0} ${plural(product ? total : 0, FORMS)}`}
      primary={{
        // Как в приходе: кнопка не гаснет, без количества — без «· 0»; нажатие показывает, чего не хватает (замечание 239).
        label: !product || total === 0 ? (edit ? "Сохранить" : "Добавить в переоценку") : edit ? `Сохранить · ${total} ${plural(total, FORMS)}` : `Добавить в переоценку · ${total}`,
        disabled: uploading,
        onClick: submit,
      }}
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
                <div className="uk-wo-result">
                  <span className="uk-wo-result__thumb" aria-hidden="true" />
                  <span className="uk-wo-result__text">
                    <b>{p.name}</b>
                    <small>
                      арт. {p.article} · {p.product_type} · на складе {left} {plural(left, FORMS)}
                    </small>
                    <span className="uk-wo-result__sizes">
                      {p.skus
                        .filter((s) => s.qty > 0)
                        .map((s) => (
                          <Pill
                            key={s.sku_id}
                            aria-label={`${p.name}, размер ${s.size_label ?? "—"}`}
                            onClick={() => setProduct(p)}
                          >
                            {s.size_label ?? "—"}
                          </Pill>
                        ))}
                    </span>
                  </span>
                </div>
              );
            }}
          />
          <div className="uk-wo-scan">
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
                    <div key={k} className="uk-contents">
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
                  { key: "qty", title: "Количество", locked: true },
                ]}
                order={sizeView.order}
                hidden={sizeView.hidden}
                onChange={(n) => {
                  const v = { ...sizeView, order: n.order, hidden: n.hidden };
                  setSizeView(v);
                  prefs.saveListView("revalue.sizes", v);
                }}
                onReset={() => {
                  setSizeView({ order: SIZE_COLS, hidden: ["ntin"], perPage: 50 });
                  prefs.saveListView("revalue.sizes", null);
                }}
              />
            }
          >
            <SizeTable rows={rows} qtyHead="Количество" showStock={shown("stock")} showBarcode={shown("barcode")} showNtin={shown("ntin")} />
          </PanelSection>
          <PanelSection title="Новая цена">
            <div className="uk-rv-price">
              <span className="uk-rv-price__old">
                Сейчас <strong>{formatMoney(oldPrice)}</strong>
              </span>
              <span aria-hidden="true" className="uk-rv-price__arrow">
                →
              </span>
              {/* «₸» у цены — как «%» у процента (замечание 52 к b1.6). */}
              <span className="uk-rv-money-field">
                <MoneyInput
                  className="uk-rv-price__new"
                  aria-label="Новая цена"
                  aria-invalid={priceErr ? true : undefined}
                  value={price}
                  readOnly={view}
                  onChange={(v) => {
                    setTyping("price");
                    setPrice(v);
                  }}
                />
                <span aria-hidden="true">{currencySign()}</span>
              </span>
              <span className={`uk-rv-pct${bp !== null && bp > 0 ? " uk-rv-pct--up" : ""}`}>
                <PercentInput
                  aria-label="Изменение, %"
                  value={pct}
                  readOnly={view}
                  onChange={(v) => {
                    setTyping("pct");
                    setPct(v);
                  }}
                />
                <span aria-hidden="true">%</span>
              </span>
            </div>
            {/* Закупочная и себестоимость — одним столбиком под ценой, предупреждение — после них (замечание 200). */}
            {seeCost && (cost !== null || avgCost !== null) && (
              <div className="uk-rv-facts">
                {cost !== null && <span>Последняя закупочная: {formatMoney(cost)}</span>}
                {avgCost !== null && <span>Средняя себестоимость остатка: {formatMoney(avgCost)}</span>}
              </div>
            )}
            {/* Цена — одна на товар: меняется и у размеров без остатка, их новый приход — по новой цене
                (ADR-0037 п. 4, замечание 250). Только когда такие размеры есть. */}
            {!view && zeroSizes.length > 0 && (
              <div className="uk-rv-facts" role="note">
                <span>Цена — на весь товар, в том числе размеры без остатка: {zeroSizes.join(", ")}</span>
              </div>
            )}
            {priceErr && !view && (
              <span className="uk-sp__err uk-sp__err--block" role="alert">
                {priceErr}
              </span>
            )}
            {below && !view && (
              <span className="uk-sp__warn" role="status">
                Ниже закупочной на {formatMoney((cost ?? 0) - (newPrice ?? 0))}
              </span>
            )}
          </PanelSection>
          <PanelSection title="Причина">
            <div className="uk-wo-reasons" role="radiogroup" aria-label="Причина">
              {/* Проведённая — только выбранная причина (макет RevalueDone). */}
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
            {/* Фото — только при причине «Мелкий дефект» (замечание 205); проведённая без фото — блока нет. */}
            {(photos.length > 0 || (!view && defect)) && (
              <PhotoPicker
                urls={photos}
                busy={uploading}
                caption="фото дефекта"
                onAdd={view ? undefined : (f) => void addPhoto(f)}
                onRemove={view ? undefined : (i) => setPhotoIds((p) => p.filter((_, k) => k !== i))}
                onOpen={setViewer}
              />
            )}
            {viewer !== null && <PhotoViewer urls={photos} start={viewer} title="Фото дефекта" onClose={() => setViewer(null)} />}
            {(!view || comment !== "") && (
              <PanelRow label="Комментарий" wide>
                {(id) => <input id={id} maxLength={500} value={comment} readOnly={view} onChange={(e) => setComment(e.target.value)} />}
              </PanelRow>
            )}
          </PanelSection>
        </>
      )}
      {askBig !== null && (
        <ConfirmDialog
          title="Точно?"
          text={`Цена меняется на ${askBig > 0 ? "+" : ""}${askBig} % — больше чем на 100 %. Проверьте новую цену.`}
          okLabel="Да, цена верная"
          danger={false}
          pin={false}
          onConfirm={async () => {
            setAskBig(null);
            bigChecked.current = true;
            submit();
          }}
          onClose={() => setAskBig(null)}
        />
      )}
    </FormPanel>
  );
}
