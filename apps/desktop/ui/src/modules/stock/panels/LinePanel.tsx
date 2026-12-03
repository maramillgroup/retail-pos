import { useEffect, useMemo, useRef, useState } from "react";
import {
  Banner,
  Button,
  ChoiceChips,
  EmptyState,
  Icon,
  IconButton,
  Select,
  SidePanel,
  Skeleton,
  Stepper,
  StatusPill,
  TextField,
  formatMoney,
  parseMoney,
  useScanner,
} from "@retail/ui-kit";
import { api, type DocKind, type NewProductInput, type References, type StockProduct, type ZoneView } from "../../../api/client";
import { errorText, type StockEnv } from "../env";
import { GENDERS, SEASONS } from "../kinds";
import type { Header, LineDraft } from "../pages/DocPage";
import { shrinkPhoto, usePhoto } from "../photos";
import { percentBp, qtyUnit, unitForms } from "../view";

export type AddedLine = Omit<LineDraft, "key" | "amount" | "change_bp" | "supplier_name">;

const QTY_HEAD: Record<DocKind, string> = { receipts: "Пришло", writeoffs: "Списать", revaluations: "Переоценить" };
const ADD_LABEL: Record<DocKind, string> = { receipts: "Добавить в приход", writeoffs: "Добавить в списание", revaluations: "Добавить в переоценку" };

/** Ввод цены суммой («19 000») или процентом от прежней («−20 %»), ТЗ 9.4. */
export function priceFromInput(text: string, old: number): number | null {
  const t = text.replace(/\s| /g, "").replace("−", "-");
  const pct = /^([+-]?\d+(?:[.,]\d+)?)%$/.exec(t);
  if (pct) return Math.round((old * (100 + Number(pct[1].replace(",", ".")))) / 100 / 100) * 100;
  return parseMoney(t);
}

/**
 * Окно позиции (макеты Receipt, WriteoffDoc, RevalueDoc — боковая панель): поиск по названию, артикулу,
 * скану; размеры с остатком; поля вида документа; в приходе — форма нового товара.
 */
export function LinePanel({
  env,
  kind,
  refs,
  zones,
  header,
  initialCode,
  editing,
  readOnly,
  onReasonChange,
  onClose,
  onApply,
  onRemove,
  onNewProduct,
}: {
  env: StockEnv;
  kind: DocKind;
  refs: References;
  zones: ZoneView[];
  header: Header;
  initialCode?: string;
  editing: LineDraft[] | null;
  readOnly: boolean;
  onReasonChange: (reasonId: string) => void;
  onClose: () => void;
  onApply: (productId: string, lines: AddedLine[]) => void;
  onRemove: (productId: string) => void;
  onNewProduct?: (p: Omit<NewProductInput, "version">) => Promise<void>;
}) {
  const first = editing?.[0] ?? null;
  const [query, setQuery] = useState(initialCode ?? "");
  const [found, setFound] = useState<StockProduct[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<StockProduct | null>(null);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries((editing ?? []).map((l) => [l.sku_id, l.qty])));
  const [cost, setCost] = useState(first?.unit_cost ? String(Math.round(first.unit_cost / 100)) : "");
  const [price, setPrice] = useState(first?.sale_price ? String(Math.round(first.sale_price / 100)) : "");
  const [newPrice, setNewPrice] = useState(first?.new_price ? String(Math.round(first.new_price / 100)) : "");
  const [place, setPlace] = useState(first?.location_code ?? "");
  const [reason, setReason] = useState<string | null>(first?.reason_id ?? null);
  const [comment, setComment] = useState(first?.comment ?? "");
  const [photo, setPhoto] = useState<string | null>(first?.photo_file_id ?? null);
  const [error, setError] = useState<string | null>(null);
  const forms = useMemo(() => unitForms(refs), [refs]);
  const places = zones.flatMap((z) => z.locations).filter((l) => !l.disabled);

  const search = async (q: string, exactCode: boolean) => {
    if (q.trim().length < 2) {
      setFound(null);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const r = await api.searchProducts(env.session, q.trim());
      setFound(r);
      // Скан: окно сразу с нужным размером.
      const hit = r.flatMap((p) => p.skus.filter((s) => s.barcode === q.trim()).map((s) => [p, s.sku_id] as const));
      if (exactCode && hit.length === 1) pick(hit[0][0], hit[0][1]);
    } catch (e) {
      const t = errorText(env, e, "Не удалось найти товар");
      if (t) setError(t);
    } finally {
      setSearching(false);
    }
  };

  const pick = (p: StockProduct, skuId?: string) => {
    setPicked(p);
    if (kind === "receipts" && !price) setPrice(String(Math.round(p.sale_price / 100)));
    if (skuId && kind !== "revaluations") setQty((q) => ({ ...q, [skuId]: (q[skuId] ?? 0) + 1 }));
  };

  // Правка позиции: товар с размерами и остатками — по артикулу.
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    if (first) {
      api
        .searchProducts(env.session, first.article)
        .then((r) => setPicked(r.find((p) => p.product_id === first.product_id) ?? null))
        .catch((e: unknown) => setError(errorText(env, e, "Не удалось загрузить товар")));
    } else if (initialCode) {
      void search(initialCode, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (first) return;
    const t = window.setTimeout(() => void search(query, false), 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  useScanner((code) => {
    setQuery(code);
    setPicked(null);
    void search(code, true);
  });

  const total = Object.values(qty).reduce((a, b) => a + b, 0);
  const unit = picked?.unit_code ?? "pair";

  const apply = () => {
    if (!picked) return;
    setError(null);
    const location = place.trim() ? places.find((l) => l.code.toLowerCase() === place.trim().toLowerCase()) ?? null : null;
    if (place.trim() && !location) {
      setError(`Места «${place.trim()}» нет. Выберите из списка`);
      return;
    }
    const base = (skuId: string, label: string | null, n: number): AddedLine => ({
      sku_id: skuId,
      product_id: picked.product_id,
      name: picked.name,
      article: picked.article,
      size_label: label,
      unit_code: picked.unit_code,
      qty: n,
      unit_cost: null,
      sale_price: null,
      new_price: null,
      location_id: location?.id ?? null,
      location_code: location?.code ?? picked.location_code,
      reason_id: null,
      reason_text: null,
      comment: comment.trim() || null,
      photo_file_id: null,
      product_photo_id: first?.product_photo_id ?? null,
    });
    if (kind === "revaluations") {
      const v = priceFromInput(newPrice, picked.sale_price);
      if (v === null || v < 0) {
        setError("Введите новую цену суммой или процентом, например 19 000 или −20 %");
        return;
      }
      if (!header.reason_id && !reason) {
        setError("Выберите причину переоценки");
        return;
      }
      const sizes = picked.skus.some((s) => s.qty > 0) ? picked.skus.filter((s) => s.qty > 0) : picked.skus;
      onApply(
        picked.product_id,
        sizes.map((s) => ({ ...base(s.sku_id, s.size_label, s.qty), new_price: v })),
      );
      return;
    }
    const chosen = picked.skus.filter((s) => (qty[s.sku_id] ?? 0) > 0);
    if (chosen.length === 0) {
      setError("Укажите количество хотя бы по одному размеру");
      return;
    }
    if (kind === "writeoffs") {
      if (!reason) {
        setError("Выберите причину списания");
        return;
      }
      // Черновик остаток не трогает: сравниваем с остатком на складе.
      const over = chosen.find((s) => (qty[s.sku_id] ?? 0) > s.qty);
      if (over) {
        setError(`Размер ${over.size_label ?? ""}: на складе ${over.qty}`);
        return;
      }
      onApply(
        picked.product_id,
        chosen.map((s) => ({ ...base(s.sku_id, s.size_label, qty[s.sku_id] ?? 0), reason_id: reason, photo_file_id: photo })),
      );
      return;
    }
    const c = parseMoney(cost);
    const p = parseMoney(price);
    if (!c || c <= 0) {
      setError("Введите закупочную цену");
      return;
    }
    if (p === null) {
      setError("Введите цену продажи");
      return;
    }
    onApply(
      picked.product_id,
      chosen.map((s) => ({ ...base(s.sku_id, s.size_label, qty[s.sku_id] ?? 0), unit_cost: c, sale_price: p })),
    );
  };

  const title = editing ? (first?.name ?? "Позиция") : picked ? picked.name : kind === "receipts" ? "Добавить товар в приход" : "Добавить товар";
  const subtitle = picked ? `арт. ${picked.article} · ${picked.product_type}` : kind === "receipts" ? "Найдите товар в базе или заполните форму нового" : "Найдите товар или отсканируйте штрихкод";
  const creatingNew = kind === "receipts" && !picked && !editing && onNewProduct;

  return (
    <SidePanel
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      footer={
        creatingNew ? undefined : readOnly ? (
          <>
            <span className="panel-note">Документ проведён — только просмотр</span>
            <Button onClick={onClose}>Закрыть</Button>
          </>
        ) : (
          <>
            {editing && (
              <Button variant="ghost" className="danger-text" onClick={() => onRemove(editing[0].product_id)}>
                Убрать из документа
              </Button>
            )}
            {picked && kind !== "revaluations" && (
              <span className="panel-note">
                Выбрано: <b>{qtyUnit(total, unit, forms)}</b>
              </span>
            )}
            <Button onClick={onClose}>Закрыть</Button>
            <Button variant="primary" disabled={!picked} onClick={apply}>
              {editing ? "Сохранить" : ADD_LABEL[kind]}
            </Button>
          </>
        )
      }
    >
      {!editing && !readOnly && (
        <div className="panel-search">
          <TextField
            label={kind === "receipts" ? "Уже есть в базе?" : "Найдите товар"}
            type="search"
            placeholder={kind === "receipts" ? "Артикул или название" : "Название, артикул или отсканируйте штрихкод"}
            value={query}
            autoFocus
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(null);
            }}
          />
          <span className="line-sub">Отсканируйте товар — окно откроется сразу с нужным размером.</span>
        </div>
      )}
      {error && <Banner kind="error">{error}</Banner>}
      {!picked && !editing && searching && <Skeleton />}
      {!picked && !editing && found !== null && !searching && (
        found.length === 0 ? (
          <EmptyState text={kind === "receipts" ? "В базе не найдено — заполните форму нового товара ниже" : "Ничего не найдено"} />
        ) : (
          <ul className="found" aria-label="Найденные товары">
            {found.map((p) => {
              const inStock = p.skus.reduce((n, s) => n + s.qty, 0);
              const sizes = kind === "receipts" ? p.skus : p.skus.filter((s) => s.qty > 0);
              return (
                <li key={p.product_id} className="found__row">
                  <button type="button" className="found__item" onClick={() => pick(p)}>
                    <span className="found__name">{p.name}</span>
                    <span className="line-sub">
                      арт. {p.article} · {p.product_type} · на складе {inStock}
                    </span>
                  </button>
                  {sizes.length > 0 && (
                    <span className="found__sizes">
                      {sizes.map((s) => (
                        <button
                          key={s.sku_id}
                          type="button"
                          className="size-btn"
                          aria-label={`${p.name}, размер ${s.size_label ?? "без размера"}`}
                          onClick={() => pick(p, s.sku_id)}
                        >
                          {s.size_label ?? "—"}
                        </button>
                      ))}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )
      )}
      {!picked && !editing && kind !== "receipts" && found !== null && found.length > 0 && (
        <span className="line-sub">Нажмите размер — откроется окно {kind === "writeoffs" ? "списания" : "переоценки"} этого размера.</span>
      )}

      {creatingNew && onNewProduct && <NewProductForm env={env} refs={refs} zones={zones} onCancel={onClose} onSubmit={onNewProduct} />}

      {picked && (
        <>
          <div className="picked">
            <span className="found__name">{picked.name}</span>
            <span className="line-sub">
              арт. {picked.article} · {picked.product_type} · {picked.category}
              {picked.material ? ` · ${picked.material}` : ""}
            </span>
            {!editing && (
              <Button variant="ghost" onClick={() => setPicked(null)}>
                Другой товар
              </Button>
            )}
          </div>
          <h3 className="form-h">Размеры и количество</h3>
          <table className="uk-table sizes">
            <caption className="uk-visually-hidden">Размеры и количество</caption>
            <thead>
              <tr>
                <th scope="col">Размер</th>
                <th scope="col">На складе</th>
                <th scope="col">Штрихкод</th>
                {kind !== "revaluations" && <th scope="col">{QTY_HEAD[kind]}</th>}
              </tr>
            </thead>
            <tbody>
              {picked.skus.map((s) => (
                <tr key={s.sku_id}>
                  <td>
                    <b>{s.size_label ?? "без размера"}</b>
                  </td>
                  <td>{s.qty}</td>
                  <td className="line-sub">{s.barcode ?? "—"}</td>
                  {kind !== "revaluations" && (
                    <td>
                      {readOnly ? (
                        qty[s.sku_id] ?? 0
                      ) : (
                        <Stepper label={`Количество, размер ${s.size_label ?? "без размера"}`} value={qty[s.sku_id] ?? 0} onChange={(v) => setQty({ ...qty, [s.sku_id]: v })} />
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>

          {kind === "receipts" && (
            <>
              <h3 className="form-h">Цена и место</h3>
              <div className="form-grid">
                <TextField label="Закупочная цена, за ед." inputMode="decimal" placeholder="0 ₸" value={cost} disabled={readOnly} onChange={(e) => setCost(e.target.value)} />
                <TextField label="Цена продажи" inputMode="decimal" placeholder="0 ₸" value={price} disabled={readOnly} onChange={(e) => setPrice(e.target.value)} />
                <PlaceField places={places.map((l) => l.code)} value={place} disabled={readOnly} onChange={setPlace} />
              </div>
            </>
          )}

          {kind === "revaluations" && (
            <>
              <h3 className="form-h">Новая цена</h3>
              <div className="newprice">
                <span className="line-sub">Сейчас</span>
                <b>{formatMoney(picked.sale_price)}</b>
                <span aria-hidden="true">→</span>
                <input
                  className="uk-input newprice__input"
                  aria-label="Новая цена"
                  placeholder="19 000 или −20 %"
                  value={newPrice}
                  disabled={readOnly}
                  onChange={(e) => setNewPrice(e.target.value)}
                />
                <PriceChange old={picked.sale_price} input={newPrice} />
              </div>
              <h3 className="form-h">Причина</h3>
              <ChoiceChips
                label="Причина переоценки"
                options={refs.reasons.filter((r) => r.operation === "revalue").map((r) => ({ value: r.id, label: r.name }))}
                value={reason ?? header.reason_id}
                onChange={(v) => {
                  setReason(v);
                  onReasonChange(v);
                }}
              />
              <span className="line-sub">Причина одна на документ — меняется у всей переоценки.</span>
            </>
          )}

          {kind === "writeoffs" && (
            <>
              <h3 className="form-h">Причина</h3>
              <ChoiceChips
                label="Причина списания"
                options={refs.reasons.filter((r) => r.operation === "writeoff").map((r) => ({ value: r.id, label: r.name[0].toUpperCase() + r.name.slice(1) }))}
                value={reason}
                onChange={setReason}
              />
              <PhotoField env={env} value={photo} onChange={setPhoto} hint="фото брака" disabled={readOnly} />
              <TextField label="Комментарий" placeholder="что случилось, необязательно" value={comment} maxLength={500} disabled={readOnly} onChange={(e) => setComment(e.target.value)} />
            </>
          )}
        </>
      )}
    </SidePanel>
  );
}

function PriceChange({ old, input }: { old: number; input: string }) {
  const v = priceFromInput(input, old);
  if (v === null || old <= 0) return null;
  const bp = Math.round(((v - old) * 10000) / old);
  return <StatusPill kind={bp < 0 ? "warn" : "ok"}>{`${percentBp(bp)} · ${formatMoney(v)}`}</StatusPill>;
}

/** Место хранения: ввод с подсказками «A2», «D1-4». */
function PlaceField({ places, value, onChange, disabled }: { places: string[]; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <>
      <TextField label="Место" list="place-codes" placeholder="начните вводить: A2" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      <datalist id="place-codes">
        {places.map((p) => (
          <option key={p} value={p} />
        ))}
      </datalist>
    </>
  );
}

/** Одно фото: «+» — выбрать снимок, он уменьшается и загружается на сервер. */
function PhotoField({ env, value, onChange, hint, disabled }: { env: StockEnv; value: string | null; onChange: (id: string | null) => void; hint: string; disabled?: boolean }) {
  const url = usePhoto(env.session, value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="photos">
      {value ? (
        <span className="photo">
          {url ? <img src={url} alt="Фото" /> : <Skeleton />}
          {!disabled && (
            <IconButton label="Убрать фото" onClick={() => onChange(null)}>
              <Icon name="close" size={14} />
            </IconButton>
          )}
        </span>
      ) : (
        !disabled && (
          <button type="button" className="photo photo--add" aria-label="Добавить фото" disabled={busy} onClick={() => input.current?.click()}>
            +
          </button>
        )
      )}
      <span className="line-sub">{busy ? "Загружается…" : hint}</span>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setBusy(true);
          setError(null);
          try {
            const r = await api.uploadFile(env.session, await shrinkPhoto(f));
            onChange(r.id);
          } catch (err) {
            setError(errorText(env, err, "Не удалось загрузить фото"));
          } finally {
            setBusy(false);
          }
        }}
      />
      {error && <Banner kind="error">{error}</Banner>}
    </div>
  );
}

/**
 * «Форма товара» нового товара в приходе (макет Receipt, ТЗ 9.4): фото, товар, единица, характеристики,
 * описание, размеры диапазоном (по умолчанию — из прошлого прихода этого типа), цена и место.
 */
function NewProductForm({
  env,
  refs,
  zones,
  onCancel,
  onSubmit,
}: {
  env: StockEnv;
  refs: References;
  zones: ZoneView[];
  onCancel: () => void;
  onSubmit: (p: Omit<NewProductInput, "version">) => Promise<void>;
}) {
  const [f, setF] = useState({
    name: "",
    article: "",
    category_id: refs.categories[0]?.id ?? "",
    type_name: "",
    gender: "female",
    season: "demi",
    color: "",
    material: "",
    brand: "",
    country: "",
    description: "",
    cost: "",
    price: "",
    place: "",
  });
  const [attrs, setAttrs] = useState<{ name: string; value: string }[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [single, setSingle] = useState(1);
  const [range, setRange] = useState<[string, string]>(["", ""]);
  const [touchedRange, setTouchedRange] = useState(false);
  const [half, setHalf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const forms = useMemo(() => unitForms(refs), [refs]);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  const category = refs.categories.find((c) => c.id === f.category_id);
  const scale = refs.size_scales.find((s) => s.id === category?.size_scale_id);
  const hasHalf = (scale?.values ?? []).some((v) => v.label.includes(","));
  const values = (scale?.values ?? []).filter((v) => half || !v.label.includes(","));
  const fromIdx = values.findIndex((v) => v.id === range[0]);
  const toIdx = values.findIndex((v) => v.id === range[1]);
  const shownSizes = fromIdx >= 0 && toIdx >= fromIdx ? values.slice(fromIdx, toIdx + 1) : [];
  const type = category?.types.find((t) => t.name.toLowerCase() === f.type_name.trim().toLowerCase());
  const unitCode = type?.unit_code ?? category?.unit_code ?? "pcs";
  const unitName = refs.units.find((u) => u.code === unitCode)?.name_short ?? unitCode;
  const places = zones.flatMap((z) => z.locations).filter((l) => !l.disabled);
  const total = scale ? shownSizes.reduce((n, v) => n + (qty[v.id] ?? 0), 0) : single;

  // Диапазон по умолчанию — из прошлого прихода этого типа, иначе пусто (ТЗ 9.4).
  useEffect(() => {
    if (touchedRange || !scale || f.type_name.trim().length < 2) return;
    const t = window.setTimeout(() => {
      api
        .sizeRange(env.session, f.category_id, f.type_name.trim())
        .then((r) => {
          if (r && !touchedRange) {
            setRange([r.from_id, r.to_id]);
            const labels = scale.values.filter((v) => v.id === r.from_id || v.id === r.to_id).map((v) => v.label);
            if (labels.some((l) => l.includes(","))) setHalf(true);
          }
        })
        .catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(t);
  }, [env.session, f.category_id, f.type_name, scale, touchedRange]);

  const submit = async () => {
    setError(null);
    const cost = parseMoney(f.cost);
    const price = parseMoney(f.price);
    if (!f.name.trim() || !f.article.trim() || !f.type_name.trim()) {
      setError("Заполните название, артикул и тип");
      return;
    }
    if (!cost || cost <= 0 || price === null) {
      setError("Введите закупочную цену и цену продажи");
      return;
    }
    const location = f.place.trim() ? places.find((l) => l.code.toLowerCase() === f.place.trim().toLowerCase()) : undefined;
    if (f.place.trim() && !location) {
      setError(`Места «${f.place.trim()}» нет. Выберите из списка`);
      return;
    }
    const sizes = scale
      ? shownSizes.filter((v) => (qty[v.id] ?? 0) > 0).map((v) => ({ size_value_id: v.id, qty: qty[v.id] ?? 0, factory_barcode: null, ntin: null, gtin: null }))
      : [{ size_value_id: null, qty: single, factory_barcode: null, ntin: null, gtin: null }];
    if (sizes.length === 0 || sizes.some((s) => s.qty <= 0)) {
      setError("Укажите количество хотя бы по одному размеру");
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        name: f.name,
        article: f.article,
        category_id: f.category_id,
        type_name: f.type_name,
        gender: f.gender,
        season: f.season,
        color: f.color || null,
        material: f.material || null,
        brand: f.brand || null,
        country: f.country || null,
        description: f.description || null,
        attributes: attrs.filter((a) => a.name.trim() && a.value.trim()),
        photo_file_ids: photos,
        unit_cost: cost,
        sale_price: price,
        location_id: location?.id ?? null,
        sizes,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось добавить товар");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="newprod">
      <h3 className="form-h">Фото</h3>
      <div className="photos">
        {photos.map((id) => (
          <PhotoThumb key={id} env={env} id={id} onRemove={() => setPhotos(photos.filter((p) => p !== id))} />
        ))}
        {photos.length < 4 && (
          <PhotoField
            env={env}
            value={null}
            hint={photos.length === 0 ? "до 4 фото, первое — главное" : ""}
            onChange={(id) => id && setPhotos([...photos, id])}
          />
        )}
      </div>

      <h3 className="form-h">Товар</h3>
      <div className="form-grid">
        <TextField label="Название *" placeholder="например, Ботильоны замша" value={f.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} />
        <TextField label="Артикул *" placeholder="как у поставщика" value={f.article} maxLength={40} onChange={(e) => set({ article: e.target.value })} />
        <Select
          label="Категория *"
          value={f.category_id}
          onChange={(e) => {
            set({ category_id: e.target.value });
            setQty({});
            setRange(["", ""]);
            setTouchedRange(false);
          }}
        >
          {refs.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <TextField label="Тип *" list="product-types" placeholder="ботильоны, платья…" value={f.type_name} maxLength={60} onChange={(e) => set({ type_name: e.target.value })} />
        <datalist id="product-types">
          {(category?.types ?? []).map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        <div className="uk-field">
          <span className="uk-field__label">Единица</span>
          <span className="unit-text">{unitName}</span>
          <span className="uk-field__hint">Подставляется по типу или категории. Менять может владелец</span>
        </div>
        <Select label="Пол *" value={f.gender} onChange={(e) => set({ gender: e.target.value })}>
          {GENDERS.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Select>
        <Select label="Сезон *" value={f.season} onChange={(e) => set({ season: e.target.value })}>
          {SEASONS.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </Select>
      </div>

      <h3 className="form-h">Характеристики</h3>
      <div className="form-grid">
        <TextField label="Цвет" placeholder="например, чёрный" value={f.color} onChange={(e) => set({ color: e.target.value })} />
        <TextField label="Материал" placeholder="например, натуральная кожа" value={f.material} onChange={(e) => set({ material: e.target.value })} />
        <TextField label="Бренд" value={f.brand} onChange={(e) => set({ brand: e.target.value })} />
        <TextField label="Страна" placeholder="можно оставить пустым" value={f.country} onChange={(e) => set({ country: e.target.value })} />
      </div>
      {attrs.map((a, i) => (
        <div key={i} className="attr-row">
          <input
            className="uk-input"
            aria-label="Название характеристики"
            placeholder="название"
            value={a.name}
            onChange={(e) => setAttrs(attrs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
          />
          <input
            className="uk-input"
            aria-label="Значение"
            placeholder="значение"
            value={a.value}
            onChange={(e) => setAttrs(attrs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
          />
          <IconButton label="Убрать характеристику" onClick={() => setAttrs(attrs.filter((_, j) => j !== i))}>
            <Icon name="close" size={16} />
          </IconButton>
        </div>
      ))}
      <Button variant="ghost" onClick={() => setAttrs([...attrs, { name: "", value: "" }])}>
        + Добавить характеристику
      </Button>

      <h3 className="form-h">Описание</h3>
      <textarea
        className="uk-input textarea"
        aria-label="Описание"
        placeholder="например: маломерит на полразмера; уход — сухой щёткой"
        value={f.description}
        maxLength={4000}
        onChange={(e) => set({ description: e.target.value })}
      />

      <h3 className="form-h">Размеры и количество</h3>
      {scale ? (
        <>
          <div className="range-row">
            <span className="uk-field__label">Размеры *</span>
            <Select
              label="от"
              value={range[0]}
              onChange={(e) => {
                setTouchedRange(true);
                const i = values.findIndex((v) => v.id === e.target.value);
                setRange([e.target.value, toIdx >= i ? range[1] : e.target.value]);
              }}
            >
              <option value="">—</option>
              {values.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </Select>
            <Select
              label="до"
              value={range[1]}
              onChange={(e) => {
                setTouchedRange(true);
                const i = values.findIndex((v) => v.id === e.target.value);
                setRange([fromIdx >= 0 && fromIdx <= i ? range[0] : e.target.value, e.target.value]);
              }}
            >
              <option value="">—</option>
              {values.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </Select>
            {hasHalf && (
              <label className="uk-menu__check">
                <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} />
                полуразмеры
              </label>
            )}
          </div>
          {shownSizes.length > 0 && (
            <table className="uk-table sizes">
              <caption className="uk-visually-hidden">Размеры нового товара</caption>
              <thead>
                <tr>
                  <th scope="col">Размер</th>
                  <th scope="col">На складе</th>
                  <th scope="col">Штрихкод</th>
                  <th scope="col">Пришло</th>
                </tr>
              </thead>
              <tbody>
                {shownSizes.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <b>{v.label}</b>
                    </td>
                    <td>0</td>
                    <td className="line-sub">новый</td>
                    <td>
                      <Stepper label={`Количество, размер ${v.label}`} value={qty[v.id] ?? 0} onChange={(n) => setQty({ ...qty, [v.id]: n })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : (
        <div className="range-row">
          <span className="line-sub">Без размера — одна строка, только количество</span>
          <Stepper label="Количество" value={single} min={1} onChange={setSingle} />
        </div>
      )}

      <h3 className="form-h">Цена и место</h3>
      <div className="form-grid">
        <TextField label="Закупочная цена, за ед. *" inputMode="decimal" placeholder="0 ₸" value={f.cost} onChange={(e) => set({ cost: e.target.value })} />
        <TextField label="Цена продажи *" inputMode="decimal" placeholder="0 ₸" value={f.price} onChange={(e) => set({ price: e.target.value })} />
        <PlaceField places={places.map((l) => l.code)} value={f.place} onChange={(v) => set({ place: v })} />
      </div>
      {error && <Banner kind="error">{error}</Banner>}
      <div className="panel-actions">
        <span className="panel-note">
          Выбрано: <b>{qtyUnit(total, unitCode, forms)}</b>
        </span>
        <Button onClick={onCancel}>Закрыть</Button>
        <Button variant="primary" disabled={busy} onClick={() => void submit()}>
          Добавить в приход
        </Button>
      </div>
    </div>
  );
}

function PhotoThumb({ env, id, onRemove }: { env: StockEnv; id: string; onRemove: () => void }) {
  const url = usePhoto(env.session, id);
  return (
    <span className="photo">
      {url ? <img src={url} alt="Фото товара" /> : <Skeleton />}
      <IconButton label="Убрать фото" onClick={onRemove}>
        <Icon name="close" size={14} />
      </IconButton>
    </span>
  );
}
