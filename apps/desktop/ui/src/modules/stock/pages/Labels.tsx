import { useCallback, useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  DataTable,
  Ean13,
  EmptyState,
  ErrorBanner,
  IconButton,
  Icon,
  Select,
  Skeleton,
  TextField,
  Toast,
  formatMoney,
  useScanner,
  type Column,
} from "@retail/ui-kit";
import { api, type LabelItem, type StockProduct } from "../../../api/client";
import { Stepper } from "../AddPanel";
import { errorText, type StockEnv } from "../env";
import { KIND_BY_TYPE, KINDS } from "../kinds";

/** Шаблоны этапа 1 (ТЗ 10.4); размеры — в миллиметрах. */
const TEMPLATES = {
  classic: { title: "Классика", w: 58, h: 40, desc: "название, артикул, размер, цена, штрихкод" },
  bigPrice: { title: "Крупная цена", w: 58, h: 40, desc: "цена крупно, размер, штрихкод" },
  box: { title: "На коробку", w: 58, h: 40, desc: "размер и место крупно, артикул, штрихкод" },
  promo: { title: "Акция", w: 58, h: 40, desc: "старая цена зачёркнута, новая цена" },
  compact: { title: "Компактная", w: 40, h: 30, desc: "цена, размер, штрихкод" },
} as const;
type TemplateKey = keyof typeof TEMPLATES;

interface Row extends LabelItem {
  key: string;
}

/**
 * Печать этикеток (макет Labels, ТЗ 10.4): пачка из проведённого прихода или переоценки, поштучно — сканером
 * (повторный скан +1). Печать — через окно печати системы: термопринтер этикеток с драйвером или лист A4.
 */
export function Labels({ env, docId }: { env: StockEnv; docId: string | null }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [source, setSource] = useState<string | null>(null);
  const [loading, setLoading] = useState(docId !== null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<StockProduct[] | null>(null);
  const [template, setTemplate] = useState<TemplateKey>("classic");
  const [sheet, setSheet] = useState<"thermal" | "a4">("thermal");
  const [preview, setPreview] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);
  // Окружение раздела пересоздаётся при каждой перерисовке (например, при смене ширины окна): загрузка зависит только
  // от сессии и документа — иначе список перезагружался бы и сбрасывал добавленные вручную этикетки.
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;

  const load = useCallback(async () => {
    if (!docId) return;
    setLoading(true);
    setError(null);
    try {
      const [doc, items] = await Promise.all([api.document(session, docId), api.labels(session, docId)]);
      const kind = KIND_BY_TYPE[doc.doc_type];
      setSource(kind ? `Из документа «${KINDS[kind].title} № ${doc.number}»` : null);
      setRows(items.map((i) => ({ ...i, key: i.sku_id })));
      // Переоценка: есть строка со старой ценой (уценка) — «Акция», иначе «Классика» (ADR-0023 п. 3).
      if (doc.doc_type === "revalue") setTemplate(items.some((i) => i.old_price !== null) ? "promo" : "classic");
    } catch (e) {
      const t = errorText(envRef.current, e, "Не удалось загрузить этикетки документа");
      if (t) setError(t);
    } finally {
      setLoading(false);
    }
  }, [session, docId]);

  useEffect(() => {
    void load();
  }, [load]);

  const addOne = (p: StockProduct, skuId: string) => {
    const s = p.skus.find((x) => x.sku_id === skuId);
    if (!s) return;
    setRows((rs) => {
      const i = rs.findIndex((r) => r.sku_id === skuId);
      if (i >= 0) return rs.map((r, j) => (j === i ? { ...r, qty: r.qty + 1 } : r));
      return [
        ...rs,
        {
          key: skuId,
          sku_id: skuId,
          name: p.name,
          article: p.article,
          size_label: s.size_label,
          barcode: s.barcode,
          location_code: p.location_code,
          material: p.material,
          brand: p.brand,
          price: p.sale_price,
          old_price: null,
          qty: 1,
        },
      ];
    });
    setNotice(`+1 этикетка: ${p.name}${s.size_label ? `, размер ${s.size_label}` : ""}`);
  };

  const find = async (q: string, scanned: boolean) => {
    if (q.trim().length < 2) return;
    try {
      const r = await api.searchProducts(env.session, q.trim());
      const byCode = r.flatMap((p) => p.skus.filter((s) => s.barcode === q.trim()).map((s) => [p, s.sku_id] as const));
      if (byCode.length === 1) {
        addOne(byCode[0][0], byCode[0][1]);
        setFound(null);
        setQuery("");
      } else if (scanned && r.length === 0) {
        setNotice("Товар с таким штрихкодом не найден");
      } else {
        setFound(r);
      }
    } catch (e) {
      const t = errorText(env, e, "Не удалось найти товар");
      if (t) setNotice(t);
    }
  };

  useScanner((code) => void find(code, true));

  const total = rows.reduce((n, r) => n + r.qty, 0);
  const shownPreview = rows.find((r) => r.key === preview) ?? rows[0] ?? null;

  const print = async () => {
    const style = document.createElement("style");
    const t = TEMPLATES[template];
    style.textContent =
      sheet === "thermal"
        ? `@page { size: ${t.w}mm ${t.h}mm; margin: 0; }`
        : "@page { size: A4; margin: 8mm; }";
    document.head.appendChild(style);
    try {
      window.print();
    } finally {
      style.remove();
    }
    if (docId) {
      try {
        await api.labelsPrinted(env.session, docId, total);
      } catch (e) {
        const msg = errorText(env, e, "Не удалось отметить печать в документе");
        if (msg) setNotice(msg);
      }
    }
    setToast(`Отправлено на печать: ${total}`);
  };

  const columns: Column<Row>[] = [
    {
      key: "name",
      title: "Товар",
      wrap: true,
      render: (r) => (
        <button type="button" className="link-btn" onClick={() => setPreview(r.key)}>
          {r.name}
          <span className="line-sub">арт. {r.article}</span>
        </button>
      ),
    },
    { key: "size", title: "Размер", align: "center", render: (r) => r.size_label ?? "—" },
    { key: "code", title: "Штрихкод", render: (r) => r.barcode ?? "—" },
    { key: "place", title: "Место", render: (r) => r.location_code ?? "—" },
    { key: "price", title: "Цена", align: "right", render: (r) => formatMoney(r.price) },
    {
      key: "qty",
      title: "Сколько этикеток",
      align: "center",
      render: (r) => (
        <Stepper
          label={`Этикеток: ${r.name} ${r.size_label ?? ""}`}
          value={r.qty}
          onChange={(v) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, qty: v } : x)))}
        />
      ),
    },
    {
      key: "remove",
      title: "",
      align: "center",
      render: (r) => (
        <IconButton label={`Убрать: ${r.name} ${r.size_label ?? ""}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
          <Icon name="close" size={16} />
        </IconButton>
      ),
    },
  ];

  return (
    <div className="labels">
      <header className="doc__head">
        <div>
          <h1 className="doc__h1">Печать этикеток</h1>
          <p className="page__lead">{source ?? "Отсканируйте товар или найдите его — добавится одна этикетка"}</p>
        </div>
      </header>

      <TextField
        label="Сканер или поиск"
        type="search"
        placeholder="Отсканируйте товар или найдите: название, артикул — добавится одна этикетка"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void find(query, false);
        }}
      />
      {notice && <Banner kind="info">{notice}</Banner>}
      {found && (
        <div className="uk-card found-card">
          {found.length === 0 ? (
            <EmptyState text="Ничего не найдено" />
          ) : (
            <ul className="found" aria-label="Найденные товары">
              {found.map((p) => (
                <li key={p.product_id} className="found__row">
                  <span className="found__name">
                    {p.name} <span className="line-sub">арт. {p.article}</span>
                  </span>
                  <span className="found__sizes">
                    {p.skus.map((s) => (
                      <Button key={s.sku_id} variant="secondary" onClick={() => addOne(p, s.sku_id)}>
                        {s.size_label ?? "без размера"}
                      </Button>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <section className="uk-card" aria-label="Что печатаем">
        <div className="section-head">
          <h2 className="section-title">1. Что печатаем</h2>
          {rows.length > 0 && (
            <Button variant="ghost" onClick={() => setRows([])}>
              Очистить список
            </Button>
          )}
        </div>
        {error ? (
          <ErrorBanner message={error} onRetry={() => void load()} />
        ) : loading ? (
          <Skeleton />
        ) : rows.length === 0 ? (
          <EmptyState text="Список пуст. Отсканируйте товар — добавится одна этикетка; повторное сканирование добавит ещё одну" />
        ) : (
          <DataTable caption="Этикетки к печати" columns={columns} rows={rows} rowKey={(r) => r.key} />
        )}
      </section>

      <section className="uk-card labels__setup" aria-label="Вид и принтер">
        <h2 className="section-title">2. Вид и размер</h2>
        <div className="templates" role="radiogroup" aria-label="Вид этикетки">
          {(Object.keys(TEMPLATES) as TemplateKey[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={template === k}
              className="template"
              onClick={() => setTemplate(k)}
            >
              <span className="template__title">{TEMPLATES[k].title}</span>
              <span className="line-sub">
                {TEMPLATES[k].w}×{TEMPLATES[k].h} мм · {TEMPLATES[k].desc}
              </span>
            </button>
          ))}
        </div>
        <Select label="Принтер" value={sheet} onChange={(e) => setSheet(e.target.value as "thermal" | "a4")}>
          <option value="thermal">Термопринтер этикеток (через драйвер системы)</option>
          <option value="a4">Обычный принтер — лист A4 (наклейки)</option>
        </Select>
        {shownPreview && (
          <div className="labels__preview" aria-label="Превью этикетки">
            <LabelView item={shownPreview} template={template} />
            <span className="line-sub">Превью: {shownPreview.name}. Нажмите на товар в списке, чтобы посмотреть другой</span>
          </div>
        )}
      </section>

      <div className="labels__bar">
        <span>
          К печати: <b>{total}</b> · {TEMPLATES[template].title}
        </span>
        <Button variant="primary" disabled={total === 0} onClick={() => void print()}>
          <Icon name="print" size={18} /> Печать · {total}
        </Button>
      </div>

      <div className={`print-area print-area--${sheet}`} aria-hidden="true">
        {rows.flatMap((r) => Array.from({ length: r.qty }, (_, i) => <LabelView key={`${r.key}-${i}`} item={r} template={template} />))}
      </div>
      {toast && <Toast message={toast} onDone={clearToast} />}
    </div>
  );
}

/** Одна этикетка по шаблону; размеры — в мм, чтобы печать совпала с размером этикетки. */
export function LabelView({ item, template }: { item: LabelItem; template: TemplateKey }) {
  const t = TEMPLATES[template];
  const code = item.barcode ? <Ean13 code={item.barcode} height={30} /> : null;
  return (
    <div className={`label label--${template}`} style={{ width: `${t.w}mm`, height: `${t.h}mm` }}>
      {template === "classic" && (
        <>
          <span className="label__name">{item.name}</span>
          <span className="label__meta">
            арт. {item.article}
            {item.size_label ? ` · р. ${item.size_label}` : ""}
          </span>
          <span className="label__price">{formatMoney(item.price)}</span>
        </>
      )}
      {template === "bigPrice" && (
        <>
          <span className="label__price label__price--big">{formatMoney(item.price)}</span>
          {item.size_label && <span className="label__meta">Размер {item.size_label}</span>}
        </>
      )}
      {template === "box" && (
        <>
          <span className="label__big">
            {item.size_label ?? "—"}
            {item.location_code ? ` · ${item.location_code}` : ""}
          </span>
          <span className="label__meta">арт. {item.article}</span>
        </>
      )}
      {template === "promo" && (
        <>
          <span className="label__name">{item.name}</span>
          {item.old_price !== null && item.old_price !== item.price && <s className="label__old">{formatMoney(item.old_price)}</s>}
          <span className="label__price label__price--big">{formatMoney(item.price)}</span>
        </>
      )}
      {template === "compact" && (
        <span className="label__meta">
          <b>{formatMoney(item.price)}</b>
          {item.size_label ? ` · р. ${item.size_label}` : ""}
        </span>
      )}
      {code}
    </div>
  );
}
