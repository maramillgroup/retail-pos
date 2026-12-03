import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Banner,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorBanner,
  Icon,
  IconButton,
  Menu,
  ShareSheet,
  Skeleton,
  StatusPill,
  Toast,
  ToolButton,
  buildXlsx,
  downloadFile,
  formatMoney,
  formatPercentBp,
  isoToRu,
  useScanner,
  XLSX_MIME,
  type Cell,
  type Column,
  type ConfirmBy,
} from "@retail/ui-kit";
import {
  api,
  RequestError,
  type DocKind,
  type DocumentInput,
  type DocumentView,
  type HistoryEntry,
  type LineView,
  type NewProductInput,
  type References,
  type SupplierView,
  type ZoneView,
} from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, stockHref } from "../kinds";
import { HeaderPanel } from "../panels/HeaderPanel";
import { LinePanel, type AddedLine } from "../panels/LinePanel";
import { usePhoto } from "../photos";
import { percentBp, qtyUnits, shortDateTime, statusKind, statusText, unitForms } from "../view";

/** Строка черновика на экране: поля для сервера + подписи. */
export interface LineDraft {
  key: string;
  sku_id: string;
  product_id: string;
  name: string;
  article: string;
  size_label: string | null;
  unit_code: string;
  qty: number;
  unit_cost: number | null;
  sale_price: number | null;
  new_price: number | null;
  location_id: string | null;
  location_code: string | null;
  reason_id: string | null;
  reason_text: string | null;
  comment: string | null;
  photo_file_id: string | null;
  product_photo_id: string | null;
  supplier_name: string | null;
  change_bp: number | null;
  /** Сумма строки от сервера (после сохранения). */
  amount: number | null;
}

export interface Header {
  doc_date: string;
  supplier_id: string | null;
  supplier_doc_no: string;
  supplier_doc_date: string;
  reason_id: string | null;
  comment: string;
}

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";
type PanelState = { mode: "add"; code?: string } | { mode: "edit"; productId: string } | { mode: "header" } | null;

function linesFrom(d: DocumentView): LineDraft[] {
  return d.lines.map((l: LineView) => ({
    key: l.id,
    sku_id: l.sku_id,
    product_id: l.product_id,
    name: l.name,
    article: l.article,
    size_label: l.size_label,
    unit_code: l.unit_code,
    qty: l.qty,
    unit_cost: l.unit_cost,
    sale_price: l.sale_price,
    new_price: l.new_price,
    location_id: l.location_id,
    location_code: l.location_code,
    reason_id: l.reason_id,
    reason_text: l.reason_text,
    comment: l.comment,
    photo_file_id: l.photo_file_id,
    product_photo_id: l.product_photo_id,
    supplier_name: l.supplier_name,
    change_bp: l.change_bp,
    amount: l.amount,
  }));
}

function headerFrom(d: DocumentView): Header {
  return {
    doc_date: d.doc_date,
    supplier_id: d.supplier_id,
    supplier_doc_no: d.supplier_doc_no ?? "",
    supplier_doc_date: d.supplier_doc_date ?? "",
    reason_id: d.reason_id,
    comment: d.comment ?? "",
  };
}

function toInput(h: Header, lines: LineDraft[], version: number): DocumentInput {
  return {
    version,
    doc_date: h.doc_date,
    supplier_id: h.supplier_id,
    supplier_doc_no: h.supplier_doc_no || null,
    supplier_doc_date: h.supplier_doc_date || null,
    reason_id: h.reason_id,
    comment: h.comment || null,
    lines: lines.map((l) => ({
      sku_id: l.sku_id,
      qty: l.qty,
      unit_cost: l.unit_cost,
      sale_price: l.sale_price,
      new_price: l.new_price,
      location_id: l.location_id,
      reason_id: l.reason_id,
      reason_text: l.reason_text,
      comment: l.comment,
      photo_file_id: l.photo_file_id,
    })),
  };
}

const ACTION_TEXT: Record<string, string> = {
  create: "Создание",
  post: "Проведение",
  unpost: "Отмена проведения",
  delete: "Удаление",
  print: "Печать этикеток",
};
const CONFIRM_TEXT: Record<string, string> = { pin: "PIN-код", badge: "Бейдж", none: "—" };

/** «Проведён 18.11 в 14:20». */
function postedText(docType: string, iso: string): string {
  const [date, time] = shortDateTime(iso).split(", ");
  return `${statusText(docType, "posted")} ${date} в ${time}`;
}

/** Документ склада (макеты Receipt / ReceiptDone, WriteoffDoc / WriteoffDone, RevalueDoc / RevalueDone). */
export function DocPage({ env, kind, id }: { env: StockEnv; kind: DocKind; id: string }) {
  const info = KINDS[kind];
  const [doc, setDoc] = useState<DocumentView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [header, setHeader] = useState<Header | null>(null);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [refs, setRefs] = useState<References | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [dialog, setDialog] = useState<"post" | "unpost" | "delete" | null>(null);
  const [panel, setPanel] = useState<PanelState>(null);
  const [share, setShare] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [historyHidden, setHistoryHidden] = useState<string[]>([]);

  const version = useRef(0);
  const edits = useRef(0);
  const headerRef = useRef<Header | null>(null);
  const linesRef = useRef<LineDraft[]>([]);
  headerRef.current = header;
  linesRef.current = lines;

  const title = doc ? `${info.title} № ${doc.number}` : info.title;
  useCrumbs([{ label: "Склад", href: stockHref("receipts") }, { label: info.tab, href: stockHref(kind) }, { label: title }]);

  const adopt = useCallback((d: DocumentView) => {
    version.current = d.version;
    setDoc(d);
    setHeader(headerFrom(d));
    setLines(linesFrom(d));
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      setHistory(await api.history(env.session, id));
    } catch {
      setHistory([]);
    }
  }, [env.session, id]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await api.document(env.session, id);
      if (d.doc_type !== info.docType) {
        setLoadError("Документ не найден");
        return;
      }
      adopt(d);
      setSaveState("saved");
      void loadHistory();
      const [r, s, z] = await Promise.all([
        api.references(env.session),
        api.suppliers(env.session).catch(() => [] as SupplierView[]),
        api.locations(env.session).catch(() => [] as ZoneView[]),
      ]);
      setRefs(r);
      setSuppliers(s);
      setZones(z);
    } catch (e) {
      if (e instanceof RequestError && e.status === 404) setLoadError("Документ не найден");
      else {
        const t = errorText(env, e, "Не удалось загрузить документ");
        if (t) setLoadError(t);
      }
    }
  }, [env, id, info.docType, adopt, loadHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(async () => {
    const h = headerRef.current;
    if (!h) return;
    const mine = edits.current;
    setSaveState("saving");
    setSaveError(null);
    try {
      const d = await api.saveDocument(env.session, kind, id, toInput(h, linesRef.current, version.current));
      version.current = d.version;
      setDoc(d);
      if (edits.current === mine) {
        setLines(linesFrom(d));
        setSaveState("saved");
      } else {
        setSaveState("dirty");
      }
    } catch (e) {
      if (e instanceof RequestError && e.code === "conflict") {
        setSaveState("conflict");
        setSaveError(e.message);
      } else {
        setSaveState("error");
        setSaveError(errorText(env, e, "Не удалось сохранить"));
      }
    }
  }, [env, kind, id]);

  // Автосохранение через 2 секунды после изменения (ТЗ 7.1).
  useEffect(() => {
    if (saveState !== "dirty") return;
    const t = window.setTimeout(() => void save(), 2000);
    return () => window.clearTimeout(t);
  }, [saveState, lines, header, save]);

  const clearToast = useCallback(() => setToast(null), []);
  const closePanel = useCallback(() => setPanel(null), []);
  const forms = useMemo(() => unitForms(refs), [refs]);

  const touch = () => {
    edits.current += 1;
    setSaveState("dirty");
  };

  const draft = doc?.status === "draft";
  const editable = Boolean(draft && can(env, info.draft));

  // Скан товара на документе — сразу окно позиции с этим товаром (ТЗ 8.8).
  useScanner((code) => {
    if (editable && panel === null) setPanel({ mode: "add", code });
  });

  /** Сохранить несохранённое перед проведением, новым товаром или удалением. */
  const flush = async () => {
    if (saveState === "dirty" || saveState === "error") await save();
  };

  /** Позиции товара из панели: заменяют прежние строки этого товара. */
  const applyLines = (productId: string, added: AddedLine[]) => {
    setLines((ls) => {
      const firstAt = ls.findIndex((l) => l.product_id === productId);
      const fresh: LineDraft[] = added.map((a) => ({
        ...a,
        key: ls.find((l) => l.sku_id === a.sku_id)?.key ?? `new-${a.sku_id}`,
        amount: null,
        change_bp: null,
        supplier_name: null,
      }));
      if (firstAt < 0) return [...ls, ...fresh];
      const others = ls.filter((l) => l.product_id !== productId);
      return [...others.slice(0, firstAt), ...fresh, ...others.slice(firstAt)];
    });
    touch();
    setPanel(null);
  };

  const removeProduct = (productId: string) => {
    setLines((ls) => ls.filter((l) => l.product_id !== productId));
    touch();
    setPanel(null);
  };

  const addNewProduct = async (p: Omit<NewProductInput, "version">) => {
    await flush();
    const d = await api.addNewProduct(env.session, id, { ...p, version: version.current });
    adopt(d);
    setSaveState("saved");
    setPanel(null);
    setToast(`Товар «${p.name}» добавлен в приход`);
  };

  const confirmation = (by: ConfirmBy) =>
    by.by === "pin" ? { by: "pin" as const, pin: by.pin, user_id: by.user_id } : { by: "badge" as const, code: by.code };

  const post = async (by: ConfirmBy) => {
    const d = await api.postDocument(env.session, kind, id, confirmation(by));
    adopt(d);
    setSaveState("saved");
    setDialog(null);
    void loadHistory();
  };

  const unpost = async (by: ConfirmBy, reason: string) => {
    const d = await api.unpostDocument(env.session, id, confirmation(by), reason);
    adopt(d);
    setSaveState("saved");
    setDialog(null);
    setToast("Проведение отменено — документ снова черновик");
    void loadHistory();
  };

  const remove = async () => {
    try {
      await api.deleteDocument(env.session, kind, id);
      window.location.hash = stockHref(kind);
    } catch (e) {
      setDialog(null);
      const t = errorText(env, e, "Не удалось удалить");
      if (t) setSaveError(t);
    }
  };

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc || !header) {
    return (
      <div className="uk-card skeleton-rows" aria-busy="true">
        <Skeleton width="40%" />
        <Skeleton />
        <Skeleton />
      </div>
    );
  }

  const supplierName = suppliers.find((s) => s.id === header.supplier_id)?.name ?? doc.supplier_name;
  const reasonName = refs?.reasons.find((r) => r.id === header.reason_id)?.name;
  const meta = [
    isoToRu(header.doc_date),
    kind === "receipts" ? supplierName ?? "поставщик не указан" : null,
    kind === "revaluations" ? reasonName ?? "причина не выбрана" : null,
    qtyUnits(doc.qty_units, forms) || null,
    draft ? null : "только просмотр",
  ]
    .filter(Boolean)
    .join(" · ");

  const savedText =
    saveState === "saving" ? "Сохраняется…" : saveState === "dirty" ? "Есть изменения" : `Сохранено · ${shortDateTime(doc.updated_at).split(", ")[1] ?? ""}`;

  const productCell: Column<LineDraft> = { key: "name", title: "Товар", render: (l) => <ProductCell session={env.session} line={l} /> };
  const bold = (key: string, title: string, get: (l: LineDraft) => string): Column<LineDraft> => ({ key, title, render: (l) => <b>{get(l)}</b> });
  const money = (key: string, title: string, get: (l: LineDraft) => number | null, strong = false): Column<LineDraft> => ({
    key,
    title,
    render: (l) => {
      const v = get(l);
      const t = v === null ? "—" : formatMoney(v);
      return strong ? <b>{t}</b> : t;
    },
  });
  const amountCell = (title: string, sign: 1 | -1, signed = false): Column<LineDraft> => ({
    key: "amount",
    title,
    align: "right",
    render: (l) =>
      l.amount === null ? (
        <span className="muted">{saveState === "saved" ? "—" : "…"}</span>
      ) : (
        <b className={sign < 0 || l.amount < 0 ? "neg" : undefined}>{formatMoney(sign * l.amount, signed)}</b>
      ),
  });
  const removeCell: Column<LineDraft> = {
    key: "remove",
    title: "",
    align: "center",
    render: (l) => (
      <IconButton
        label={`Убрать из документа: ${l.name} ${l.size_label ?? ""}`}
        onClick={() => {
          setLines((ls) => ls.filter((x) => x.key !== l.key));
          touch();
        }}
      >
        <Icon name="close" size={16} />
      </IconButton>
    ),
  };
  const place: Column<LineDraft> = { key: "place", title: "Место", render: (l) => l.location_code ?? "—" };
  const reasonOf = (l: LineDraft) => refs?.reasons.find((x) => x.id === l.reason_id)?.name ?? null;

  const columns: Column<LineDraft>[] =
    kind === "receipts"
      ? [
          productCell,
          bold("size", "Размер", (l) => l.size_label ?? "—"),
          bold("qty", "Кол-во", (l) => String(l.qty)),
          place,
          money("cost", "Закупочная цена", (l) => l.unit_cost),
          money("price", "Цена продажи", (l) => l.sale_price),
          amountCell("Сумма закупа", 1),
        ]
      : kind === "writeoffs"
        ? [
            productCell,
            bold("size", "Размер", (l) => l.size_label ?? "—"),
            bold("qty", "Кол-во", (l) => String(l.qty)),
            place,
            { key: "supplier", title: "Поставщик", render: (l) => l.supplier_name ?? "—" },
            {
              key: "reason",
              title: "Причина",
              render: (l) => {
                const r = reasonOf(l);
                return r ? <StatusPill kind="warn">{r[0].toUpperCase() + r.slice(1)}</StatusPill> : "—";
              },
            },
            { key: "photo", title: "Фото", render: (l) => (l.photo_file_id ? "1 фото" : "—") },
            amountCell("Себестоимость", -1),
          ]
        : [
            productCell,
            bold("size", "Размер", (l) => l.size_label ?? "—"),
            bold("qty", "Кол-во", (l) => String(l.qty)),
            place,
            money("was", "Было", (l) => l.sale_price),
            money("now", "Стало", (l) => l.new_price, true),
            {
              key: "pct",
              title: "Изменение",
              render: (l) => (l.change_bp === null ? "—" : <StatusPill kind={l.change_bp < 0 ? "warn" : "ok"}>{percentBp(l.change_bp)}</StatusPill>),
            },
            amountCell("Сумма изменения", 1, true),
          ];
  if (editable) columns.push(removeCell);

  const historyCols: Column<HistoryEntry>[] = [
    { key: "at", title: "Дата и время", render: (h) => shortDateTime(h.at) },
    { key: "what", title: "Действие", render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: "Сотрудник", render: (h) => h.author || "—" },
    { key: "conf", title: "Подтверждение", render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", title: "Комментарий", wrap: true, render: (h) => h.comment ?? "—" },
  ];

  const exportLines = () => {
    const cols = columns.filter((c) => c.key !== "remove" && !hidden.includes(c.key));
    const rows: Cell[][] = lines.map((l) =>
      cols.map((c): Cell => {
        switch (c.key) {
          case "name":
            return `${l.name} (арт. ${l.article})`;
          case "size":
            return l.size_label ?? "";
          case "qty":
            return l.qty;
          case "place":
            return l.location_code ?? "";
          case "cost":
            return l.unit_cost === null ? null : Math.round(l.unit_cost / 100);
          case "price":
          case "was":
            return l.sale_price === null ? null : Math.round(l.sale_price / 100);
          case "now":
            return l.new_price === null ? null : Math.round(l.new_price / 100);
          case "amount":
            return l.amount === null ? null : Math.round(l.amount / 100);
          case "supplier":
            return l.supplier_name ?? "";
          case "reason":
            return reasonOf(l) ?? "";
          case "pct":
            return l.change_bp === null ? null : Math.round(l.change_bp / 100);
          case "photo":
            return l.photo_file_id ? "1 фото" : "";
          default:
            return "";
        }
      }),
    );
    downloadFile(`${title}.xlsx`, buildXlsx(title, cols.map((c) => c.title), rows), XLSX_MIME);
  };

  const columnsMenu = (cols: { key: string; title: string }[], hiddenKeys: string[], setKeys: (k: string[]) => void) => (
    <Menu button={(open, toggle) => <ToolButton icon="gear" label="Столбцы: показать, скрыть" aria-haspopup="menu" aria-expanded={open} onClick={toggle} />}>
      {() => (
        <div className="uk-menu__cols">
          <span className="uk-menu__title">Столбцы</span>
          {cols
            .filter((c) => c.title)
            .map((c) => (
              <label key={c.key} className="uk-menu__check">
                <input
                  type="checkbox"
                  checked={!hiddenKeys.includes(c.key)}
                  onChange={(e) => setKeys(e.target.checked ? hiddenKeys.filter((k) => k !== c.key) : [...hiddenKeys, c.key])}
                />
                {c.title}
              </label>
            ))}
        </div>
      )}
    </Menu>
  );

  const editingProduct = panel?.mode === "edit" ? lines.filter((l) => l.product_id === panel.productId) : [];

  return (
    <div className="doc">
      <header className="doc__head">
        <div className="doc__headline">
          <div className="doc__title">
            <h1 className="doc__h1">{title}</h1>
            <StatusPill kind={statusKind(doc.status)}>{statusText(doc.doc_type, doc.status)}</StatusPill>
          </div>
          {editable ? (
            <button type="button" className="doc__meta-btn" title="Изменить: дата, поставщик, накладная, комментарий" onClick={() => setPanel({ mode: "header" })}>
              {meta}
              <Icon name="chevronDown" size={14} />
            </button>
          ) : (
            <span className="doc__meta">{meta}</span>
          )}
        </div>
        <div className="doc__actions">
          {editable && (
            <span className="doc__saved" role="status">
              {savedText}
            </span>
          )}
          {draft && can(env, info.post) && (
            <ToolButton
              icon="checkCircle"
              kind="primary"
              label="Провести"
              title={lines.length === 0 ? "Добавьте хотя бы один товар" : saveState === "conflict" ? "Документ изменили на другом компьютере — откройте заново" : "Провести"}
              disabled={lines.length === 0 || saveState === "conflict"}
              onClick={() => void flush().then(() => setDialog("post"))}
            />
          )}
          {!draft && kind !== "writeoffs" && can(env, "stock.labels.print") && (
            <a className="uk-tool" href={stockHref("labels", doc.id)} aria-label="Печать этикеток" title="Печать этикеток">
              <Icon name="tag" />
            </a>
          )}
          <ToolButton icon="share" label="Поделиться: печать, PDF, Excel" aria-haspopup="dialog" onClick={() => setShare(true)} />
          {draft && can(env, info.draft) && !doc.posted_at && <ToolButton icon="trash" kind="danger" label="Удалить черновик" onClick={() => setDialog("delete")} />}
          {!draft && can(env, "stock.unpost") && <ToolButton icon="xCircle" kind="danger" label="Отменить проведение" onClick={() => setDialog("unpost")} />}
        </div>
      </header>

      {saveState === "conflict" && (
        <Banner kind="warn" action={<Button variant="ghost" onClick={() => void load()}>Открыть заново</Button>}>
          {saveError}
        </Banner>
      )}
      {saveState === "error" && saveError && (
        <Banner kind="error" action={<Button variant="ghost" onClick={() => void save()}>Повторить</Button>}>
          {saveError}. Изменения не потеряны
        </Banner>
      )}
      {!draft && doc.posted_at && (
        <div className="doc__done" role="status">
          <strong>{postedText(doc.doc_type, doc.posted_at)}.</strong>{" "}
          {kind === "receipts" ? "Остатки увеличены, товары в продаже." : kind === "writeoffs" ? "Остатки уменьшены." : "Цены продажи изменены — напечатайте этикетки с новой ценой."}
        </div>
      )}
      {draft && doc.unpost_reason && <Banner kind="warn">Проведение отменено: {doc.unpost_reason}</Banner>}

      <section className="uk-card" aria-label="Позиции">
        <div className="section-head">
          <h2 className="section-title">Позиции · {lines.length}</h2>
          <div className="section-head__tools">
            {editable && <ToolButton icon="plus" kind="primary" label="Добавить товар" disabled={!refs} onClick={() => setPanel({ mode: "add" })} />}
            {columnsMenu(columns, hidden, setHidden)}
          </div>
        </div>
        {lines.length === 0 ? (
          <EmptyState text={editable ? "Позиций пока нет. Отсканируйте товар или нажмите «+ Добавить товар»" : "В документе нет позиций"} />
        ) : (
          <DataTable
            caption="Позиции документа"
            columns={columns}
            hidden={hidden}
            rows={lines}
            rowKey={(l) => l.key}
            onRowClick={(l) => setPanel({ mode: "edit", productId: l.product_id })}
            rowLabel={(l) => `${l.name}, размер ${l.size_label ?? "—"}`}
            minWidth={960}
          />
        )}
      </section>

      <section className="uk-card doc__totals" aria-label="Итоги">
        {saveState !== "saved" && <span className="doc__totals-note">Итоги обновятся после сохранения</span>}
        <Total label="Количество" value={String(doc.total_qty)} />
        {kind === "receipts" && (
          <>
            {doc.total_cost !== null && <Total label="Сумма закупа" value={formatMoney(doc.total_cost)} />}
            <Total label="В ценах продажи" value={formatMoney(doc.total_sale)} />
            {doc.markup_bp !== null && <Total label="Наценка" value={formatPercentBp(doc.markup_bp)} />}
          </>
        )}
        {kind === "writeoffs" && doc.total_cost !== null && <Total label="По себестоимости" value={formatMoney(-doc.total_cost)} />}
        {kind === "revaluations" && (
          <>
            <Total label="Было в ценах продажи" value={formatMoney(doc.total_sale)} />
            <Total label="Стало" value={formatMoney(doc.total_sale_new ?? doc.total_sale)} />
            <Total label="Изменение" value={formatMoney(doc.total_change ?? 0, true)} />
          </>
        )}
      </section>

      <section className="uk-card" aria-label="История">
        <div className="section-head">
          <h2 className="section-title">История</h2>
          {columnsMenu(historyCols, historyHidden, setHistoryHidden)}
        </div>
        {history === null ? (
          <Skeleton />
        ) : history.length === 0 ? (
          <EmptyState text="Записей пока нет" />
        ) : (
          <DataTable caption="История документа" columns={historyCols} hidden={historyHidden} rows={history} rowKey={(h) => `${h.at}-${h.action}`} />
        )}
      </section>

      {panel?.mode === "header" && (
        <HeaderPanel
          kind={kind}
          header={header}
          suppliers={suppliers}
          reasons={(refs?.reasons ?? []).filter((r) => r.operation === "revalue")}
          onChange={(patch) => {
            setHeader((h) => (h ? { ...h, ...patch } : h));
            touch();
          }}
          onClose={closePanel}
        />
      )}
      {(panel?.mode === "add" || panel?.mode === "edit") && refs && (
        <LinePanel
          env={env}
          kind={kind}
          refs={refs}
          zones={zones}
          header={header}
          initialCode={panel.mode === "add" ? panel.code : undefined}
          editing={panel.mode === "edit" ? editingProduct : null}
          readOnly={!editable}
          onReasonChange={(reasonId) => {
            setHeader((h) => (h ? { ...h, reason_id: reasonId } : h));
            touch();
          }}
          onClose={closePanel}
          onApply={applyLines}
          onRemove={removeProduct}
          onNewProduct={kind === "receipts" ? addNewProduct : undefined}
        />
      )}
      {share && (
        <ShareSheet
          title={title}
          subtitle={meta}
          onPrint={() => {
            setShare(false);
            window.setTimeout(() => window.print(), 50);
          }}
          onExcel={() => {
            exportLines();
            setShare(false);
          }}
          extra={
            !draft && kind !== "writeoffs" && can(env, "stock.labels.print") ? (
              <a className="uk-sheet__act" href={stockHref("labels", doc.id)}>
                <Icon name="tag" />
                Этикетки
              </a>
            ) : undefined
          }
          onClose={() => setShare(false)}
        />
      )}
      {dialog === "post" && (
        <ConfirmDialog
          title={`Провести ${info.accusative} № ${doc.number}?`}
          text={
            kind === "receipts"
              ? `Остатки увеличатся на ${doc.total_qty}, цены продажи товаров обновятся.`
              : kind === "writeoffs"
                ? `Остатки уменьшатся на ${doc.total_qty}. Себестоимость — по партиям, сначала самые старые.`
                : "Цены продажи товаров изменятся."
          }
          okLabel="Провести"
          danger={false}
          onConfirm={post}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "unpost" && (
        <ConfirmDialog
          title={`Отменить проведение: ${title}?`}
          text="Документ станет черновиком, движения товара сторнируются."
          okLabel="Отменить проведение"
          reasonLabel="Причина отмены"
          onConfirm={unpost}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "delete" && (
        <Dialog title={`Удалить черновик: ${title}?`} onClose={() => setDialog(null)}>
          <p className="uk-confirm__text">
            {kind === "receipts" ? "Новые товары, заведённые в этом черновике, удалятся вместе с ним." : "Черновик удалится без следа в остатках."}
          </p>
          <div className="uk-dialog__actions">
            <Button onClick={() => setDialog(null)}>Отмена</Button>
            <Button variant="danger" onClick={() => void flush().then(remove)}>
              Удалить
            </Button>
          </div>
        </Dialog>
      )}
      {toast && <Toast message={toast} onDone={clearToast} />}
    </div>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <span className="total">
      <span className="total__label">{label}:</span> <span className="total__value uk-num">{value}</span>
    </span>
  );
}

/** Ячейка «Товар»: миниатюра главного фото, название, артикул (макеты документов). */
function ProductCell({ session, line }: { session: string; line: LineDraft }) {
  const photo = usePhoto(session, line.product_photo_id);
  return (
    <span className="line-product">
      <span className="line-thumb" aria-hidden="true">
        {photo && <img src={photo} alt="" />}
      </span>
      <span className="line-name">
        <b>{line.name}</b>
        <span className="line-sub">арт. {line.article}</span>
      </span>
    </span>
  );
}
