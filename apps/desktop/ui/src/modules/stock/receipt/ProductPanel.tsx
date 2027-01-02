import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ActionRow,
  SelectBox,
  barcodeError,
  ColumnsMenu,
  ConfirmDialog,
  CountedInput,
  MoneyInput,
  PanelRow,
  PickList,
  MoreFields,
  PanelSection,
  PanelValue,
  PhotoPicker,
  ProductResult,
  ProductSearch,
  ProductSummary,
  FormPanel,
  SizeTable,
  Skeleton,
  SuggestInput,
  ToolButton,
  formatCount,
  formatMoney,
  moneyRules,
  numberError,
  numberField,
  parseMoneyField,
  useNumbers,
  usePhone,
  plural,
  scrollToFirstError,
  useScanner,
  type SizeRow,
  IconButton,
  Icon,
  Button,
} from "@retail/ui-kit";
import { api, type NewProductInput, type ProductCard, type References, type SimilarProduct, type StockProduct, type Suggestions, type ZoneView } from "../../../api/client";
import { noBarcodeText } from "../../../app/scan";
import { prefs } from "../../../app/prefs";
import { GENDERS, SEASONS } from "../kinds";
import { useServerValue } from "../totals";
import { compress, usePhotos } from "./photos";
import { SimilarGoods } from "./Similar";
import { exactGoods, goodsArticles } from "../goods";
import { tr, trForms } from "../../../i18n";
import { BARCODE_WORD } from "../../../i18n/data";

/**
 * Панель «Добавить товар» / «Изменить товар» прихода (макет Receipt 02-add, 05-row-panel; ТЗ 9.4 «Форма товара»;
 * ADR-0015). Новый товар и товар, заведённый в этом черновике, — карточка целиком; товар из базы — строка приёмки
 * (количество, цены, место), а сама карточка — по «Изменить» (ADR-0093).
 */

export interface ExistingLine {
  sku_id: string;
  qty: number;
  unit_cost: number | null;
  sale_price: number;
  location_id: string | null;
}

export type PanelMode =
  | { kind: "add"; scan?: { productId: string; skuId: string }; code?: string; find?: boolean }
  | { kind: "edit"; productId: string; lines: ExistingLine[] };

interface Card {
  name: string;
  article: string;
  factory_article: string;
  category_id: string;
  type_name: string;
  gender: string;
  season: string;
  color: string;
  material: string;
  brand: string;
  country: string;
  attributes: { name: string; value: string }[];
  description: string;
}

interface Size {
  key: string;
  size_value_id: string | null;
  label: string;
  sku_id?: string;
  stock?: number;
  barcode?: string;
  factory: string;
  ntin: string;
  qty: number;
}

const EMPTY_CARD = (category: string): Card => ({
  name: "",
  article: "",
  factory_article: "",
  category_id: category,
  type_name: "",
  // Сезон нового товара — пустой; пол — по настройке магазина «Пол новых товаров» (ADR-0036 п. 3).
  gender: "",
  season: "",
  color: "",
  material: "",
  brand: "",
  country: "",
  attributes: [],
  description: "",
});

/** Размеры товара из базы с остатком; количество в документе — по `qty`. */
const sizesOf = (c: ProductCard, stock: StockProduct | null, qty: (sku: string) => number): Size[] =>
  c.skus.map((s) => ({
    key: s.id,
    size_value_id: s.size_value_id,
    label: s.size_label ?? "—",
    sku_id: s.id,
    stock: stock?.skus.find((x) => x.sku_id === s.id)?.qty ?? 0,
    barcode: s.barcodes.find((b) => b.is_primary)?.code ?? s.barcodes[0]?.code,
    factory: "",
    ntin: s.ntin ?? "",
    qty: qty(s.id),
  }));

/** Сумма в тиынах → текст поля «7 500,5». */
function money(v: number | null | undefined): string {
  return v === null || v === undefined ? "" : numberField(v / 100);
}

export function ProductPanel({
  session,
  receiptId,
  refs,
  zones,
  suggestions,
  mode,
  defaultPlace,
  onSubmitNew,
  onSubmitReplace,
  onSetLines,
  onRemove,
  onClose,
  linesOf,
  canChooseUnit,
  seeCost = true,
  onEditCard,
  rev = 0,
}: {
  session: string;
  receiptId: string;
  refs: References;
  zones: ZoneView[];
  suggestions: Suggestions;
  mode: PanelMode;
  /** Место из прошлого прихода (ТЗ 9.4: «место подставляется с прошлого прихода»). */
  defaultPlace: string | null;
  onSubmitNew: (p: Omit<NewProductInput, "version">) => Promise<void>;
  onSubmitReplace: (productId: string, p: Omit<NewProductInput, "version">) => Promise<void>;
  onSetLines: (productId: string, name: string, article: string, lines: ExistingLine[], unitCode?: string, replaces?: string) => void;
  onRemove: (productId: string) => void;
  onClose: () => void;
  /** Строки этого товара, уже внесённые в документ: повторное добавление показывает их и складывается с ними. */
  linesOf: (productId: string) => ExistingLine[];
  /** Владелец: единица нового товара выбирается (как в «Изменить товар»), остальным — по типу или категории. */
  canChooseUnit: boolean;
  /** Право «видеть себестоимость»: без него поля закупки и наценки нет (замечания 132, 133 к b1.6). */
  seeCost?: boolean;
  /** Товар из базы: «Изменить» — исправить его карточку (ADR-0093); нет права — нет кнопки. */
  onEditCard?: (productId: string) => void;
  /** Карточку исправили: загрузить её заново, набранное количество остаётся. */
  rev?: number;
}) {
  const ids = useId();
  const shoes = refs.categories[0]?.id ?? "";
  const [card, setCard] = useState<Card>(EMPTY_CARD(shoes));
  /** Товар из базы (найден поиском, сканом или открыт из строки) — карточка только для чтения. */
  const [found, setFound] = useState<{ card: ProductCard; stock: StockProduct | null } | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const [range, setRange] = useState<{ from: string; to: string; half: boolean }>({ from: "", to: "", half: false });
  const [cost, setCost] = useState("");
  const [costTouched, setCostTouched] = useState(false);
  const [price, setPrice] = useState("");
  const [place, setPlace] = useState("");
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [note, setNote] = useState(tr("receipt.panel_hint"));
  const [error, setError] = useState<string | null>(null);
  // Ошибки у полей — все сразу (замечание 2 к b1.2); `error` — ответ сервера.
  const [errs, setErrs] = useState<Record<string, string>>({});
  const clearErr = (k: string) => setErrs((e) => (k in e ? Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)) : e));
  // Наценка больше 500 % — «Точно?» (замечание 4).
  const [askMarkup, setAskMarkup] = useState<string[] | null>(null);
  const markupChecked = useRef(false);
  const [busy, setBusy] = useState(false);
  /** Единица, выбранная владельцем; `null` — по типу или категории. */
  const [unitChoice, setUnitChoice] = useState<string | null>(null);
  /** Артикул нового товара уже есть в базе — ошибка у поля и «Взять найденный товар». */
  const [articleHit, setArticleHit] = useState<StockProduct | null>(null);
  /** Товары с тем же заводским артикулом; `null` — ещё не искали (ADR-0083). */
  const [near, setNear] = useState<SimilarProduct[] | null>(null);
  /** Заводской артикул, с которым решено завести новую карточку: у товара черновика это уже решено. */
  const [newFor, setNewFor] = useState<string | null>(null);
  const articleRef = useRef<HTMLInputElement>(null);
  /** Размеры, где количество набрано неверно. */
  const [badQty, setBadQty] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(mode.kind === "edit" || Boolean(mode.kind === "add" && mode.scan));
  const photos = usePhotos(session, photoIds);
  // ⚙ таблицы размеров: «Код НКТ» по умолчанию выключен (ADR-0015 п. 5), выбор запоминается.
  // Телефон: на коробке нужны размер и количество, коды — по желанию.
  const onPhone = usePhone() !== null;
  const SIZES = onPhone ? "receipt.sizes.phone" : "receipt.sizes";
  const HIDDEN = onPhone ? ["barcode", "ntin"] : ["ntin"];
  const SIZE_COLS = ["size", "stock", "barcode", "ntin", "qty"];
  const [sizeView, setSizeView] = useState(() => prefs.listView(SIZES) ?? { order: SIZE_COLS, hidden: HIDDEN, perPage: 50 });

  const locations = useMemo(() => zones.flatMap((z) => z.locations.filter((l) => !l.disabled)), [zones]);
  const placeId = (code: string) => locations.find((l) => l.code.toLowerCase() === code.trim().toLowerCase())?.id ?? null;
  const placeCode = (id: string | null) => locations.find((l) => l.id === id)?.code ?? "";
  const category = refs.categories.find((c) => c.id === card.category_id);
  const scale = refs.size_scales.find((s) => s.id === category?.size_scale_id);
  const editable = !found;
  const kit = usePhone();
  const phone = kit !== null;
  const Goods = kit?.Goods;
  const Sheet = kit?.Sheet;
  const photoInput = useRef<HTMLInputElement>(null);
  const [find, setFind] = useState(mode.kind === "add" && mode.find === true);
  /** Телефон: похожие названия — чтобы второй раз не завести товар, который уже есть. */
  const [twins, setTwins] = useState<StockProduct[]>([]);
  /** Товар заведён в этом черновике — карточка правится целиком (ADR-0015). */
  const [draftEdit, setDraftEdit] = useState(false);

  // Товар из базы: карточка, остатки по размерам и строки этого прихода.
  useEffect(() => {
    const productId = mode.kind === "edit" ? mode.productId : mode.scan?.productId;
    if (!productId) return;
    let live = true;
    void (async () => {
      try {
        const c = await api.product(session, productId);
        const stock = (await api.searchProducts(session, c.article)).find((p) => p.product_id === productId) ?? null;
        if (!live) return;
        const lines = mode.kind === "edit" ? mode.lines : [];
        const first = lines[0];
        if (mode.kind === "edit" && c.is_draft) {
          setDraftEdit(true);
          // Товар этого черновика — вся карточка редактируется.
          setCard({
            name: c.name,
            article: c.article,
            factory_article: c.factory_article ?? "",
            category_id: c.category_id,
            type_name: c.product_type,
            gender: c.gender,
            season: c.season,
            color: c.color ?? "",
            material: c.material ?? "",
            brand: c.brand ?? "",
            country: c.country ?? "",
            attributes: c.attributes,
            description: c.description ?? "",
          });
          setNewFor(c.factory_article ?? "");
          setPhotoIds(c.photo_ids);
          if (canChooseUnit) setUnitChoice(c.unit_code);
          const qty = new Map(lines.map((l) => [l.sku_id, l.qty]));
          const labels = c.skus.map((s) => s.size_label ?? "");
          const sc = refs.size_scales.find((s) => s.id === refs.categories.find((x) => x.id === c.category_id)?.size_scale_id);
          const half = labels.some((l) => l.includes(","));
          const inScale = sc ? sc.values.filter((v) => labels.includes(v.label)) : [];
          setRange({ from: inScale[0]?.id ?? "", to: inScale[inScale.length - 1]?.id ?? "", half });
          setSizes(
            c.skus.map((s) => ({
              key: s.size_value_id ?? s.id,
              size_value_id: s.size_value_id,
              label: s.size_label ?? "—",
              factory: s.barcodes.find((b) => b.kind === "factory")?.code ?? "",
              ntin: s.ntin ?? "",
              qty: qty.get(s.id) ?? 0,
            })),
          );
          setCost(money(first?.unit_cost ?? null));
          setPrice(money(first?.sale_price ?? c.sale_price));
          setPlace(placeCode(first?.location_id ?? c.location_id) || c.location_code || "");
        } else {
          await showFound(c, stock, mode.kind === "add" ? mode.scan?.skuId : undefined, () => live);
        }
      } catch {
        if (live) setError(tr("common.product_load_failed_reopen"));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => {
      live = false;
    };
    // Загрузка — один раз при открытии панели.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Новый товар: пол — по настройке магазина «Пол новых товаров» (ADR-0036 п. 3).

  // Новый товар: место — с прошлого прихода.
  useEffect(() => {
    if (mode.kind === "add" && !mode.scan && defaultPlace) setPlace(defaultPlace);
  }, [mode, defaultPlace]);

  // Размеры нового товара — по диапазону шкалы категории (полуразмеры — галочкой).
  const scaleValues = useMemo(() => (scale ? scale.values.filter((v) => range.half || !v.label.includes(",")) : []), [scale, range.half]);
  useEffect(() => {
    if (!editable || !scale) return;
    const i = scaleValues.findIndex((v) => v.id === range.from);
    const j = scaleValues.findIndex((v) => v.id === range.to);
    if (i < 0 || j < 0 || j < i) {
      setSizes([]);
      return;
    }
    setSizes((old) =>
      scaleValues.slice(i, j + 1).map((v) => {
        const prev = old.find((o) => o.size_value_id === v.id);
        return prev ?? { key: v.id, size_value_id: v.id, label: v.label, factory: "", ntin: "", qty: 0 };
      }),
    );
  }, [editable, scale, scaleValues, range.from, range.to]);

  // Без шкалы (сумки, аксессуары) — одна строка без размера.
  useEffect(() => {
    if (editable && category && !category.size_scale_id) {
      setSizes((old) => (old.length === 1 && old[0].size_value_id === null ? old : [{ key: "none", size_value_id: null, label: "—", factory: "", ntin: "", qty: 0 }]));
    }
  }, [editable, category]);

  // Диапазон по умолчанию — из прошлого прихода этого типа, иначе пусто (ADR-0015 п. 8).
  useEffect(() => {
    if (!editable || draftEdit || !card.category_id || !card.type_name.trim() || range.from) return;
    const t = window.setTimeout(() => {
      void api
        .sizeRange(session, card.category_id, card.type_name.trim())
        .then((r) => {
          // Ряд прошлого прихода этого типа, иначе — последний выбранный в категории (замечание 53 к b1.2).
          const mine = prefs.sizeRange(card.category_id);
          if (r) setRange((x) => (x.from ? x : { ...x, from: r.from_id, to: r.to_id }));
          else if (mine) setRange((x) => (x.from ? x : mine));
        })
        .catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(t);
  }, [editable, draftEdit, session, card.category_id, card.type_name, range.from]);

  const unit = (() => {
    const type = category?.types.find((t) => t.name.toLowerCase() === card.type_name.trim().toLowerCase());
    const code = found ? found.card.unit_code : (unitChoice ?? type?.unit_code ?? category?.unit_code ?? "pcs");
    return refs.units.find((u) => u.code === code);
  })();
  const stockText = (n: number, code: string) => {
    const u = refs.units.find((x) => x.code === code);
    return u && u.plural_forms.length === 3 ? `${formatCount(n)} ${plural(n, u.plural_forms as [string, string, string])}` : `${formatCount(n)} ${u?.name_short ?? ""}`.trim();
  };
  const forms = (unit?.plural_forms.length === 3 ? unit.plural_forms : trForms("common.piece_forms")) as [string, string, string];
  // Неверное количество (100 000, 1,5) в итог не входит (замечание 170).
  const total = sizes.reduce((a, s) => a + (badQty.has(s.key) ? 0 : s.qty), 0);
  // Общее числовое поле: правила магазина (тиыны, до 100 000 000 ₸), ошибка у поля (замечание 1 к b1.3).
  const mr = moneyRules(useNumbers());
  const costT = parseMoneyField(cost, mr);
  const priceT = parseMoneyField(price, mr);
  // Наценку считает сервер (ТЗ §12.2; замечание 227): здесь только показ его ответа.
  const markupArgs = seeCost && costT && priceT !== null && costT > 0 ? `${costT}:${priceT}` : null;
  const markup = useServerValue(markupArgs, () => api.markup(session, costT ?? 0, priceT ?? 0));

  /**
   * Товар из базы в панели (поиск, скан, строка документа). Всё от брошенной карточки сбрасывается. Количество по
   * размерам — уже внесённое в документ (скан размера — ещё +1), поэтому «Добавить» складывает, а не заменяет.
   * Закупочная — из строки документа, иначе последняя закупка товара.
   */
  const showFound = async (c: ProductCard, stock: StockProduct | null, scanSku?: string, live: () => boolean = () => true) => {
    const lines = mode.kind === "edit" && mode.productId === c.id ? mode.lines : linesOf(c.id);
    const first = lines[0];
    let lastCost: number | null = null;
    if (!first?.unit_cost) {
      try {
        lastCost = (await api.productScreen(session, c.id)).last_cost;
      } catch {
        // Без права видеть закупочную — поле пустое.
      }
    }
    if (!live()) return;
    const qty = new Map(lines.map((l) => [l.sku_id, l.qty]));
    setError(null);
    setFound({ card: c, stock });
    setPhotoIds(c.photo_ids);
    setSizes(sizesOf(c, stock, (sku) => (qty.get(sku) ?? 0) + (scanSku === sku ? 1 : 0)));
    setCost(money(first?.unit_cost ?? lastCost));
    setPrice(money(first?.sale_price ?? c.sale_price));
    setPlace(placeCode(first?.location_id ?? c.location_id) || c.location_code || "");
    const inDoc = lines.reduce((n, l) => n + l.qty, 0);
    if (mode.kind === "add") setNote(inDoc ? tr("receipt.already_in_doc", { inDoc }) : tr("receipt.enter_qty_by_size"));
  };

  const seenRev = useRef(rev);
  useEffect(() => {
    if (rev === seenRev.current || !found) return;
    seenRev.current = rev;
    let live = true;
    void (async () => {
      try {
        const c = await api.product(session, found.card.id);
        const stock = (await api.searchProducts(session, c.article)).find((p) => p.product_id === c.id) ?? null;
        if (!live) return;
        setFound({ card: c, stock });
        setPhotoIds(c.photo_ids);
        setSizes((old) => sizesOf(c, stock, (sku) => old.find((o) => o.sku_id === sku)?.qty ?? 0));
        setError(null);
      } catch {
        if (live) setError(tr("common.product_load_failed_reopen"));
      }
    })();
    return () => {
      live = false;
    };
  }, [rev, found, session]);

  // Скан штрихкода в открытой панели — сразу этот товар и размер (+1), где бы ни был курсор (ТЗ 9.4).
  const openByCode = async (code: string) => {
    setFind(false);
    setLoading(true);
    try {
      const b = await api.barcode(session, code);
      const c = await api.product(session, b.product_id);
      const stock = (await api.searchProducts(session, c.article)).find((p) => p.product_id === c.id) ?? null;
      await showFound(c, stock, b.sku_id);
    } catch {
      setError(noBarcodeText(code, tr("receipt.barcode_find_or_create", { code })));
    } finally {
      setLoading(false);
    }
  };
  useScanner((code) => void openByCode(code), mode.kind === "add" && !found && !loading);

  const pick = async (p: StockProduct) => {
    setFind(false);
    setLoading(true);
    try {
      await showFound(await api.product(session, p.product_id), p);
    } catch {
      setError(tr("common.load_one_failed"));
    } finally {
      setLoading(false);
    }
  };

  const twinName = phone && editable && mode.kind === "add" ? card.name.trim() : "";
  useEffect(() => {
    if (twinName.length < 3) return setTwins([]);
    let live = true;
    const t = window.setTimeout(() => void api.searchProducts(session, twinName).then((r) => live && setTwins(r.slice(0, 3)), () => undefined), 400);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [session, twinName]);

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

  // Выход из поля «Артикул»: такой артикул уже есть — сразу ошибка у поля.
  const checkArticle = async (): Promise<StockProduct | null> => {
    const a = card.article.trim().toLowerCase();
    if (!editable || !a) {
      setArticleHit(null);
      return null;
    }
    try {
      const own = mode.kind === "edit" ? mode.productId : null;
      const hit = (await api.searchProducts(session, card.article.trim())).find((p) => p.article.trim().toLowerCase() === a && p.product_id !== own) ?? null;
      setArticleHit(hit);
      return hit;
    } catch {
      setArticleHit(null);
      return null;
    }
  };

  const newCard = card.factory_article.trim() !== "" && newFor === card.factory_article.trim();

  // Выход из поля «Заводской артикул»: такой уже есть — показать карточки и спросить, добавить или завести новую.
  const checkFactory = async (): Promise<SimilarProduct[]> => {
    const factory = card.factory_article.trim();
    if (!editable || !factory || newCard) {
      setNear(null);
      return [];
    }
    try {
      const list = await api.similarProducts(session, receiptId, { ...card, factory_article: factory, except: mode.kind === "edit" ? mode.productId : null });
      setNear(list);
      return list;
    } catch {
      // Нет связи с сервером: спросит он сам при добавлении.
      return [];
    }
  };

  // «Добавить к этой»: набранные количества и закупочная переходят к выбранной карточке.
  const takeSimilar = async (p: SimilarProduct) => {
    setLoading(true);
    try {
      const c = await api.product(session, p.product_id);
      const stock = (await api.searchProducts(session, c.article)).find((x) => x.product_id === c.id) ?? null;
      const typed = new Map(sizes.filter((s) => s.qty > 0).map((s) => [s.size_value_id, s]));
      const typedCost = cost;
      await showFound(c, stock);
      setSizes((all) => all.map((s) => ({ ...s, qty: s.qty + (typed.get(s.size_value_id)?.qty ?? 0) })));
      if (typedCost.trim()) setCost(typedCost);
      setNear(null);
      const lost = [...typed.values()].filter((s) => !c.skus.some((x) => x.size_value_id === s.size_value_id));
      if (lost.length > 0) setError(tr("receipt.sizes_not_in_card", { sizes: lost.map((s) => s.label).join(", ") }));
    } catch {
      setError(tr("common.load_one_failed"));
    } finally {
      setLoading(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (!cost.trim()) setCostTouched(true);
    // Дубль артикула — у поля «Артикул» и вместе с остальными ошибками, а не после них (замечание 206).
    const hit = found ? null : (articleHit ?? (await checkArticle()));
    const similar = found ? [] : await checkFactory();
    const loc = place.trim() ? placeId(place) : null;
    const e: Record<string, string> = {};
    if (!found) {
      // Своя характеристика не повторяет поле карточки и другую свою — без учёта регистра (замечание 51 к b1.2).
      const own = [tr("receipt.f_name"), tr("receipt.f_article"), tr("receipt.f_factory"), tr("receipt.f_category"), tr("receipt.f_type"), tr("receipt.f_gender"), tr("receipt.f_season"), tr("receipt.f_color"), tr("receipt.f_material"), tr("receipt.f_brand"), tr("receipt.f_country"), tr("receipt.f_description")];
      card.attributes.forEach((a, i) => {
        const n = a.name.trim().toLowerCase();
        if (!n) return;
        if (own.includes(n)) e[`attr:${i}`] = tr("receipt.attr_is_field", { a: a.name.trim() });
        else if (card.attributes.some((b, k) => k < i && b.name.trim().toLowerCase() === n)) e[`attr:${i}`] = tr("receipt.attr_twice", { a: a.name.trim() });
      });
      if (!card.name.trim()) e.name = tr("common.enter_name");
      // «Тип» необязателен — одно правило с карточкой товара и загрузкой из Excel (ADR-0028 п. 2; замечание 18 к b1.5).
    }
    if (badQty.size > 0) e.sizes = tr("receipt.fix_size_qty");
    else if (total === 0) e.sizes = tr("receipt.qty_one_size");
    // Неверное число уже подсвечено у самого поля — здесь только «пусто» и «ноль».
    const numErr = Boolean(numberError(cost, mr) || numberError(price, mr));
    if (!numberError(cost, mr) && cost.trim() && (costT === null || costT <= 0)) e.cost = tr("receipt.cost_positive");
    if (!numberError(price, mr) && priceT === null) e.price = tr("common.enter_sale_price");
    if (sizes.some((s) => s.qty > 999)) e.sizes = tr("receipt.size_qty_max");
    if (place.trim() && !loc) e.place = tr("common.place_unknown", { place: place.trim() });
    for (const [k, m] of Object.entries(errs)) if (k.startsWith("code:")) e[k] = m;
    for (const z of sizes) {
      const bad = z.factory.trim() ? barcodeError(z.factory) : null;
      if (bad && !e[`code:${z.key}`]) e[`code:${z.key}`] = tr("receipt.size_error", { z: z.label, bad });
    }
    setErrs(e);
    if (Object.keys(e).length > 0 || numErr || hit || similar.length > 0) return scrollToFirstError();
    if (priceT === null) return;
    // «Точно?» (замечания 2, 3 к b1.3): наценка выше 500 %, цена ниже закупки, больше 100 по размеру, новая цена
    // у товара из базы — меняется на весь остаток.
    const warn: string[] = [];
    // Ответа о наценке ещё нет (нажали сразу после ввода) — спросить сервер сейчас.
    const m = markupArgs ? (markup ?? (await api.markup(session, costT ?? 0, priceT).catch(() => null))) : null;
    if (m && m.bp !== null && m.bp > 50_000) warn.push(tr("receipt.markup_over_500", { bp: Math.round(m.bp / 100) }));
    if (m && m.sum < 0) warn.push(tr("receipt.below_cost", { sum: formatMoney(-m.sum) }));
    if (sizes.some((s) => s.qty > 100)) warn.push(tr("receipt.size_over_100"));
    if (found && priceT !== found.card.sale_price)
      warn.push(tr("receipt.price_change_all", { salePrice: formatMoney(found.card.sale_price), priceT: formatMoney(priceT) }));
    if (warn.length > 0 && !markupChecked.current) return setAskMarkup(warn);
    markupChecked.current = false;
    if (found) {
      const productId = found ? found.card.id : mode.kind === "edit" ? mode.productId : "";
      onSetLines(
        productId,
        found?.card.name ?? "",
        found?.card.article ?? "",
        sizes.filter((s) => s.qty > 0 && s.sku_id).map((s) => ({ sku_id: s.sku_id as string, qty: s.qty, unit_cost: costT, sale_price: priceT, location_id: loc })),
        unit?.code,
        // Товар черновика оказался карточкой из базы — его строки уходят из приёмки.
        mode.kind === "edit" && mode.productId !== productId ? mode.productId : undefined,
      );
      return;
    }
    const body: Omit<NewProductInput, "version"> = {
      name: card.name.trim(),
      article: card.article.trim(),
      factory_article: card.factory_article.trim() || null,
      new_card: newCard,
      category_id: card.category_id,
      type_name: card.type_name.trim(),
      gender: card.gender,
      season: card.season,
      color: card.color.trim() || null,
      material: card.material.trim() || null,
      brand: card.brand.trim() || null,
      country: card.country.trim() || null,
      description: card.description.trim() || null,
      attributes: card.attributes.filter((a) => a.name.trim() && a.value.trim()),
      photo_file_ids: photoIds,
      unit_cost: costT,
      sale_price: priceT,
      location_id: loc,
      sizes: sizes
        .filter((s) => s.qty > 0)
        .map((s) => ({ size_value_id: s.size_value_id, qty: s.qty, factory_barcode: s.factory.trim().toUpperCase() || null, ntin: s.ntin.trim() || null, gtin: null })),
      ...(canChooseUnit && unitChoice ? { unit_code: unitChoice } : {}),
    };
    setBusy(true);
    try {
      if (mode.kind === "edit") await onSubmitReplace(mode.productId, body);
      else await onSubmitNew(body);
    } catch (e) {
      const msg = e instanceof Error ? e.message : tr("common.product_save_failed");
      // Ошибка штрихкода от сервера — у таблицы размеров, панель не прыгает наверх (замечание 8 к b1.4).
      if (BARCODE_WORD.test(msg)) {
        setErrs((x) => ({ ...x, "code:server": msg }));
        scrollToFirstError();
      } else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const set = (p: Partial<Card>) => setCard((c) => ({ ...c, ...p }));
  const ro = found?.card;
  /** Подсказки полей (SuggestInput вместо datalist — замечание 11). */
  const lists: Record<string, string[]> = {
    [`${ids}-types`]: category?.types.map((t) => t.name) ?? [],
    [`${ids}-colors`]: suggestions.colors,
    [`${ids}-materials`]: suggestions.materials,
    [`${ids}-brands`]: suggestions.brands,
    [`${ids}-countries`]: suggestions.countries,
    [`${ids}-attrs`]: suggestions.attribute_names,
    [`${ids}-places`]: locations.map((l) => l.code),
  };
  const text = (
    label: string,
    value: string,
    change: (v: string) => void,
    opts: { required?: boolean; placeholder?: string; list?: string; err?: string; max?: number } = {},
  ) => {
    const onChange = (v: string) => {
      change(v);
      if (opts.err) clearErr(opts.err);
    };
    // Товар из базы — поля только для чтения: «подпись — значение» (замечание 43 к b1.6).
    if (!editable) return <PanelValue label={label} value={value.trim()} />;
    return (
      <PanelRow
        label={label}
        required={opts.required}
        error={opts.err ? errs[opts.err] : null}
        // Пустое обязательное поле — ошибка сразу при выходе (замечание 38 к b1.6).
        check={opts.required ? () => (value.trim() ? null : tr("common.enter_field", { label: label.toLowerCase() })) : undefined}
      >
        {(id) =>
          opts.list ? (
            <SuggestInput id={id} value={value} placeholder={opts.placeholder} options={lists[opts.list] ?? []} disabled={!editable} maxLength={opts.max} onChange={onChange} />
          ) : (
            <CountedInput id={id} value={value} placeholder={opts.placeholder} disabled={!editable} maxLength={opts.max ?? 160} onChange={onChange} />
          )
        }
      </PanelRow>
    );
  };
  const choice = (label: string, value: string, options: [string, string][], onChange: (v: string) => void) =>
    !editable ? (
      <PanelValue label={label} value={options.find(([v]) => v === value)?.[1] ?? ""} />
    ) : (
    <PanelRow label={label}>
      {(id) => (
        <SelectBox id={id} value={value} disabled={!editable} onChange={(e) => onChange(e.target.value)}>
          {/* Пол и сезон необязательны (ADR-0028 п. 2). */}
          {[["", tr("common.not_specified_m")] as [string, string], ...options].map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </SelectBox>
      )}
    </PanelRow>
    );

  // Повтор штрихкода — сразу у поля, с товаром, у которого он уже есть (замечание 52 к b1.2).
  const checkCode = async (key: string, code: string) => {
    const c = code.trim();
    if (!c) return;
    // Неверный код (контрольная цифра, кириллица, пробел) — у поля сразу при выходе (замечание 8 к b1.4).
    const bad = barcodeError(c);
    if (bad) return setErrs((e) => ({ ...e, [`code:${key}`]: tr("receipt.size_error", { z: sizes.find((x) => x.key === key)?.label ?? "", bad }) }));
    const twin = sizes.find((x) => x.key !== key && x.factory.trim() === c);
    if (twin) return setErrs((e) => ({ ...e, [`code:${key}`]: tr("receipt.barcode_twin_size", { c, twin: twin.label }) }));
    try {
      const b = await api.barcode(session, c);
      setErrs((e) => ({ ...e, [`code:${key}`]: tr("receipt.barcode_twin_product", { c, b: b.name, sizeLabel: b.size_label ? tr("common.size_suffix", { sizeLabel: b.size_label }) : "" }) }));
    } catch {
      // Не найден — код свободен.
    }
  };

  // «Создать товар с этим кодом» (замечание 50 к b1.2): отсканированный код — заводской штрихкод первого размера.
  const codeApplied = useRef(false);
  useEffect(() => {
    if (mode.kind !== "add" || !mode.code || codeApplied.current || sizes.length === 0) return;
    codeApplied.current = true;
    const code = mode.code;
    setSizes((all) => all.map((x, i) => (i === 0 ? { ...x, factory: code } : x)));
  }, [mode, sizes.length]);

  const rows: SizeRow[] = sizes.map((s) => ({
    key: s.key,
    size: s.label,
    stock: `${formatCount(s.stock ?? 0)} ${plural(s.stock ?? 0, forms)}`,
    barcode: s.barcode ?? (
      <input
        aria-label={tr("receipt.factory_barcode_size", { s: s.label })}
        placeholder={tr("common.auto_created")}
        value={s.factory}
        aria-invalid={errs[`code:${s.key}`] ? true : undefined}
        onChange={(e) => {
          setSizes((all) => all.map((x) => (x.key === s.key ? { ...x, factory: e.target.value } : x)));
          clearErr(`code:${s.key}`);
          clearErr("code:server");
        }}
        onBlur={() => void checkCode(s.key, s.factory)}
      />
    ),
    ntin: editable ? (
      <input
        aria-label={tr("receipt.ntin_size", { s: s.label })}
        placeholder={tr("common.optional")}
        value={s.ntin}
        inputMode="numeric"
        onChange={(e) => setSizes((all) => all.map((x) => (x.key === s.key ? { ...x, ntin: e.target.value.replace(/\s/g, "") } : x)))}
      />
    ) : (
      s.ntin || "—"
    ),
    qty: s.qty,
    onQty: (v) => {
      setSizes((all) => all.map((x) => (x.key === s.key ? { ...x, qty: Math.max(0, v) } : x)));
      clearErr("sizes");
    },
    onInvalid: (bad) => setBadQty((b) => (bad === b.has(s.key) ? b : bad ? new Set([...b, s.key]) : new Set([...b].filter((k) => k !== s.key)))),
  }));

  const codeErrs = Object.entries(errs).flatMap(([k, m]) => (k.startsWith("code:") ? [m] : []));
  const title = mode.kind === "edit" ? tr("receipt.line_title") : tr("common.add_product");
  const subtitle =
    mode.kind === "edit"
      ? (ro?.name ?? card.name.trim())
      : found
        ? phone
          ? found.card.name
          : tr("receipt.known_product")
        : phone
          ? undefined
          : tr("receipt.new_product_hint");
  // Неверное количество в каком-то размере — итог не показывается, он был бы неправдой (замечание 15 к b1.5).
  const okLabel =
    badQty.size > 0 || total === 0 ? (mode.kind === "edit" ? tr("kit.save") : tr("receipt.add_to_receipt")) : mode.kind === "edit" ? tr("common.save_total", { total, forms: plural(total, forms) }) : tr("receipt.add_to_receipt_total", { total });

  // Телефон, товар из базы: его данные здесь не меняют, поэтому первыми — размеры и цена (замечание 1405).
  const ready = phone && !editable;
  const amounts = (
    <>
      <PanelSection
        title={tr("kit.sizes_and_qty")}
        tools={
          <ColumnsMenu
            columns={[
              { key: "size", title: tr("kit.size"), locked: true },
              { key: "stock", title: tr("kit.in_stock_col") },
              { key: "barcode", title: tr("kit.barcode") },
              { key: "ntin", title: tr("kit.ntin") },
              { key: "qty", title: tr("kit.quantity"), locked: true },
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
        {editable && scale && (
          // Размеры не выбраны — курсор сюда, к «от» (замечание 407).
          <div className="uk-sp__row" data-field-error={errs.sizes && rows.length === 0 ? "" : undefined}>
            <span className="uk-sp__label">
              {tr("common.sizes")}<span className="uk-sp__req" aria-hidden="true">*</span>
            </span>
            <div className="uk-sp__range">
              <label>
                {tr(phone ? "common.sizes_from" : "common.from")}
                <PickList
                  label={tr("common.sizes_from")}
                  value={range.from}
                  options={scaleValues.map((v) => [v.id, v.label])}
                  // Список открывается на последнем «от» в категории или на 37 — но сам ничего не выбирает (замечание 18).
                  anchor={prefs.sizeFrom(card.category_id) ?? scaleValues.find((v) => v.label === "37")?.id}
                  onChange={(from) => {
                    prefs.saveSizeFrom(card.category_id, from);
                    const fromIdx = scaleValues.findIndex((v) => v.id === from);
                    const toIdx = scaleValues.findIndex((v) => v.id === range.to);
                    const next = { ...range, from, to: range.to && toIdx >= fromIdx ? range.to : from };
                    setRange(next);
                    prefs.saveSizeRange(card.category_id, next);
                  }}
                />
              </label>
              <label>
                {tr(phone ? "common.sizes_to" : "common.to_time")}
                {/* «до» — не меньше «от»: список начинается с выбранного «от». */}
                <PickList
                  label={tr("common.sizes_to")}
                  value={range.to}
                  options={scaleValues.slice(Math.max(0, scaleValues.findIndex((v) => v.id === range.from))).map((v) => [v.id, v.label])}
                  onChange={(to) => {
                    const next = { ...range, to };
                    setRange(next);
                    prefs.saveSizeRange(card.category_id, next);
                  }}
                />
              </label>
              {scale.values.some((v) => v.label.includes(",")) && (
                <label>
                  <input
                    type="checkbox"
                    data-switch={phone ? "" : undefined}
                    checked={range.half}
                    onChange={(e) => {
                      const next = { ...range, half: e.target.checked };
                      setRange(next);
                      prefs.saveSizeRange(card.category_id, next);
                    }}
                  />
                  {tr(phone ? "receipt.halves" : "common.half_sizes")}
                </label>
              )}
            </div>
          </div>
        )}
        {/* Ошибка количества — одна надпись в строке под таблицей размеров, без второй ниже (замечания 238, 241). */}
        {/* Ошибки штрихкодов — в той же строке: место под неё есть, цена и место ниже не сдвигаются (замечание 406). */}
        {rows.length > 0 ? <SizeTable rows={rows} note={[badQty.size > 0 || sizes.some((z) => z.qty > 999) ? "" : errs.sizes, ...codeErrs].filter(Boolean).join(" ")} showStock={!sizeView.hidden.includes("stock") && !(phone && editable)} showBarcode={!sizeView.hidden.includes("barcode")} showNtin={!sizeView.hidden.includes("ntin")} /> : errs.sizes ? <span className="uk-sp__err uk-sp__err--block" role="alert">{errs.sizes}</span> : <span className="uk-sp__note">{tr("receipt.choose_size_range")}</span>}
        {/* Телефон: столбца с кодами нет, а код, с которым создают товар, должен быть виден. */}
        {phone && sizeView.hidden.includes("barcode") && sizes.filter((z) => z.factory).map((z) => (
          <span key={z.size_value_id ?? z.label} className="uk-sp__note uk-sp__note--below">{`${tr("receipt.factory_barcode_size", { s: z.label })}: ${z.factory}`}</span>
        ))}
        {phone && rows.length > 1 && (
          <ActionRow
            icon="plusBold"
            onClick={() => {
              setSizes((all) => all.map((x) => ({ ...x, qty: x.qty || 1 })));
              clearErr("sizes");
            }}
          >
            {tr("receipt.one_of_each")}
          </ActionRow>
        )}
      </PanelSection>
      <PanelSection title={tr("common.price_and_place")}>
        {seeCost && (
          <>
        {/* «Закупка не указана» — только когда поле оставили пустым или сохранили без закупки (замечание 79 к b1.6). */}
        <PanelRow
          label={tr("receipt.cost_per_unit")}
          error={errs.cost}
          hint={costTouched && !cost.trim() ? tr("receipt.no_cost_note") : null}
          check={() => {
            if (!cost.trim()) setCostTouched(true);
            return null;
          }}
        >
          {(id) => (
            <MoneyInput
              id={id}
              placeholder={phone ? "0" : undefined}
              value={cost}
              onChange={(v) => {
                setCost(v);
                clearErr("cost");
              }}
            />
          )}
        </PanelRow>
          </>
        )}
        <PanelRow label={tr("common.sale_price")} required error={errs.price} check={() => (price.trim() ? null : tr("common.enter_sale_price"))}>
          {(id) => (
            <MoneyInput
              id={id}
              placeholder={phone ? "0" : undefined}
              value={price}
              onChange={(v) => {
                setPrice(v);
                clearErr("price");
              }}
            />
          )}
        </PanelRow>
        {seeCost && (
          <div className="uk-sp__calc">
            {markup && markup.bp !== null && <span className="uk-sp__hint">{tr("receipt.markup_line", { sum: formatMoney(markup.sum), bp: formatCount(Math.round(markup.bp / 100)) })}</span>}
            {markup && markup.sum < 0 && (
              <span className="uk-sp__warn" role="status">
                {tr("common.below_cost_by")} {formatMoney(-markup.sum)}
              </span>
            )}
          </div>
        )}
        <PanelRow label={tr("common.place")} error={errs.place}>
          {(id) => (
            <SuggestInput
              id={id}
              options={lists[`${ids}-places`]}
              placeholder={tr("common.start_typing", { code: locations[0]?.code ?? "A1-1" })}
              value={place}
              onChange={(v) => {
                setPlace(v);
                clearErr("place");
              }}
            />
          )}
        </PanelRow>
      </PanelSection>
    </>
  );

  // Поля формы: у компьютера — по разделам, у телефона — в порядке коробки и накладной (ADR-0149).
  const nameField = text(tr("common.name"), ro?.name ?? card.name, (v) => set({ name: v }), { required: true, placeholder: tr("receipt.name_example"), err: "name", max: 160 });
  const factoryField = (
    <>
        {!editable ? (
          <PanelValue label={tr("common.factory_article")} value={ro?.factory_article ?? ""} />
        ) : (
          <>
            <PanelRow label={tr("common.factory_article")} error={near?.length ? tr("receipt.choose_card", { article: card.factory_article.trim() }) : null}>
              {(id) => (
                <input
                  id={id}
                  type="text"
                  value={card.factory_article}
                  placeholder={tr("receipt.as_supplier")}
                  aria-invalid={near?.length ? true : undefined}
                  maxLength={100}
                  onChange={(e) => {
                    set({ factory_article: e.target.value });
                    setNear(null);
                  }}
                  onBlur={() => void checkFactory()}
                />
              )}
            </PanelRow>
            {near !== null && near.length > 0 && (
              <SimilarGoods
                session={session}
                list={near}
                disabled={busy || loading}
                onPick={(p) => void takeSimilar(p)}
                onNew={() => {
                  setNewFor(card.factory_article.trim());
                  setNear(null);
                }}
              />
            )}
          </>
        )}
    </>
  );
  const articleField = (
    <>
        {/* Товар из базы: артикул — значением, без звёздочки, как остальные поля (замечание 408). */}
        {!editable ? (
          <PanelValue label={tr("common.article")} value={ro?.article ?? card.article} />
        ) : (
          <PanelRow
            label={tr("common.article")}
            error={
              articleHit ? (
                <span className="uk-sp__taken">
                  {tr("common.article")} {articleHit.article} {tr("receipt.already_have")}{articleHit.name}»
                  <Button
                    variant="text"
                    onClick={() => {
                      const hit = articleHit;
                      setArticleHit(null);
                      void pick(hit);
                    }}
                  >
                    {tr("receipt.take_found")}
                  </Button>
                </span>
              ) : (
                errs.article
              )
            }
          >
            {(id) => (
              <input
                id={id}
                ref={articleRef}
                type="text"
                value={card.article}
                placeholder={tr("receipt.auto_article")}
                aria-invalid={articleHit ? true : undefined}
                aria-describedby={articleHit ? `${id}-err` : undefined}
                maxLength={40}
                onChange={(e) => {
                  set({ article: e.target.value });
                  setArticleHit(null);
                  clearErr("article");
                }}
                onBlur={() => void checkArticle()}
              />
            )}
          </PanelRow>
        )}
    </>
  );
  const categoryField = (
    <>
        {!editable ? (
          <PanelValue label={tr("common.category")} value={ro?.category ?? refs.categories.find((c) => c.id === card.category_id)?.name ?? ""} />
        ) : (
        <PanelRow label={tr("common.category")} required>
          {(id) => (
            <SelectBox
              id={id}
              value={ro ? "" : card.category_id}
              disabled={!editable}
              onChange={(e) => {
                set({ category_id: e.target.value });
                setRange({ from: "", to: "", half: false });
              }}
            >
              {ro ? (
                <option value="">{ro.category}</option>
              ) : (
                refs.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))
              )}
            </SelectBox>
          )}
        </PanelRow>
        )}
    </>
  );
  const typeField = text(tr("common.type"), ro?.product_type ?? card.type_name, (v) => set({ type_name: v }), { placeholder: tr("receipt.type_example"), list: `${ids}-types`, err: "type", max: 60 });
  const unitField = (
    <>
        {canChooseUnit && editable ? (
          <>
            <PanelRow label={tr("common.unit")}>
              {() => <PickList label={tr("common.unit")} value={unit?.code ?? "pcs"} options={refs.units.map((u): [string, string] => [u.code, u.name_short])} onChange={setUnitChoice} />}
            </PanelRow>
            <span className="uk-sp__note uk-prod-unit-hint">{tr("common.unit_hint")}</span>
          </>
        ) : (
          <div className="uk-sp__row">
            <span className="uk-sp__label">{tr("common.unit")}</span>
            <span className="uk-sp__value">
              <b>
                {unit?.name_short ?? tr("receipt.pcs")} {tr("receipt.by_dash")} {ro ? tr("receipt.of_product") : tr("receipt.of_category", { category: category?.name ?? "" })}
              </b>
              <span>{tr("common.unit_hint")}</span>
            </span>
          </div>
        )}
    </>
  );
  const genderField = choice(tr("common.gender"), ro?.gender ?? card.gender, GENDERS, (v) => set({ gender: v }));
  const seasonField = choice(tr("common.season"), ro?.season ?? card.season, SEASONS, (v) => set({ season: v }));
  const colorField = text(tr("common.color"), ro ? (ro.color ?? "") : card.color, (v) => set({ color: v }), { placeholder: tr("receipt.color_example"), list: `${ids}-colors` });
  const otherFields = (
    <>
        {text(tr("common.material"), ro ? (ro.material ?? "") : card.material, (v) => set({ material: v }), { placeholder: tr("receipt.material_example"), list: `${ids}-materials` })}
        {text(tr("common.brand"), ro ? (ro.brand ?? "") : card.brand, (v) => set({ brand: v }), { placeholder: tr("receipt.brand_example"), list: `${ids}-brands` })}
        {text(tr("common.country"), ro ? (ro.country ?? "") : card.country, (v) => set({ country: v }), { placeholder: tr("receipt.country_example"), list: `${ids}-countries` })}
        {(ro ? ro.attributes : card.attributes).map((a, i) => (
          <div key={i} className={errs[`attr:${i}`] ? "uk-sp__field uk-sp__field--err" : "uk-sp__field"}>
            <div className="uk-sp__charrow">
              <SuggestInput
                aria-label={tr("common.attribute_name")}
                placeholder={tr("receipt.f_name")}
                options={lists[`${ids}-attrs`]}
                value={a.name}
                disabled={!editable}
                onChange={(v) => {
                  set({ attributes: card.attributes.map((x, k) => (k === i ? { ...x, name: v } : x)) });
                  clearErr(`attr:${i}`);
                }}
              />
              <input
                type="text"
                aria-label={tr("common.value")}
                placeholder={tr("receipt.value_word")}
                value={a.value}
                disabled={!editable}
                onChange={(e) => set({ attributes: card.attributes.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)) })}
              />
              {editable && (
                <IconButton label={tr("common.remove_attribute")} onClick={() => set({ attributes: card.attributes.filter((_, k) => k !== i) })}>
                  <Icon name="close" size={18} strokeWidth={2} />
                </IconButton>
              )}
            </div>
            {errs[`attr:${i}`] && (
              <span className="uk-sp__err uk-sp__err--block" role="alert">
                {errs[`attr:${i}`]}
              </span>
            )}
          </div>
        ))}
        {editable && (
          <>
            <Button variant="text" onClick={() => set({ attributes: [...card.attributes, { name: "", value: "" }] })}>
              {tr("common.add_attribute")}
            </Button>
            <span className="uk-sp__note">{tr("common.attribute_hint")}</span>
          </>
        )}
    </>
  );
  const descriptionField = (
    <>
      <PanelSection title={tr("kit.description")}>
        <textarea
          className="uk-sp__textarea"
          rows={3}
          aria-label={tr("kit.description")}
          placeholder={tr("common.description_example")}
          maxLength={4000}
          disabled={!editable}
          value={ro ? (ro.description ?? "") : card.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </PanelSection>
    </>
  );
  const photoField = (
    <>
      {(!ready || photos.length > 0) && (
        <PanelSection title={tr("common.photo")}>
          <PhotoPicker urls={photos} busy={uploading} onAdd={editable ? (f) => void addPhoto(f) : undefined} onRemove={editable ? (i) => setPhotoIds((p) => p.filter((_, k) => k !== i)) : undefined} />
        </PanelSection>
      )}
    </>
  );
  const photoPicker = <PhotoPicker urls={photos} busy={uploading} input={photoInput} onAdd={(f) => void addPhoto(f)} onRemove={(i) => setPhotoIds((p) => p.filter((_, k) => k !== i))} />;
  const searchField = (
          <ProductSearch
            label={tr("receipt.find_in_base")}
            placeholder={tr("receipt.find_in_base_hint")}
            search={(q) => api.searchProducts(session, q)}
            exact={exactGoods}
            keyOf={(p) => p.product_id}
            onPick={(p) => void pick(p)}
            onCode={(code) => void openByCode(code)}
            empty={tr("receipt.not_found_fill")}
            renderRow={(p) => (
              <ProductResult
                name={p.name}
                // С единицей, как в списании и переоценке: «на складе 5 пар» (замечание 53 к b1.6).
                meta={[goodsArticles(p), p.product_type, tr("receipt.on_stock_unit", { unitCode: stockText(p.skus.reduce((a, x) => a + x.qty, 0), p.unit_code) })].filter(Boolean).join(" · ")}
              />
            )}
          />
  );

  return (
    <FormPanel
      doc
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      tools={!phone && found && onEditCard && <ToolButton icon="pencil" label={tr("kit.edit")} text={tr("kit.edit")} popup="dialog" onClick={() => onEditCard(found.card.id)} />}
      dockStart={
        phone && editable
          ? [
              ...(mode.kind === "add" ? [{ icon: "search" as const, label: tr("stock.find_goods"), onClick: () => setFind(true) }, ...(kit.scan ? [{ icon: "barcode" as const, label: tr("stock.scan"), onClick: kit.scan }] : [])] : []),
              { icon: "photo", label: tr("kit.add_photo"), disabled: uploading || photoIds.length >= 4, onClick: () => photoInput.current?.click() },
            ]
          : phone && found && onEditCard
            ? [{ icon: "pencil", label: tr("kit.edit"), onClick: () => onEditCard(found.card.id) }]
            : undefined
      }
      // «Итого: 2 пары» — что считается, видно сразу (замечание 80 к b1.6).
      remove={mode.kind === "edit" ? { label: tr("common.remove_from_doc"), onClick: () => onRemove(mode.productId) } : undefined}
      total={`${total} ${plural(total, forms)}`}
      // Кнопка не гаснет: нажатие показывает все ошибки сразу, курсор — к первой сверху (замечание 168).
      primary={{ label: okLabel, disabled: busy || loading, checksAll: true, onClick: () => void submit() }}
      error={error}
    >
      {/* Товар ещё грузится: заглушка поверх формы, чтобы щелчок не попал в поле, которое сейчас сдвинется (замечание 11). */}
      {loading && (
        <div className="uk-sp__loading" aria-busy="true" aria-label={tr("common.loading_one")}>
          <Skeleton />
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      )}
      {/* Здесь — строка этой приёмки; сам товар целиком — на своей странице (ADR-0088). */}
      {mode.kind === "edit" && ro && (
        <ProductSummary name={ro.name} meta={[goodsArticles(ro), ro.product_type].filter(Boolean).join(" · ")} photo={photos[0]} href={ro.is_draft ? undefined : `#/stock/products/${mode.productId}`} hint={ro.is_draft ? tr("common.card_after_post") : undefined} />
      )}
      {mode.kind === "add" && !mode.scan && !phone && (
        <div className="uk-sp__find">
          {/* Один поиск во всех документах (ADR-0031 п. 4); поле сканирования в фокусе (ТЗ 9.4). */}
          {searchField}
          <span className="uk-sp__note">{note}</span>
        </div>
      )}
      {ready && amounts}
      {!phone || !editable ? (
        <>
          {photoField}
          <PanelSection title={tr("kit.product")}>
            {nameField}
            {factoryField}
            {articleField}
            {categoryField}
            {typeField}
            {unitField}
            {genderField}
            {seasonField}
          </PanelSection>
          <MoreFields names={[tr("common.color"), tr("common.material"), tr("common.brand"), tr("common.country"), tr("kit.description")].join(", ")} filled={Boolean(ro || card.color || card.material || card.brand || card.country || card.description || card.attributes.length)}>
            <PanelSection title={tr("common.attributes")}>
              {colorField}
              {otherFields}
            </PanelSection>
            {descriptionField}
          </MoreFields>
          {!ready && amounts}
        </>
      ) : (
        <>
          <div className="uk-np">
            <div className="uk-np__top">
              {photoPicker}
              <div>
                {factoryField}
                {categoryField}
              </div>
            </div>
            {nameField}
            {twins.length > 0 && Goods && (
              <div className="uk-np__have">
                <b>{tr("receipt.have_in_store")}</b>
                <Goods rows={twins.map((p) => ({ key: p.product_id, title: p.name, sub: goodsArticles(p), value: formatMoney(p.sale_price), photo: null, tag: stockText(p.skus.reduce((a, x) => a + x.qty, 0), p.unit_code), onClick: () => void pick(p) }))} />
              </div>
            )}
          </div>
          <div className="uk-np uk-np--grid">
            {typeField}
            {colorField}
            {seasonField}
            {genderField}
          </div>
          {amounts}
          <MoreFields names={[tr("common.material"), tr("common.brand"), tr("common.country"), tr("common.article"), tr("kit.description")].join(", ")} filled={Boolean(card.material || card.brand || card.country || card.article || card.description || card.attributes.length)}>
            <PanelSection title={tr("common.attributes")}>
              {articleField}
              {unitField}
              {otherFields}
            </PanelSection>
            {descriptionField}
          </MoreFields>
        </>
      )}
      {find && Sheet && (
        <Sheet title={tr("common.find_product")} onClose={() => setFind(false)}>
          <div className="uk-gp__sheet">
            {searchField}
            {kit.scan && (
              <kit.Tool
                icon="barcode"
                label={tr("stock.scan")}
                onClick={() => {
                  setFind(false);
                  kit.scan?.();
                }}
              />
            )}
          </div>
        </Sheet>
      )}
      {askMarkup && (
        <ConfirmDialog
          title={tr("common.are_you_sure")}
          text={askMarkup.join(" ")}
          okLabel={tr("receipt.all_correct")}
          danger={false}
          pin={false}
          onConfirm={async () => {
            setAskMarkup(null);
            markupChecked.current = true;
            await submit();
          }}
          onClose={() => setAskMarkup(null)}
        />
      )}
    </FormPanel>
  );
}
