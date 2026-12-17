import { useEffect, useId, useMemo, useState } from "react";
import { ConfirmDialog, MoneyInput, PanelRow, PanelSection, PhotoPicker, SidePanel, SuggestInput, formatMoney, moneyRules, numberError, numberField, parseMoneyField, plural, useNumbers, type ConfirmBy } from "@retail/ui-kit";
import { api, type ProductScreen, type References, type Suggestions, type ZoneView } from "../../../api/client";
import { can, errorText, type StockEnv } from "../env";
import { GENDERS, SEASONS } from "../kinds";
import { compress, usePhotos } from "../receipt/photos";

/**
 * Панель «Изменить товар» (макет Product 05-edit, ADR-0027): фото, данные, характеристики, описание, размеры «от —
 * до» (новый размер получает штрихкод сам, убрать — только без движений), цена продажи (с PIN или бейджем), место.
 * Количество здесь не меняется — только документами. «Показывать в интернет-магазине» — с этапом 2.
 */

interface Row {
  key: string;
  label: string;
  sku_id: string | null;
  size_value_id: string | null;
  barcode: string | null;
  qty: number;
  /** Вне диапазона, но с движениями — остаётся. */
  kept: boolean;
}

export function ProductEdit({
  env,
  refs,
  data,
  onSaved,
  onClose,
}: {
  env: StockEnv;
  refs: References;
  data: ProductScreen;
  onSaved: (d: ProductScreen, priceChanged: boolean) => void;
  onClose: () => void;
}) {
  const ids = useId();
  const c = data.card;
  const session = env.session;
  const [card, setCard] = useState({
    name: c.name,
    article: c.article,
    category_id: c.category_id,
    type_name: c.product_type,
    unit_code: c.unit_code,
    gender: c.gender,
    season: c.season,
    color: c.color ?? "",
    material: c.material ?? "",
    brand: c.brand ?? "",
    country: c.country ?? "",
    attributes: c.attributes,
    description: c.description ?? "",
  });
  const [photoIds, setPhotoIds] = useState<string[]>(c.photo_ids);
  const [uploading, setUploading] = useState(false);
  const [price, setPrice] = useState(numberField(c.sale_price / 100));
  const [place, setPlace] = useState(c.location_code ?? "");
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const photos = usePhotos(session, photoIds);
  const owner = can(env, "stock.unpost");

  useEffect(() => {
    let live = true;
    void Promise.all([api.locations(session), api.suggestions(session)])
      .then(([z, s]) => {
        if (!live) return;
        setZones(z);
        setSuggestions(s);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session]);

  const category = refs.categories.find((x) => x.id === card.category_id);
  const scale = refs.size_scales.find((s) => s.id === category?.size_scale_id);
  const existing = data.sizes;
  const labels = existing.map((s) => s.label ?? "");
  const [range, setRange] = useState(() => {
    const inScale = scale ? scale.values.filter((v) => labels.includes(v.label)) : [];
    return { from: inScale[0]?.id ?? "", to: inScale[inScale.length - 1]?.id ?? "", half: labels.some((l) => l.includes(",")) };
  });
  const scaleValues = useMemo(() => (scale ? scale.values.filter((v) => range.half || !v.label.includes(",")) : []), [scale, range.half]);

  // Размеры: в диапазоне — имеющиеся и новые; вне диапазона без движений — убираются, с движениями — остаются.
  const rows: Row[] = useMemo(() => {
    if (!scale) return existing.map((s) => ({ key: s.sku_id, label: s.label ?? "—", sku_id: s.sku_id, size_value_id: s.size_value_id, barcode: s.barcode, qty: s.qty, kept: false }));
    const i = scaleValues.findIndex((v) => v.id === range.from);
    const j = scaleValues.findIndex((v) => v.id === range.to);
    const inRange = i >= 0 && j >= i ? scaleValues.slice(i, j + 1) : [];
    const all = scale.values.filter((v) => inRange.some((x) => x.id === v.id) || existing.some((s) => s.size_value_id === v.id && !s.removable));
    return all.map((v) => {
      const s = existing.find((x) => x.size_value_id === v.id);
      return {
        key: v.id,
        label: v.label,
        sku_id: s?.sku_id ?? null,
        size_value_id: v.id,
        barcode: s?.barcode ?? null,
        qty: s?.qty ?? 0,
        kept: Boolean(s) && !inRange.some((x) => x.id === v.id),
      };
    });
  }, [scale, scaleValues, range.from, range.to, existing]);
  const addSizes = rows.filter((r) => !r.sku_id && r.size_value_id).map((r) => r.size_value_id as string);
  const removeSkus = existing.filter((s) => s.removable && !rows.some((r) => r.sku_id === s.sku_id)).map((s) => s.sku_id);

  const unitOf = (code: string) => refs.units.find((u) => u.code === code);
  const unit = unitOf(card.unit_code);
  const forms = (unit?.plural_forms.length === 3 ? unit.plural_forms : ["шт", "шт", "шт"]) as [string, string, string];
  const locations = zones.flatMap((z) => z.locations.filter((l) => !l.disabled));
  const placeId = (code: string) => locations.find((l) => l.code.toLowerCase() === code.trim().toLowerCase())?.id ?? null;
  const mr = moneyRules(useNumbers());
  const priceT = parseMoneyField(price, mr);
  const priceChanged = priceT !== null && priceT !== c.sale_price;
  const seeCost = can(env, "stock.products.view_cost");
  const set = (p: Partial<typeof card>) => setCard((x) => ({ ...x, ...p }));

  const addPhoto = async (f: File) => {
    setUploading(true);
    setError(null);
    try {
      const ref = await api.uploadFile(session, await compress(f));
      setPhotoIds((p) => [...p, ref.id]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Фото не загрузилось");
    } finally {
      setUploading(false);
    }
  };

  const check = (): string | null => {
    if (!card.name.trim()) return "Введите название";
    if (!card.article.trim()) return "Введите артикул";
    if (numberError(price, mr)) return `Цена продажи: ${numberError(price, mr)?.toLowerCase()}`;
    if (priceT === null) return "Введите цену продажи";
    if (place.trim() && locations.length && !placeId(place)) return `Места «${place.trim()}» нет. Выберите из списка`;
    if (rows.length === 0) return "Выберите размеры «от — до»";
    return null;
  };

  const save = async (by: ConfirmBy | null) => {
    const bad = check();
    if (bad) {
      setError(bad);
      throw new Error(bad);
    }
    setBusy(true);
    setError(null);
    try {
      const d = await api.editProduct(session, c.id, {
        version: c.version,
        name: card.name.trim(),
        article: card.article.trim(),
        category_id: card.category_id,
        type_name: card.type_name.trim(),
        unit_code: card.unit_code !== c.unit_code ? card.unit_code : null,
        gender: card.gender,
        season: card.season,
        color: card.color.trim() || null,
        material: card.material.trim() || null,
        brand: card.brand.trim() || null,
        country: card.country.trim() || null,
        attributes: card.attributes.filter((a) => a.name.trim() && a.value.trim()),
        description: card.description.trim() || null,
        photo_file_ids: photoIds,
        add_sizes: addSizes,
        remove_skus: removeSkus,
        sale_price: priceT ?? c.sale_price,
        location_id: place.trim() ? placeId(place) : null,
        confirmation: by ? (by.by === "pin" ? { by: "pin", pin: by.pin, user_id: by.user_id } : { by: "badge", code: by.code }) : null,
      });
      onSaved(d, priceChanged);
    } catch (e) {
      const t = errorText(env, e, "Не удалось сохранить товар");
      if (t) setError(t);
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    const bad = check();
    if (bad) return setError(bad);
    // Новая цена — с подтверждением PIN или бейджем, как проведение переоценки (ADR-0027 п. 1).
    if (priceChanged) setConfirm(true);
    else void save(null).catch(() => undefined);
  };

  /** Подсказки полей (SuggestInput вместо datalist — замечание 11). */
  const lists: Record<string, string[]> = {
    [`${ids}-types`]: category?.types.map((t) => t.name) ?? [],
    [`${ids}-colors`]: suggestions?.colors ?? [],
    [`${ids}-materials`]: suggestions?.materials ?? [],
    [`${ids}-brands`]: suggestions?.brands ?? [],
    [`${ids}-countries`]: suggestions?.countries ?? [],
    [`${ids}-attrs`]: suggestions?.attribute_names ?? [],
    [`${ids}-places`]: locations.map((l) => l.code),
  };
  const text = (label: string, value: string, onChange: (v: string) => void, opts: { required?: boolean; list?: string } = {}) => (
    <PanelRow label={label} required={opts.required}>
      {(id) => (opts.list ? <SuggestInput id={id} value={value} options={lists[opts.list] ?? []} onChange={onChange} /> : <input id={id} type="text" value={value} onChange={(e) => onChange(e.target.value)} />)}
    </PanelRow>
  );
  const choice = (label: string, value: string, options: [string, string][], onChange: (v: string) => void) => (
    <PanelRow label={label}>
      {(id) => (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">не указан</option>
          {options.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      )}
    </PanelRow>
  );
  const batches = data.batches.map((b) => `приход № ${b.number} — ${b.cost_known ? formatMoney(b.unit_cost) : "закупка не указана"} × ${b.qty} ${plural(b.qty, forms)}`).join(", ");

  return (
    <SidePanel
      title="Изменить товар"
      subtitle={`${c.name} · арт. ${c.article} · карточка товара`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="uk-btn48 uk-btn48--grey" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="uk-btn48 uk-btn48--primary" disabled={busy} onClick={submit}>
            Сохранить
          </button>
        </>
      }
    >
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      <PanelSection title="Фото">
        <PhotoPicker
          urls={photos}
          busy={uploading}
          onAdd={(f) => void addPhoto(f)}
          onRemove={(i) => setPhotoIds((p) => p.filter((_, k) => k !== i))}
          onMove={(from, to) =>
            setPhotoIds((p) => {
              const next = [...p];
              const [x] = next.splice(from, 1);
              next.splice(to, 0, x);
              return next;
            })
          }
        />
        <span className="uk-sp__note">Первое фото — главное: оно в списке товаров и в чеке. Перетащите, чтобы поменять порядок.</span>
      </PanelSection>
      <PanelSection title="Товар">
        {text("Название", card.name, (v) => set({ name: v }), { required: true })}
        {text("Артикул", card.article, (v) => set({ article: v }), { required: true })}
        <PanelRow label="Категория" required>
          {(id) => (
            <select id={id} value={card.category_id} onChange={(e) => set({ category_id: e.target.value })}>
              {refs.categories.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          )}
        </PanelRow>
        {text("Тип", card.type_name, (v) => set({ type_name: v }), { list: `${ids}-types` })}
        {owner ? (
          <>
            <PanelRow label="Единица">
              {(id) => (
                <select id={id} value={card.unit_code} onChange={(e) => set({ unit_code: e.target.value })}>
                  {refs.units.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.name_short}
                    </option>
                  ))}
                </select>
              )}
            </PanelRow>
            {/* Подсказка из макета Product 05-edit — и у владельца (замечание заказчика к PR #33). */}
            <span className="uk-sp__note prod-unit-hint">Подставляется по типу или категории. Менять может владелец</span>
          </>
        ) : (
          <div className="uk-sp__row">
            <span className="uk-sp__label">Единица</span>
            <span className="uk-sp__value">
              <b>
                {unit?.name_short ?? card.unit_code} — по категории «{category?.name ?? ""}»
              </b>
              <span>Подставляется по типу или категории. Менять может владелец</span>
            </span>
          </div>
        )}
        {choice("Пол", card.gender, GENDERS, (v) => set({ gender: v }))}
        {choice("Сезон", card.season, SEASONS, (v) => set({ season: v }))}
      </PanelSection>
      <PanelSection title="Характеристики">
        {text("Цвет", card.color, (v) => set({ color: v }), { list: `${ids}-colors` })}
        {text("Материал", card.material, (v) => set({ material: v }), { list: `${ids}-materials` })}
        {text("Бренд", card.brand, (v) => set({ brand: v }), { list: `${ids}-brands` })}
        {text("Страна", card.country, (v) => set({ country: v }), { list: `${ids}-countries` })}
        {card.attributes.map((a, i) => (
          <div key={i} className="uk-sp__charrow">
            <SuggestInput aria-label="Название характеристики" options={lists[`${ids}-attrs`]} value={a.name} onChange={(v) => set({ attributes: card.attributes.map((x, k) => (k === i ? { ...x, name: v } : x)) })} />
            <input type="text" aria-label="Значение" value={a.value} onChange={(e) => set({ attributes: card.attributes.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })} />
            <button type="button" className="uk-rowx" aria-label="Убрать характеристику" onClick={() => set({ attributes: card.attributes.filter((_, k) => k !== i) })}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="uk-sp__addchar" onClick={() => set({ attributes: [...card.attributes, { name: "", value: "" }] })}>
          + Добавить характеристику
        </button>
        <span className="uk-sp__note">Название своей характеристики подсказывается по первым буквам из уже использованных.</span>
      </PanelSection>
      <PanelSection title="Описание">
        <textarea className="uk-sp__textarea" rows={3} aria-label="Описание" maxLength={4000} value={card.description} onChange={(e) => set({ description: e.target.value })} />
      </PanelSection>
      <PanelSection title="Размеры">
        {scale && (
          <div className="uk-sp__row">
            <span className="uk-sp__label">
              Размеры<span className="uk-sp__req" aria-hidden="true">*</span>
            </span>
            <div className="uk-sp__range">
              <label>
                от
                <select aria-label="Размеры от" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })}>
                  {scaleValues.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                до
                <select aria-label="Размеры до" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })}>
                  {scaleValues.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>
              {scale.values.some((v) => v.label.includes(",")) && (
                <label>
                  <input type="checkbox" checked={range.half} onChange={(e) => setRange({ ...range, half: e.target.checked })} />
                  полуразмеры
                </label>
              )}
            </div>
          </div>
        )}
        <div className="uk-szt-wrap">
          <table className="uk-szt">
            <caption className="uk-visually-hidden">Размеры товара</caption>
            <thead>
              <tr>
                <th scope="col">Размер</th>
                <th scope="col">Штрихкод</th>
                <th scope="col">На складе</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="uk-szt__size">{r.label}</td>
                  <td className="uk-szt__code">{r.barcode ?? <span className="prod-muted">создастся сам</span>}</td>
                  <td>
                    {r.qty} {plural(r.qty, forms)}
                    {r.kept && <span className="prod-kept"> · не убрать: по размеру уже были приходы или продажи</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <span className="uk-sp__note">Количество здесь не меняется — только приходом, списанием, продажей или инвентаризацией. Новый размер получит штрихкод сам.</span>
      </PanelSection>
      <PanelSection title="Цена и место">
        <PanelRow label="Цена продажи">
          {(id) => <MoneyInput id={id} value={price} onChange={setPrice} />}
        </PanelRow>
        {seeCost && (data.last_cost !== null || data.cost_unknown) && (
          <div className="uk-sp__row">
            <span className="uk-sp__label">Закупочная цена, последняя</span>
            <span className="uk-sp__value">
              <b>{data.last_cost !== null ? formatMoney(data.last_cost) : "закупка не указана"}</b>
              {data.avg_cost !== null && <span>Средняя себестоимость остатка: {formatMoney(data.avg_cost)}</span>}
              <span>Берётся из приходов, по партиям: {batches}. Ошибка в закупочной цене — исправьте приход.</span>
            </span>
          </div>
        )}
        <PanelRow label="Место">
          {(id) => <SuggestInput id={id} options={lists[`${ids}-places`]} placeholder="начните вводить: A2" value={place} onChange={setPlace} />}
        </PanelRow>
        <span className="uk-sp__note">Новая цена сразу действует в РМК. Этикетки с новой ценой можно напечатать после сохранения.</span>
      </PanelSection>
      {confirm && (
        <ConfirmDialog
          variant="pin"
          title="Изменить цену продажи"
          text={`${formatMoney(c.sale_price)} → ${formatMoney(priceT ?? c.sale_price)}`}
          okLabel="Подтвердить"
          danger={false}
          onConfirm={async (by) => {
            await save(by);
            setConfirm(false);
          }}
          onClose={() => setConfirm(false)}
        />
      )}
    </SidePanel>
  );
}
