import { useEffect, useMemo, useState } from "react";
import { Banner, Button, EmptyState, Select, SidePanel, Skeleton, SuggestInput, TextField, formatMoney, parseMoney, useScanner } from "@retail/ui-kit";
import { api, type DocKind, type NewProductInput, type References, type StockProduct, type ZoneView } from "../../api/client";
import { errorText, type StockEnv } from "./env";
import { GENDERS, SEASONS } from "./kinds";
import type { LineDraft } from "./pages/DocPage";

export type AddedLine = Omit<LineDraft, "key" | "amount">;

/**
 * «+ Добавить товар» (макет Receipt, боковая панель; ТЗ 9.4): поиск «Уже есть в базе?» по названию, артикулу
 * или скану штрихкода; размеры с остатком. В приходе — ещё «Новый товар» (форма товара).
 */
export function AddPanel({
  env,
  kind,
  refs,
  zones,
  onClose,
  onAdd,
  onNewProduct,
}: {
  env: StockEnv;
  kind: DocKind;
  refs: References;
  zones: ZoneView[];
  onClose: () => void;
  onAdd: (lines: AddedLine[]) => void;
  onNewProduct?: (p: Omit<NewProductInput, "version">) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<StockProduct[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<StockProduct | null>(null);
  const [creating, setCreating] = useState(false);

  const search = async (q: string) => {
    if (q.trim().length < 2) {
      setFound(null);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const r = await api.searchProducts(env.session, q.trim());
      setFound(r);
      if (r.length === 1 && /^\d{8,14}$/.test(q.trim())) setPicked(r[0]);
    } catch (e) {
      const t = errorText(env, e, "Не удалось найти товар");
      if (t) setError(t);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    const t = window.setTimeout(() => void search(query), 350);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  // Скан штрихкода в панели — сразу этот товар.
  useScanner((code) => {
    setQuery(code);
    void search(code);
  });

  const title = creating ? "Новый товар" : picked ? picked.name : "Добавить товар";
  const subtitle = picked ? `арт. ${picked.article} · ${picked.product_type}` : "Найдите товар или отсканируйте штрихкод";

  return (
    <SidePanel title={title} subtitle={creating ? "Товар появится в продаже после проведения прихода" : subtitle} onClose={onClose}>
      {creating && onNewProduct ? (
        <NewProductForm refs={refs} zones={zones} onCancel={() => setCreating(false)} onSubmit={onNewProduct} />
      ) : picked ? (
        <PickedProduct kind={kind} product={picked} refs={refs} zones={zones} onBack={() => setPicked(null)} onAdd={onAdd} />
      ) : (
        <>
          <TextField
            label="Уже есть в базе?"
            type="search"
            placeholder="Артикул, название или штрихкод"
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
          />
          {error && <Banner kind="error">{error}</Banner>}
          {searching ? (
            <Skeleton />
          ) : found === null ? null : found.length === 0 ? (
            <EmptyState text="Ничего не найдено" />
          ) : (
            <ul className="found" aria-label="Найденные товары">
              {found.map((p) => (
                <li key={p.product_id}>
                  <button type="button" className="found__item" onClick={() => setPicked(p)}>
                    <span className="found__name">{p.name}</span>
                    <span className="line-sub">
                      арт. {p.article} · на складе {p.skus.reduce((n, s) => n + s.qty, 0)} · {formatMoney(p.sale_price)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {onNewProduct && (
            <Button variant="secondary" onClick={() => setCreating(true)}>
              Новый товар — заполнить форму
            </Button>
          )}
        </>
      )}
    </SidePanel>
  );
}

/** Найденный товар: размеры с остатком и что добавить по виду документа. */
function PickedProduct({
  kind,
  product,
  refs,
  zones,
  onBack,
  onAdd,
}: {
  kind: DocKind;
  product: StockProduct;
  refs: References;
  zones: ZoneView[];
  onBack: () => void;
  onAdd: (lines: AddedLine[]) => void;
}) {
  const [qty, setQty] = useState<Record<string, number>>({});
  const [cost, setCost] = useState("");
  const [price, setPrice] = useState(String(Math.round(product.sale_price / 100)));
  const [place, setPlace] = useState("");
  const [reason, setReason] = useState("");
  const [percent, setPercent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasons = refs.reasons.filter((r) => r.operation === "writeoff");
  const places = zones.flatMap((z) => z.locations).filter((l) => !l.disabled);

  const total = Object.values(qty).reduce((a, b) => a + b, 0);

  const base = (skuId: string, sizeLabel: string | null): AddedLine => ({
    sku_id: skuId,
    product_id: product.product_id,
    name: product.name,
    article: product.article,
    size_label: sizeLabel,
    qty: 0,
    unit_cost: null,
    sale_price: null,
    new_price: null,
    location_id: null,
    reason_id: null,
    reason_text: null,
    comment: null,
  });

  const submit = () => {
    setError(null);
    if (kind === "revaluations") {
      const pct = percent.trim() ? Number(percent.replace(",", ".")) : null;
      const v = pct !== null && Number.isFinite(pct) ? null : parseMoney(price);
      if (pct === null && v === null) {
        setError("Введите новую цену или процент");
        return;
      }
      // Процент — способ ввести цену (ТЗ 9.4): новая цена округляется до целого тенге (шаг KZ).
      const newPrice = v ?? Math.round((product.sale_price * (100 + (pct ?? 0))) / 100 / 100) * 100;
      onAdd(product.skus.map((s) => ({ ...base(s.sku_id, s.size_label), new_price: newPrice })));
      return;
    }
    const picked = product.skus.filter((s) => (qty[s.sku_id] ?? 0) > 0);
    if (picked.length === 0) {
      setError("Укажите количество хотя бы по одному размеру");
      return;
    }
    if (kind === "writeoffs") {
      if (!reason) {
        setError("Выберите причину списания");
        return;
      }
      const over = picked.find((s) => (qty[s.sku_id] ?? 0) > s.qty);
      if (over) {
        setError(`Размер ${over.size_label ?? ""}: на складе ${over.qty}`);
        return;
      }
      onAdd(picked.map((s) => ({ ...base(s.sku_id, s.size_label), qty: qty[s.sku_id] ?? 0, reason_id: reason })));
      return;
    }
    const c = parseMoney(cost);
    const p = parseMoney(price);
    if (cost.trim() && (c === null || c <= 0)) {
      setError("Закупочная цена — больше нуля или пусто");
      return;
    }
    if (p === null) {
      setError("Введите цену продажи");
      return;
    }
    onAdd(
      picked.map((s) => ({
        ...base(s.sku_id, s.size_label),
        qty: qty[s.sku_id] ?? 0,
        unit_cost: c,
        sale_price: p,
        location_id: place || null,
      })),
    );
  };

  return (
    <>
      <Button variant="ghost" onClick={onBack}>
        ‹ Другой товар
      </Button>
      <p className="line-sub">
        {product.category} · цена {formatMoney(product.sale_price)}
        {product.location_code ? ` · место ${product.location_code}` : ""}
      </p>
      {kind !== "revaluations" && (
        <table className="uk-table sizes">
          <caption className="uk-visually-hidden">Размеры и количество</caption>
          <thead>
            <tr>
              <th scope="col">Размер</th>
              <th scope="col" data-align="right">
                На складе
              </th>
              <th scope="col">Штрихкод</th>
              <th scope="col" data-align="center">
                {kind === "writeoffs" ? "Списать" : "Пришло"}
              </th>
            </tr>
          </thead>
          <tbody>
            {product.skus.map((s) => (
              <tr key={s.sku_id}>
                <td>{s.size_label ?? "без размера"}</td>
                <td data-align="right">{s.qty}</td>
                <td className="line-sub">{s.barcode ?? "—"}</td>
                <td data-align="center">
                  <Stepper
                    label={`Количество, размер ${s.size_label ?? ""}`}
                    value={qty[s.sku_id] ?? 0}
                    onChange={(v) => setQty({ ...qty, [s.sku_id]: v })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {kind === "receipts" && (
        <div className="form-grid">
          <TextField label="Закупочная цена, за ед., ₸" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
          <TextField label="Цена продажи, ₸" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          <Select label="Место" value={place} onChange={(e) => setPlace(e.target.value)}>
            <option value="">Как у товара</option>
            {places.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code}
              </option>
            ))}
          </Select>
        </div>
      )}
      {kind === "writeoffs" && (
        <Select label="Причина" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">Выберите причину</option>
          {reasons.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      )}
      {kind === "revaluations" && (
        <div className="form-grid">
          <TextField label="Новая цена, ₸" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          <TextField label="или изменить на, %" inputMode="decimal" placeholder="например, −20" value={percent} onChange={(e) => setPercent(e.target.value)} />
        </div>
      )}
      {error && <Banner kind="error">{error}</Banner>}
      <div className="panel-actions">
        {kind !== "revaluations" && <span className="line-sub">Выбрано: {total}</span>}
        <Button variant="primary" onClick={submit}>
          Добавить в документ
        </Button>
      </div>
    </>
  );
}

/** Форма нового товара в приходе (ТЗ 9.4): размеры — диапазоном из шкалы категории. */
function NewProductForm({
  refs,
  zones,
  onCancel,
  onSubmit,
}: {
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
  const [qty, setQty] = useState<Record<string, number>>({});
  const [single, setSingle] = useState(1);
  const [range, setRange] = useState<[number, number]>([0, -1]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const category = refs.categories.find((c) => c.id === f.category_id);
  const scale = refs.size_scales.find((s) => s.id === category?.size_scale_id);
  const values = useMemo(() => scale?.values ?? [], [scale]);
  const shownSizes = range[1] >= range[0] ? values.slice(range[0], range[1] + 1) : [];
  const places = zones.flatMap((z) => z.locations).filter((l) => !l.disabled);
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });

  const submit = async () => {
    setError(null);
    const cost = parseMoney(f.cost);
    const price = parseMoney(f.price);
    if (!f.name.trim() || !f.article.trim() || !f.type_name.trim()) {
      setError("Заполните название, артикул и тип");
      return;
    }
    if (f.cost.trim() && (cost === null || cost <= 0)) {
      setError("Закупочная цена — больше нуля или пусто");
      return;
    }
    if (price === null) {
      setError("Введите цену продажи");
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
        attributes: [],
        photo_file_ids: [],
        unit_cost: cost,
        sale_price: price,
        location_id: f.place || null,
        sizes,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось добавить товар");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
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
            setRange([0, -1]);
          }}
        >
          {refs.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <div className="uk-field">
          <label className="uk-field__label" htmlFor="product-type">
            Тип *
          </label>
          <SuggestInput
            id="product-type"
            className="uk-input"
            placeholder="начните вводить: ботильоны, платья…"
            value={f.type_name}
            maxLength={60}
            options={(category?.types ?? []).map((t) => t.name)}
            onChange={(v) => set({ type_name: v })}
          />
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
      <TextField label="Описание" placeholder="например: маломерит на полразмера" value={f.description} maxLength={4000} onChange={(e) => set({ description: e.target.value })} />
      <h3 className="form-h">Размеры и количество</h3>
      {scale ? (
        <>
          <div className="form-grid">
            <Select label="Размеры от" value={range[0]} onChange={(e) => setRange([Number(e.target.value), Math.max(Number(e.target.value), range[1])])}>
              {values.map((v, i) => (
                <option key={v.id} value={i}>
                  {v.label}
                </option>
              ))}
            </Select>
            <Select label="до" value={range[1] < 0 ? "" : range[1]} onChange={(e) => setRange([Math.min(range[0], Number(e.target.value)), Number(e.target.value)])}>
              <option value="">—</option>
              {values.map((v, i) => (
                <option key={v.id} value={i}>
                  {v.label}
                </option>
              ))}
            </Select>
          </div>
          {shownSizes.length > 0 && (
            <table className="uk-table sizes">
              <caption className="uk-visually-hidden">Размеры нового товара</caption>
              <thead>
                <tr>
                  <th scope="col">Размер</th>
                  <th scope="col" data-align="center">
                    Пришло
                  </th>
                </tr>
              </thead>
              <tbody>
                {shownSizes.map((v) => (
                  <tr key={v.id}>
                    <td>{v.label}</td>
                    <td data-align="center">
                      <Stepper label={`Количество, размер ${v.label}`} value={qty[v.id] ?? 0} onChange={(n) => setQty({ ...qty, [v.id]: n })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : (
        <div className="form-grid">
          <span className="line-sub">Без размера — одна строка, только количество</span>
          <Stepper label="Количество" value={single} onChange={setSingle} />
        </div>
      )}
      <h3 className="form-h">Цена и место</h3>
      <div className="form-grid">
        <TextField label="Закупочная цена, за ед., ₸ *" inputMode="decimal" value={f.cost} onChange={(e) => set({ cost: e.target.value })} />
        <TextField label="Цена продажи, ₸ *" inputMode="decimal" value={f.price} onChange={(e) => set({ price: e.target.value })} />
        <Select label="Место" value={f.place} onChange={(e) => set({ place: e.target.value })}>
          <option value="">Не указано</option>
          {places.map((l) => (
            <option key={l.id} value={l.id}>
              {l.code}
            </option>
          ))}
        </Select>
      </div>
      {error && <Banner kind="error">{error}</Banner>}
      <div className="panel-actions">
        <Button onClick={onCancel}>Назад к поиску</Button>
        <Button variant="primary" disabled={busy} onClick={() => void submit()}>
          Добавить в приход
        </Button>
      </div>
    </>
  );
}

/** Количество кнопками − / + (макет: размеры и количество). */
export function Stepper({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <span className="stepper" role="group" aria-label={label}>
      <button type="button" className="stepper__btn" aria-label="Меньше" disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))}>
        −
      </button>
      <input
        className="stepper__value stepper__input uk-num"
        type="text"
        inputMode="numeric"
        aria-label={`${label}: количество`}
        value={String(value)}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onChange(Math.min(9999, Number(e.target.value.replace(/\D/g, "").slice(0, 5) || "0")))}
      />
      <button type="button" className="stepper__btn" aria-label="Больше" onClick={() => onChange(value + 1)}>
        +
      </button>
    </span>
  );
}
