import { useEffect, useId, useMemo, useState } from "react";
import {
  SelectBox,
  PickList,
  SizePills,
  MoneyInput,
  PanelRow,
  PanelSection,
  PhotoPicker,
  scrollToFirstError,
  FormPanel,
  SuggestInput,
  formatMoney,
  moneyRules,
  numberError,
  numberField,
  parseMoneyField,
  plural,
  useNumbers,
  type ConfirmBy,
  PanelTable,
  IconButton,
  Icon,
  Button,
} from "@retail/ui-kit";
import { api, type ProductScreen, type References, type Suggestions, type ZoneView } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { can, errorText, type StockEnv } from "../env";
import { GENDERS, SEASONS } from "../kinds";
import { compress, usePhotos } from "../receipt/photos";
import { tr, trForms } from "../../../i18n";
import { ActionConfirm } from "../../../app/security";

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
    factory_article: c.factory_article ?? "",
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
  // Границы диапазона, которые убрали бы размер с приходами или продажами, — недоступны (замечание 90 к b1.6).
  const lockedIdx = scaleValues.flatMap((v, i) => (existing.some((x) => x.size_value_id === v.id && !x.removable) ? [i] : []));
  const offFrom: Record<string, string> = lockedIdx.length
    ? Object.fromEntries(scaleValues.flatMap((v, i) => (i > Math.min(...lockedIdx) ? [[v.id, tr("products.smaller_used")]] : [])))
    : {};
  const offTo: Record<string, string> = lockedIdx.length
    ? Object.fromEntries(scaleValues.flatMap((v, i) => (i < Math.max(...lockedIdx) ? [[v.id, tr("products.larger_used")]] : [])))
    : {};
  const moved = existing.some((x) => !x.removable);
  const scaleOf = (cid: string) => refs.categories.find((x) => x.id === cid)?.size_scale_id ?? null;
  const categoryOff: Record<string, string> = moved
    ? Object.fromEntries(
        refs.categories
          .filter((x) => x.id !== data.card.category_id && scaleOf(x.id) !== scaleOf(data.card.category_id))
          .map((x) => [x.id, tr("products.other_scale_used")]),
      )
    : {};
  const addSizes = rows.filter((r) => !r.sku_id && r.size_value_id).map((r) => r.size_value_id as string);
  const removeSkus = existing.filter((s) => s.removable && !rows.some((r) => r.sku_id === s.sku_id)).map((s) => s.sku_id);

  const unitOf = (code: string) => refs.units.find((u) => u.code === code);
  const unit = unitOf(card.unit_code);
  const forms = (unit?.plural_forms.length === 3 ? unit.plural_forms : trForms("common.piece_forms")) as [string, string, string];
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
      setError(e instanceof Error ? e.message : tr("common.photo_not_loaded"));
    } finally {
      setUploading(false);
    }
  };

  // Ошибки — у своих полей, сразу при выходе и все сразу при «Сохранить» (замечание 12 к b1.5).
  const [errs, setErrs] = useState<Record<string, string>>({});
  const placeErr = () => (place.trim() && locations.length && !placeId(place) ? tr("common.place_unknown", { place: place.trim() }) : null);
  const fieldErrs = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!card.name.trim()) e.name = tr("common.enter_name");
    if (!card.article.trim()) e.article = tr("common.enter_article");
    if (!numberError(price, mr) && priceT === null) e.price = tr("common.enter_sale_price");
    const pe = placeErr();
    if (pe) e.place = pe;
    if (rows.length === 0) e.sizes = tr("products.choose_sizes");
    return e;
  };
  const check = (): string | null => {
    const e = fieldErrs();
    setErrs(e);
    if (Object.keys(e).length === 0 && !numberError(price, mr)) return null;
    scrollToFirstError();
    return Object.values(e)[0] ?? tr("products.fix_fields");
  };

  const save = async (by: ConfirmBy | null) => {
    const bad = check();
    if (bad) throw new Error(bad);
    setBusy(true);
    setError(null);
    try {
      const d = await api.editProduct(session, c.id, {
        version: c.version,
        name: card.name.trim(),
        article: card.article.trim(),
        factory_article: card.factory_article.trim(),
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
      const t = errorText(env, e, tr("common.product_save_failed"));
      if (t) setError(t);
      throw e;
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (check()) return;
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
  // Правка поля убирает его ошибку до следующего «Сохранить».
  const clearErr = (k: string) => setErrs((e) => (e[k] ? { ...e, [k]: "" } : e));
  const text = (label: string, value: string, change: (v: string) => void, opts: { required?: boolean; list?: string; key?: string; max?: number } = {}) => {
    const onChange = (v: string) => {
      change(v);
      if (opts.key) clearErr(opts.key);
    };
    return (
    <PanelRow label={label} required={opts.required} error={opts.key ? errs[opts.key] : null} check={opts.required ? () => (value.trim() ? null : tr("common.enter_field", { label: label.toLowerCase() })) : undefined}>
      {(id) => (opts.list ? <SuggestInput id={id} value={value} options={lists[opts.list] ?? []} onChange={onChange} /> : <input id={id} type="text" value={value} maxLength={opts.max} onChange={(e) => onChange(e.target.value)} />)}
    </PanelRow>
    );
  };
  const choice = (label: string, value: string, options: [string, string][], onChange: (v: string) => void) => (
    <PanelRow label={label}>
      {(id) => (
        <SelectBox id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">{tr("common.not_specified_m")}</option>
          {options.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </SelectBox>
      )}
    </PanelRow>
  );
  const batches = data.batches.map((b) => tr("products.batch_line", { b: noText(b.number), unitCost: b.cost_known ? formatMoney(b.unit_cost) : tr("common.cost_not_set"), qty: b.qty, forms: plural(b.qty, forms) })).join(", ");

  return (
    <FormPanel
      place="page"
      title={tr("common.edit_product")}
      subtitle={tr("common.price_article", { salePrice: c.name, article: c.article })}
      onClose={onClose}
      primary={{ label: tr("kit.save"), disabled: busy, onClick: submit }}
      error={error}
    >
      <PanelSection title={tr("common.photo")}>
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
        <span className="uk-sp__note">{tr("products.photo_hint")}</span>
      </PanelSection>
      <PanelSection title={tr("kit.product")}>
        {text(tr("common.name"), card.name, (v) => set({ name: v }), { required: true, key: "name" })}
        {text(tr("common.article"), card.article, (v) => set({ article: v }), { required: true, key: "article" })}
        {text(tr("common.factory_article"), card.factory_article, (v) => set({ factory_article: v }), { key: "factory", max: 100 })}
        <PanelRow label={tr("common.category")} required>
          {(id) => (
            <PickList
              id={id}
              label={tr("common.category")}
              value={card.category_id}
              options={refs.categories.map((x) => [x.id, x.name])}
              // С приходами или продажами — только категории с той же размерной сеткой (замечание 91 к b1.6).
              off={categoryOff}
              onChange={(v) => set({ category_id: v })}
            />
          )}
        </PanelRow>
        {text(tr("common.type"), card.type_name, (v) => set({ type_name: v }), { list: `${ids}-types` })}
        {owner ? (
          <>
            <PanelRow label={tr("common.unit")}>
              {(id) => (
                <SelectBox id={id} value={card.unit_code} onChange={(e) => set({ unit_code: e.target.value })}>
                  {refs.units.map((u) => (
                    <option key={u.code} value={u.code}>
                      {u.name_short}
                    </option>
                  ))}
                </SelectBox>
              )}
            </PanelRow>
            {/* Подсказка из макета Product 05-edit — и у владельца (замечание заказчика к PR #33). */}
            <span className="uk-sp__note uk-prod-unit-hint">{tr("common.unit_hint")}</span>
          </>
        ) : (
          <div className="uk-sp__row">
            <span className="uk-sp__label">{tr("common.unit")}</span>
            <span className="uk-sp__value">
              <b>
                {unit?.name_short ?? card.unit_code} {tr("products.by_category")}{category?.name ?? ""}»
              </b>
              <span>{tr("common.unit_hint")}</span>
            </span>
          </div>
        )}
        {choice(tr("common.gender"), card.gender, GENDERS, (v) => set({ gender: v }))}
        {choice(tr("common.season"), card.season, SEASONS, (v) => set({ season: v }))}
      </PanelSection>
      <PanelSection title={tr("common.attributes")}>
        {text(tr("common.color"), card.color, (v) => set({ color: v }), { list: `${ids}-colors` })}
        {text(tr("common.material"), card.material, (v) => set({ material: v }), { list: `${ids}-materials` })}
        {text(tr("common.brand"), card.brand, (v) => set({ brand: v }), { list: `${ids}-brands` })}
        {text(tr("common.country"), card.country, (v) => set({ country: v }), { list: `${ids}-countries` })}
        {card.attributes.map((a, i) => (
          <div key={i} className="uk-sp__charrow">
            <SuggestInput aria-label={tr("common.attribute_name")} options={lists[`${ids}-attrs`]} value={a.name} onChange={(v) => set({ attributes: card.attributes.map((x, k) => (k === i ? { ...x, name: v } : x)) })} />
            <input type="text" aria-label={tr("common.value")} value={a.value} onChange={(e) => set({ attributes: card.attributes.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })} />
            <IconButton label={tr("common.remove_attribute")} onClick={() => set({ attributes: card.attributes.filter((_, k) => k !== i) })}>
              <Icon name="close" size={18} strokeWidth={2} />
            </IconButton>
          </div>
        ))}
        <Button variant="text" onClick={() => set({ attributes: [...card.attributes, { name: "", value: "" }] })}>
          {tr("common.add_attribute")}
        </Button>
        <span className="uk-sp__note">{tr("common.attribute_hint")}</span>
      </PanelSection>
      <PanelSection title={tr("kit.description")}>
        <textarea className="uk-sp__textarea" rows={3} aria-label={tr("kit.description")} placeholder={tr("common.description_example")} maxLength={4000} value={card.description} onChange={(e) => set({ description: e.target.value })} />
      </PanelSection>
      <PanelSection title={tr("common.sizes")}>
        {scale && (
          <div className="uk-sp__row">
            <span className="uk-sp__label">
              {tr("common.sizes")}<span className="uk-sp__req" aria-hidden="true">*</span>
            </span>
            <div className="uk-sp__range">
              {/* Как в приходе: списки ui-kit; «до» — не меньше «от»; размеры с движением убрать нельзя — их границы
                  серые с пояснением, а не «· не убрать» после выбора (замечание 90 к b1.6). */}
              <label>
                {tr("common.from")}
                <PickList
                  label={tr("common.sizes_from")}
                  value={range.from}
                  options={scaleValues.map((v) => [v.id, v.label])}
                  off={offFrom}
                  onChange={(from) => {
                    const fi = scaleValues.findIndex((v) => v.id === from);
                    const ti = scaleValues.findIndex((v) => v.id === range.to);
                    setRange({ ...range, from, to: ti >= fi ? range.to : from });
                  }}
                />
              </label>
              <label>
                {tr("common.to_time")}
                <PickList
                  label={tr("common.sizes_to")}
                  value={range.to}
                  options={scaleValues.slice(Math.max(0, scaleValues.findIndex((v) => v.id === range.from))).map((v) => [v.id, v.label])}
                  search={scaleValues.length > 8}
                  off={offTo}
                  onChange={(to) => setRange({ ...range, to })}
                />
              </label>
              {scale.values.some((v) => v.label.includes(",")) && (
                <label>
                  <input type="checkbox" checked={range.half} onChange={(e) => setRange({ ...range, half: e.target.checked })} />
                  {tr("common.half_sizes")}
                </label>
              )}
            </div>
          </div>
        )}
        <PanelTable
          caption={tr("products.sizes")}
          columns={[{ title: tr("kit.size"), kind: "pill" }, { title: tr("kit.barcode"), kind: "code" }, { title: tr("kit.in_stock_col") }]}
          rows={rows.map((r) => ({
            key: r.key,
            cells: [
              // Размер — таблеткой, как во всех таблицах размеров (замечание 91 к b1.6).
              <SizePills key="s" sizes={[{ label: r.label }]} />,
              r.barcode ?? <span key="b" className="uk-prod-muted">{tr("common.auto_created")}</span>,
              <span key="q">
                {r.qty} {plural(r.qty, forms)}
                {r.kept && <span className="uk-prod-kept"> {tr("products.size_locked")}</span>}
              </span>,
            ],
          }))}
        />
        {errs.sizes && (
          <div className="uk-sp__field uk-sp__field--err">
            <span className="uk-sp__err uk-sp__err--block" role="alert">
              {errs.sizes}
            </span>
          </div>
        )}
        <span className="uk-sp__note">{tr("products.qty_note")}</span>
      </PanelSection>
      <PanelSection title={tr("common.price_and_place")}>
        <PanelRow label={tr("common.sale_price")} required error={errs.price}>
          {(id) => <MoneyInput
              id={id}
              value={price}
              onChange={(v) => {
                setPrice(v);
                clearErr("price");
              }}
            />}
        </PanelRow>
        {seeCost && (data.last_cost !== null || data.cost_unknown) && (
          <div className="uk-sp__row">
            <span className="uk-sp__label">{tr("products.last_cost")}</span>
            <span className="uk-sp__value">
              <b>{data.last_cost !== null ? formatMoney(data.last_cost) : tr("common.cost_not_set")}</b>
              {data.avg_cost !== null && <span>{tr("common.average_cost_label")} {formatMoney(data.avg_cost)}</span>}
              <span>{tr("products.cost_from_batches")} {batches}{tr("products.cost_fix")}</span>
            </span>
          </div>
        )}
        <PanelRow label={tr("common.place")} error={errs.place} check={placeErr}>
          {(id) => <SuggestInput id={id} options={lists[`${ids}-places`]} placeholder={tr("common.start_typing", { code: locations[0]?.code ?? "A1-1" })}
              value={place}
              onChange={(v) => {
                setPlace(v);
                clearErr("place");
              }}
            />}
        </PanelRow>
        <span className="uk-sp__note">{tr("products.price_live")}</span>
      </PanelSection>
      {confirm && (
        <ActionConfirm group="price"
          variant="pin"
          title={tr("products.change_sale_price")}
          text={`${formatMoney(c.sale_price)} → ${formatMoney(priceT ?? c.sale_price)}`}
          okLabel={tr("kit.confirm")}
          danger={false}
          onConfirm={async (by) => {
            await save(by);
            setConfirm(false);
          }}
          onClose={() => setConfirm(false)}
        />
      )}
    </FormPanel>
  );
}
