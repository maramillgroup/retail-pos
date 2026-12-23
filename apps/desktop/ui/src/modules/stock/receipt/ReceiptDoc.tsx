import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  DocActions,
  formatDateTime,
  SizePills,
  buildXlsx,
  ColumnsMenu,
  ConfirmDialog,
  DataTable,
  DocHeader,
  DocSection,
  DocStatus,
  DocTotals,
  DoneBanner,
  outputFile,
  ErrorBanner,
  formatMoney,
  formatPercentBp,
  Icon,
  outputSheet,
  plural,
  ProductCell,
  ShareDialog,
  ShareSheet,
  sheetPaper,
  Skeleton,
  ToolButton,
  useScanner,
  XLSX_MIME,
  type Column,
  type ConfirmBy,
  type ShareSettings,
  DocumentScreen,
  ScreenLoading,
  IconButton,
  Button,
  Banner,
} from "@retail/ui-kit";
import { showNotice } from "../../../app/notice";
import {
  api,
  RequestError,
  type DocumentInput,
  type DocumentView,
  type HistoryEntry,
  type LineView,
  type NewProductInput,
  type References,
  type Suggestions,
  type SupplierView,
  type ZoneView,
} from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { prefs, type ListView } from "../../../app/prefs";
import { can, errorText, type StockEnv } from "../env";
import { useUndoRemove } from "../undo";
import { useDropEmptyDraft } from "../drafts";
import { KINDS, docTitle, hashParam, lineNote, numSuffix, stockHref } from "../kinds";
import { dmy } from "../pages/ReceiptList";
import { HeadPanel, type Head } from "./HeadPanel";
import { usePhotos } from "./photos";
import { ProductPanel, type ExistingLine, type PanelMode } from "./ProductPanel";
import { ProductView } from "./ProductView";
import { PrintArea } from "../../../app/PrintArea";

/**
 * Приход (макеты Receipt и ReceiptDone; ТЗ 7.1, 9.4; ADR-0013, ADR-0015): шапка со строкой «дата · поставщик ·
 * пар» (открывает панель шапки), позиции, итоги, история. Черновик сохраняется сам; проведение — с PIN или
 * бейджем. Строка позиции открывает панель «Изменить товар».
 */

const INFO = KINDS.receipts;

interface Line extends ExistingLine {
  key: string;
  product_id: string;
  name: string;
  article: string;
  size_label: string | null;
  photo: string | null;
  amount: number | null;
  /** Закупочная цена не указана (загрузка из Excel, ADR-0028 п. 4). */
  cost_unknown?: boolean;
}

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

function linesFrom(d: DocumentView): Line[] {
  return d.lines.map((l: LineView) => ({
    key: l.id,
    sku_id: l.sku_id,
    product_id: l.product_id,
    name: l.name,
    article: l.article,
    size_label: l.size_label,
    photo: l.product_photo_id,
    qty: l.qty,
    unit_cost: l.unit_cost,
    sale_price: l.sale_price,
    location_id: l.location_id,
    amount: l.amount,
    cost_unknown: l.cost_unknown,
  }));
}

function headFrom(d: DocumentView): Head {
  return {
    doc_date: d.doc_date,
    supplier_id: d.supplier_id,
    supplier_doc_no: d.supplier_doc_no ?? "",
    supplier_doc_date: d.supplier_doc_date ?? "",
    comment: d.comment ?? "",
  };
}

function toInput(h: Head, lines: Line[], version: number): DocumentInput {
  return {
    version,
    doc_date: h.doc_date,
    supplier_id: h.supplier_id,
    supplier_doc_no: h.supplier_doc_no || null,
    supplier_doc_date: h.supplier_doc_date || null,
    reason_id: null,
    comment: h.comment || null,
    lines: lines.map((l) => ({
      sku_id: l.sku_id,
      qty: l.qty,
      unit_cost: l.unit_cost,
      sale_price: l.sale_price,
      new_price: null,
      location_id: l.location_id,
      reason_id: null,
      reason_text: null,
      comment: null,
      photo_file_ids: [],
    })),
  };
}

export const ACTION_TEXT: Record<string, string> = {
  create: "Создание",
  update: "Изменение",
  post: "Проведение",
  unpost: "Отмена проведения",
  delete: "Удаление",
  print: "Печать этикеток",
};
export const CONFIRM_TEXT: Record<string, string> = { pin: "PIN-код", badge: "Бейдж", none: "—" };

/**
 * «Сохранено · 17:52» — время последнего сохранения в часовом поясе компьютера; не сегодня — с датой
 * «17.12.2026, 23:22» (замечание 20 к b1.5).
 */
/** «Черновик будет удалён…» и какие новые товары уйдут вместе с ним (замечания 66, 105 к b1.6). */
function deleteText(lines: { product_id: string; name: string; new_in_draft: boolean }[]): string {
  const names = [...new Map(lines.filter((l) => l.new_in_draft).map((l) => [l.product_id, l.name])).values()];
  return names.length
    ? `Черновик будет удалён. Остатки не изменятся. Будут удалены новые товары (${names.length}): ${names.join("; ")}.`
    : "Черновик будет удалён. Остатки не изменятся.";
}

export function hhmm(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() !== now.toDateString()) return formatDateTime(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** Дата и время — один формат во всей программе: «17.12.2026, 14:45» (замечание 2 к b1.4). */
export function shortDateTime(iso: string): string {
  return formatDateTime(iso);
}

export function ReceiptDoc({ env, id }: { env: StockEnv; id: string }) {
  const session = env.session;
  const [doc, setDoc] = useState<DocumentView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [head, setHead] = useState<Head | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [refs, setRefs] = useState<References | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestions>({ colors: [], materials: [], brands: [], countries: [], attribute_names: [] });
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [dialog, setDialog] = useState<"post" | "no-supplier" | "unpost" | "delete" | null>(null);
  /** Почему отменить проведение нельзя — узнаётся при открытии окна (ADR-0017). */
  const [unpostBlocked, setUnpostBlocked] = useState<string | null>(null);
  // Что будет с ценами при отмене (ADR-0036 п. 5).
  const [unpostNotes, setUnpostNotes] = useState<string[]>([]);
  const [panel, setPanel] = useState<PanelMode | null>(null);
  const [headPanel, setHeadPanel] = useState(false);
  const [share, setShare] = useState(false);
  const [printing, setPrinting] = useState<ShareSettings | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Окружение раздела пересоздаётся при каждой перерисовке — загрузка зависит только от сессии и документа.
  const envRef = useRef(env);
  envRef.current = env;
  const autoHead = useRef(false);
  const version = useRef(0);
  const edits = useRef(0);
  const headRef = useRef<Head | null>(null);
  const linesRef = useRef<Line[]>([]);
  headRef.current = head;
  linesRef.current = lines;

  const adopt = useCallback((d: DocumentView) => {
    version.current = d.version;
    setDoc(d);
    setHead(headFrom(d));
    setLines(linesFrom(d));
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      // Старые записи сверху: «Создание → Проведение → Печать этикеток» (макет ReceiptDone).
      setHistory((await api.history(env.session, id)).sort((a, b) => a.at.localeCompare(b.at)));
    } catch {
      setHistory([]);
    }
  }, [env.session, id]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await api.document(session, id);
      if (d.doc_type !== INFO.docType) {
        setLoadError("Приход не найден");
        return;
      }
      adopt(d);
      setSaveState("saved");
      // Новый приход: поставщика выбирают первым — панель шапки открывается сама, один раз (ADR-0015 п. 1).
      if (!autoHead.current && d.status === "draft" && d.lines.length === 0 && !d.supplier_id && can(envRef.current, INFO.draft)) setHeadPanel(true);
      autoHead.current = true;
      void loadHistory();
      const [r, s, z, g] = await Promise.all([
        api.references(session),
        api.suppliers(session).catch(() => [] as SupplierView[]),
        api.locations(session).catch(() => [] as ZoneView[]),
        api.suggestions(session).catch(() => null),
      ]);
      setRefs(r);
      setSuppliers(s);
      setZones(z);
      if (g) setSuggestions(g);
    } catch (e) {
      // Документа нет (удалён черновик, «Вперёд» на него) — список вместо «не найден» с «Повторить» (замечание 41 к b1.6).
      if (e instanceof RequestError && e.status === 404) window.location.replace(stockHref("receipts"));
      else {
        const t = errorText(envRef.current, e, "Не удалось загрузить приход");
        if (t) setLoadError(t);
      }
    }
  }, [session, id, adopt, loadHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveNow = useCallback(async () => {
    const h = headRef.current;
    if (!h) return;
    const mine = edits.current;
    setSaveState("saving");
    setSaveError(null);
    try {
      const d = await api.saveDocument(session, "receipts", id, toInput(h, linesRef.current, version.current));
      version.current = d.version;
      setDoc(d);
      // История — сразу: что добавлено, убрано, изменено (замечание 237).
      void loadHistory();
      savedEdits.current = mine;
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
        setSaveError(errorText(envRef.current, e, "Не удалось сохранить"));
      }
    }
  }, [session, id, loadHistory]);
  // Сохранения идут по очереди, и добавление товара ждёт идущее сохранение: иначе товар уходит со старой версией
  // документа — «Документ изменили на другом компьютере» (найдено аудитом на медленном прогоне, 23.12).
  const inflight = useRef<Promise<void>>(Promise.resolve());
  const savedEdits = useRef(0);
  const save = useCallback(() => {
    const p = inflight.current.then(saveNow);
    inflight.current = p.catch(() => undefined);
    return p;
  }, [saveNow]);
  const stateRef = useRef(saveState);
  stateRef.current = saveState;

  // Автосохранение через секунду после изменения (ТЗ 7.1).
  useEffect(() => {
    if (saveState !== "dirty") return;
    const t = window.setTimeout(() => void save(), 1000);
    return () => window.clearTimeout(t);
  }, [saveState, lines, head, save]);

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(t);
  }, [note]);

  const touch = () => {
    edits.current += 1;
    setSaveState("dirty");
  };
  const undoRm = useUndoRemove<Line>(setLines, touch);
  const flush = async () => {
    await inflight.current;
    if (edits.current !== savedEdits.current || stateRef.current === "error") await save();
  };

  const draft = doc?.status === "draft";
  // Скан неизвестного штрихкода → «Создать товар с этим кодом» (замечание 50 к b1.2): форма нового товара сразу.
  const presetCode = useRef(hashParam(window.location.hash, "code"));
  useEffect(() => {
    const code = presetCode.current;
    if (!code || !draft) return;
    presetCode.current = null;
    window.history.replaceState(window.history.state, "", stockHref("receipts", id));
    setPanel({ kind: "add", code });
  }, [draft, id]);
  useDropEmptyDraft(env.session, "receipts", id, draft && lines.length === 0);
  // Чужой черновик при праве «свои» — только просмотр (замечание 134 к b1.6): решает сервер.
  const editable = draft && can(env, INFO.draft) && doc.editable;

  // Сканер: товар из базы открывается в панели с размером 1 (ТЗ 9.4).
  useScanner(
    (code) => {
      void (async () => {
        try {
          const b = await api.barcode(env.session, code);
          setPanel({ kind: "add", scan: { productId: b.product_id, skuId: b.sku_id } });
        } catch {
          setNote(`Штрихкод ${code} не найден — заведите товар кнопкой «+» над таблицей`);
        }
      })();
    },
    editable && !panel && !headPanel && !dialog && !share,
  );

  const title = doc ? docTitle(INFO, doc.number) : INFO.title;
  useCrumbs([{ label: "Склад", href: "#/stock" }, { label: INFO.tab, href: stockHref("receipts") }, { label: title }]);

  const units = useMemo(() => new Map((refs?.units ?? []).map((u) => [u.code, u])), [refs]);
  const qtyText = (list: { unit_code: string; qty: number }[]) =>
    list
      .map((q) => {
        const u = units.get(q.unit_code);
        return u && u.plural_forms.length === 3 ? `${q.qty} ${plural(q.qty, u.plural_forms as [string, string, string])}` : `${q.qty} ${u?.name_short ?? ""}`.trim();
      })
      .join(" · ");
  const locationCode = (lid: string | null) => zones.flatMap((z) => z.locations).find((l) => l.id === lid)?.code ?? "—";

  const productLines = (productId: string) => lines.filter((l) => l.product_id === productId);

  const setProductLines = (productId: string, name: string, article: string, next: ExistingLine[], unitCode = "pair") => {
    const had = productLines(productId).length > 0;
    const n = next.reduce((a, l) => a + l.qty, 0);
    setLines((ls) => {
      const others = ls.filter((l) => l.product_id !== productId);
      const prev = ls.filter((l) => l.product_id === productId);
      const added = next.map((n) => {
        const old = prev.find((p) => p.sku_id === n.sku_id);
        return {
          ...(old ?? { key: `new-${n.sku_id}-${Date.now()}`, product_id: productId, name, article, size_label: null, photo: null }),
          ...n,
          amount: null,
        } as Line;
      });
      return [...others, ...added];
    });
    touch();
    setPanel(null);
    setNote(next.length ? lineNote("receipts", had ? "changed" : "added", name, qtyText([{ unit_code: unitCode, qty: n }])) : lineNote("receipts", "removed", name));
  };

  const removeProduct = (productId: string) => {
    const name = productLines(productId)[0]?.name ?? "товар";
    setLines((ls) => ls.filter((l) => l.product_id !== productId));
    touch();
    setPanel(null);
    setNote(lineNote("receipts", "removed", name));
  };

  const addNewProduct = async (p: Omit<NewProductInput, "version">) => {
    await flush();
    const d = await api.addNewProduct(env.session, id, { ...p, version: version.current });
    adopt(d);
    setSaveState("saved");
    void loadHistory();
    setPanel(null);
    setNote(lineNote("receipts", "added", p.name, qtyText([{ unit_code: p.unit_code ?? "pair", qty: p.sizes.reduce((a, s) => a + s.qty, 0) }])));
  };

  const replaceProduct = async (productId: string, p: Omit<NewProductInput, "version">) => {
    await flush();
    const d = await api.replaceNewProduct(env.session, id, productId, { ...p, version: version.current });
    adopt(d);
    setSaveState("saved");
    void loadHistory();
    setPanel(null);
    setNote(lineNote("receipts", "changed", p.name, qtyText([{ unit_code: p.unit_code ?? "pair", qty: p.sizes.reduce((a, s) => a + s.qty, 0) }])));
  };

  const confirmation = (by: ConfirmBy) => (by.by === "pin" ? { by: "pin" as const, pin: by.pin, user_id: by.user_id } : { by: "badge" as const, code: by.code });

  const post = async (by: ConfirmBy) => {
    await flush();
    const d = await api.postDocument(env.session, "receipts", id, confirmation(by));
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
    void loadHistory();
  };

  // Товары из базы, у которых цена в приходе не та, что в каталоге: при проведении она изменится (замечание 222).
  const priceChanges = new Set(doc?.lines.filter((l) => !l.new_in_draft && l.catalog_price !== null && l.catalog_price !== l.sale_price).map((l) => l.product_id) ?? []).size;
  const askUnpost = async () => {
    try {
      const c = await api.unpostCheck(env.session, id);
      setUnpostBlocked(c.allowed ? null : (c.reason ?? "Отменить проведение нельзя"));
      setUnpostNotes(c.notes ?? []);
    } catch {
      // Проверить не удалось — окно откроется обычным, сервер всё равно проверит при отмене.
      setUnpostBlocked(null);
    }
    setDialog("unpost");
  };

  const remove = async () => {
    await api.deleteDocument(env.session, "receipts", id);
    // Удалённый черновик не остаётся в истории переходов (замечание 21 к b1.5).
    window.location.replace(stockHref("receipts"));
    showNotice(`Черновик прихода${numSuffix(doc?.number ?? null)} удалён`);
  };

  // ⚙ столбцы позиций и истории — у каждого свой вид, запоминается.
  // Без права «видеть себестоимость» закупки нет ни в столбцах, ни в ⚙, ни в печати (замечания 132, 135 к b1.6).
  const seeCost = can(env, "stock.products.view_cost");
  const lineColumns: Column<Line>[] = ([
    { key: "product", title: "Товар", flex: true, render: (l) => <LineProduct session={env.session} line={l} /> },
    { key: "size", width: 80, title: "Размер", render: (l) => <SizePills sizes={[{ label: l.size_label ?? "—" }]} /> },
    { key: "qty", width: 100, title: "Количество", render: (l) => <b>{l.qty}</b> },
    // §8.5 (замечание 24 к b1.5): на узкой области второстепенные столбцы прячутся первыми — «Место», потом
    // «Закупочная цена»; «Сумма закупа» и «×» остаются видны.
    { key: "place", width: 90, hideBelow: 1000, title: "Место", render: (l) => locationCode(l.location_id) },
    { key: "cost", width: 150, hideBelow: 800, title: "Закупочная цена", render: (l) => (l.cost_unknown ? <span className="uk-imp-muted">закупка не указана</span> : l.unit_cost === null ? "—" : formatMoney(l.unit_cost)) },
    { key: "price", width: 120, hideBelow: 760, title: "Цена продажи", render: (l) => formatMoney(l.sale_price) },
    { key: "sum", width: 130, title: "Сумма закупа", align: "right", render: (l) => <b>{l.amount === null ? (saveState === "saved" ? "—" : "…") : formatMoney(l.amount)}</b> },
    {
      key: "x",
      title: "",
      width: 52,
      render: (l) =>
        editable ? (
          <IconButton label={`Убрать из документа: ${l.name}, размер ${l.size_label ?? "—"}`}
            onClick={() => undoRm.remove(lines, lines.filter((x) => x.key !== l.key), `${l.name}, размер ${l.size_label ?? "—"}`)}
          >
            <Icon name="close" size={18} strokeWidth={2} />
          </IconButton>
        ) : null,
    },
  ] as Column<Line>[]).filter((c) => seeCost || (c.key !== "cost" && c.key !== "sum"));
  // Печать этикеток — «5 пар» в единице документа (макет ReceiptDone); у прочих записей — комментарий.
  const histNote = (h: HistoryEntry) => {
    if (h.labels === null) return h.comment || "—";
    const unit = doc?.qty_units.length === 1 ? doc.qty_units[0].unit_code : null;
    return unit ? qtyText([{ unit_code: unit, qty: h.labels }]) : `${h.labels} шт.`;
  };
  const histColumns: Column<HistoryEntry>[] = [
    { key: "at", title: "Дата и время", width: 160, render: (h) => shortDateTime(h.at) },
    { key: "what", title: "Действие", render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: "Сотрудник", render: (h) => h.author || "—" },
    { key: "conf", hideBelow: 760, title: "Подтверждение", render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", hideBelow: 600, title: "Комментарий", wrap: true, clamp: false, minWidth: 200, render: (h) => <span className="uk-text-soft">{histNote(h)}</span> },
  ];
  const [lineView, setLineView] = useStoredView("receipt.lines", lineColumns);
  const [histView, setHistView] = useStoredView("receipt.history", histColumns);

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc || !head) return <ScreenLoading label="Загрузка прихода" />;

  const supplier = suppliers.find((s) => s.id === head.supplier_id);
  const metaText = [dmy(head.doc_date), supplier?.name ?? doc.supplier_name ?? "поставщик не выбран", qtyText(doc.qty_units) || `0 ${plural(0, ["пара", "пары", "пар"])}`].join(" · ");
  const savedText =
    saveState === "saved" && lines.length > 0 ? `Сохранено · ${hhmm(doc.updated_at)}` : saveState === "dirty" || saveState === "saving" ? "Сохраняется…" : undefined;
  const noLines = lines.length === 0;
  const sheetLines = lines.map((l) => [
    `${l.name} · арт. ${l.article}`,
    l.size_label ?? "—",
    String(l.qty),
    locationCode(l.location_id),
    ...(seeCost ? [l.cost_unknown ? "закупка не указана" : l.unit_cost === null ? "—" : formatMoney(l.unit_cost)] : []),
    formatMoney(l.sale_price),
    ...(seeCost ? [l.amount === null ? "—" : formatMoney(l.amount)] : []),
  ]);
  const sheetHead = ["Товар", "Размер", "Количество", "Место", ...(seeCost ? ["Закупочная цена"] : []), "Цена продажи", ...(seeCost ? ["Сумма закупа"] : [])];
  const histRows = (history ?? []).map((h) => [shortDateTime(h.at), ACTION_TEXT[h.action] ?? h.action, h.author || "—", CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by, histNote(h)]);
  const histHead = ["Дата и время", "Действие", "Сотрудник", "Подтверждение", "Комментарий"];
  // В печати — № и дата накладной, строка «Итого», отметка «Черновик» (замечание 55 к b1.2).
  const invoice = head.supplier_doc_no ? `накладная № ${head.supplier_doc_no}${head.supplier_doc_date ? ` от ${dmy(head.supplier_doc_date)}` : ""}` : "";
  const subtitle = [metaText, invoice].filter(Boolean).join(" · ");
  // «Итого»: количество, сумма в ценах продажи (под «Ценой продажи») и сумма закупа (замечание 19 к b1.3).
  // Суммы и наценка — от сервера (ТЗ §12.2; замечание 227).
  const saleTotal = doc.total_sale;
  const sheetTotal = seeCost
    ? ["Итого", "", String(doc.total_qty), "", "", "", doc.total_cost === null ? "—" : formatMoney(doc.total_cost)]
    : ["Итого", "", String(doc.total_qty), "", formatMoney(saleTotal)];
  // «В ценах продажи» и наценка — строкой под таблицей, а не в узком столбце (замечание 59 к b1.6).
  const sheetSummary = [`В ценах продажи: ${formatMoney(saleTotal)}`, doc.markup_bp !== null ? `Наценка: ${formatPercentBp(doc.markup_bp)}` : ""].filter(Boolean).join(" · ");
  const sheetMark = draft ? "Черновик" : undefined;
  const extra = (s: ShareSettings) => (s.parts.includes("hist") ? [{ title: "История изменений", head: histHead, rows: histRows }] : undefined);

  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      const rows = [...sheetLines, sheetTotal, [sheetSummary], ...(s.parts.includes("hist") ? [[], ["История изменений"], histHead, ...histRows] : [])];
      outputFile(s, s.fileName, buildXlsx("Приход", sheetHead, rows, `${title} · ${subtitle}`), XLSX_MIME);
      return;
    }
    // Печать и PDF — окно печати системы (PDF файлом — веха В8, ADR-0014).
    setPrinting(s);
  };

  return (
    <DocumentScreen
      header={
<DocHeader
        title={title}
        status={<DocStatus status={draft ? "draft" : "posted"} />}
        // Подпись под заголовком серая, как в списании и переоценке; рядом — «✎ Изменить шапку» (ADR-0037 п. 3, замечание 244).
        meta={metaText}
        metaAction={
          editable && (
            <Button variant="text" onClick={() => setHeadPanel(true)} title="Поставщик, накладная, дата">
              <Icon name="pencil" size={14} strokeWidth={2} />
              Изменить шапку
            </Button>
          )
        }
        saved={editable ? savedText : undefined}
        actions={
          // Узкое окно: «Провести» — кнопкой, остальное — в «⋯» (замечание 61 к b1.6).
          draft ? (
            <DocActions
              primary={
                can(env, INFO.post) && (
                  <ToolButton
                    icon="checkCircle"
                    kind="primary"
                    label="Провести"
                    text="Провести"
                    disabled={noLines}
                    title={noLines ? "Добавьте хотя бы один товар" : "Провести"}
                    // Поставщик необязателен, но без него — предупреждение (ADR-0031 п. 7).
                    onClick={() => setDialog(head.supplier_id ? "post" : "no-supplier")}
                  />
                )
              }
              items={[
                // Загрузка из Excel в открытый черновик (ADR-0028 п. 7; замечание 68 к b1.6).
                ...(editable ? [{ icon: "file" as const, label: "Загрузить из Excel", href: `${stockHref("receipts", id)}/excel` }] : []),
                { icon: "share", label: "Поделиться: печать, PDF, Excel", popup: "dialog", disabled: lines.length === 0, title: lines.length === 0 ? "Добавьте хотя бы один товар" : undefined, onClick: () => setShare(true) }, ...(editable ? [{ icon: "trash" as const, label: "Удалить черновик", danger: true, onClick: () => setDialog("delete") }] : []),
              ]}
            />
          ) : (
            <DocActions items={[...(can(env, "stock.labels.print") ? [{ icon: "tag" as const, label: "Печать этикеток", text: "Этикетки", href: stockHref("labels", id) }] : []), { icon: "share", label: "Поделиться: печать, PDF, Excel", popup: "dialog", onClick: () => setShare(true) }, ...(can(env, "stock.unpost") ? [{ icon: "xCircle" as const, label: "Отменить проведение", danger: true, onClick: () => void askUnpost() }] : [])]} />
          )
        }
      />
      }
      banners={
        <>
          {/* Чужой черновик — сразу сказано, почему только просмотр (замечание 185). */}
          {draft && !editable && (
            <Banner kind="info">
              Черновик сотрудника {doc.author} — только просмотр. {can(env, INFO.draft) ? "Менять можно только свои черновики" : "Менять черновики может сотрудник с правом на них"}
            </Banner>
          )}
{draft && doc.unposted_at && (
        <DoneBanner tone="warn" strong={`Проведение отменено ${shortDateTime(doc.unposted_at).replace(",", " в")}:`}>
          {doc.unpost_reason ?? ""}
        </DoneBanner>
      )}
      {!draft && doc.posted_at && <DoneBanner strong={`Проведён ${shortDateTime(doc.posted_at).replace(",", " в")}.`}>Остатки увеличены, товары в продаже.</DoneBanner>}
      {saveError && (
        <ErrorBanner
          message={saveState === "conflict" ? `${saveError}. Загрузите приход заново` : saveError}
          onRetry={saveState === "conflict" ? () => void load() : () => void save()}
        />
      )}
        </>
      }
      lines={
<DocSection
        title={`Позиции · ${lines.length}`}
        label="Позиции"
        tools={
          <>
            {editable && <ToolButton icon="plusBold" kind="primary" label="Добавить товар" onClick={() => setPanel({ kind: "add" })} />}
            <ColumnsMenu
              columns={lineColumns.filter((c) => c.title).map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
              order={lineView.order}
              hidden={lineView.hidden}
              onChange={(n) => setLineView({ ...lineView, order: n.order, hidden: n.hidden })}
              onReset={() => setLineView(null)}
            />
          </>
        }
      >
        {note && (
          <div className="uk-ds__toast" role="status">
            {note}
          </div>
        )}
        {undoRm.bar}
        {noLines ? (
          <div className="uk-ds__empty">Позиций нет. Отсканируйте товар или нажмите «+»</div>
        ) : (
          <DataTable
            caption="Позиции документа"
            columns={lineColumns}
            rows={lines}
            rowKey={(l) => l.key}
            onRowClick={(l) => setPanel({ kind: "edit", productId: l.product_id, lines: productLines(l.product_id) })}
            rowLabel={(l) => `${l.name}, размер ${l.size_label ?? "—"}`}
            order={lineView.order}
            hidden={lineView.hidden}
            minWidth={520}
          />
        )}
      </DocSection>
      }
      totals={
<DocTotals
        empty={noLines}
        items={[
          { label: "Количество", value: String(doc.total_qty) },
          ...(doc.total_cost !== null ? [{ label: "Сумма закупа", value: formatMoney(doc.total_cost) }] : []),
          { label: "В ценах продажи", value: formatMoney(doc.total_sale) },
          ...(doc.markup_bp !== null ? [{ label: "Наценка", value: formatPercentBp(doc.markup_bp) }] : []),
        ]}
      />
      }
      history={
<DocSection
        title="История"
        label="История"
        tools={
          <ColumnsMenu
            columns={histColumns.map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
            order={histView.order}
            hidden={histView.hidden}
            onChange={(n) => setHistView({ ...histView, order: n.order, hidden: n.hidden })}
            onReset={() => setHistView(null)}
          />
        }
      >
        {history === null ? (
          <div className="uk-list-skeleton">
            <Skeleton />
          </div>
        ) : history.length === 0 ? (
          <div className="uk-ds__empty">Записей пока нет</div>
        ) : (
          <DataTable caption="История документа" columns={histColumns} rows={history} rowKey={(h) => `${h.at}-${h.action}`} order={histView.order} hidden={histView.hidden} minWidth={480} />
        )}
      </DocSection>
      }
      after={
        <>
{headPanel && refs && (
        <HeadPanel
          session={session}
          title={title}
          head={head}
          suppliers={suppliers}
          canCreateSupplier={can(env, "stock.suppliers.manage")}
          onSupplierCreated={(s) => setSuppliers((l) => [...l, s].sort((a, b) => a.name.localeCompare(b.name, "ru")))}
          onSave={(h) => {
            setHead(h);
            touch();
            setHeadPanel(false);
          }}
          onClose={() => setHeadPanel(false)}
        />
      )}
      {/* Чужой черновик без права менять — тоже только просмотр (замечание 184). */}
      {panel && panel.kind === "edit" && !editable && (
        <ProductView session={env.session} productId={panel.productId} lines={panel.lines} placeCode={(lid) => locationCode(lid).replace("—", "")} onClose={() => setPanel(null)} seeCost={seeCost} />
      )}
      {panel && refs && (editable || panel.kind !== "edit") && (
        <ProductPanel
          session={env.session}
          refs={refs}
          zones={zones}
          suggestions={suggestions}
          mode={panel}
          defaultPlace={lines.length ? locationCode(lines[lines.length - 1].location_id).replace("—", "") || null : null}
          onSubmitNew={addNewProduct}
          onSubmitReplace={replaceProduct}
          onSetLines={setProductLines}
          onRemove={removeProduct}
          onClose={() => setPanel(null)}
          linesOf={productLines}
          canChooseUnit={can(env, "stock.unpost")}
          seeCost={seeCost}
        />
      )}
      {dialog === "no-supplier" && (
        <ConfirmDialog
          title="Приход без поставщика"
          text="Поставщик не указан: приход не попадёт в закуп у поставщиков. Указать его можно в шапке прихода."
          okLabel="Провести всё равно"
          danger={false}
          pin={false}
          onConfirm={async () => setDialog("post")}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "post" && (
        <ConfirmDialog
          variant="pin"
          title="Провести приход"
          // Что проводим — одной строкой (замечание 103 к b1.6).
          text={[
            [qtyText(doc.qty_units), formatMoney(doc.total_cost ?? doc.total_sale), supplier?.name ?? doc.supplier_name].filter(Boolean).join(" · "),
            // Цена продажи товара в каталоге изменится — сказано заранее (замечание 222).
            priceChanges > 0 ? `Изменится цена: ${priceChanges} ${plural(priceChanges, ["товар", "товара", "товаров"])} — новая цена в кассе после проведения` : "",
          ]
            .filter(Boolean)
            .join(". ")}
          okLabel="Подтвердить"
          danger={false}
          onConfirm={post}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "unpost" && (
        <ConfirmDialog
          title="Отменить проведение прихода?"
          text={["Остатки уменьшатся на количество из прихода, документ станет черновиком. Если товар уже продан — отменить нельзя.", ...unpostNotes].join(" ")}
          okLabel="Отменить проведение"
          reasonLabel="Причина отмены"
          reasons={(refs?.reasons ?? []).filter((r) => r.operation === "unpost").map((r) => r.name)}
          blocked={unpostBlocked ?? undefined}
          onConfirm={unpost}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title={`Удалить черновик прихода${numSuffix(doc.number)}?`}
          text={deleteText(doc.lines)}
          okLabel="Удалить"
          pin={false}
          onConfirm={remove}
          onClose={() => setDialog(null)}
        />
      )}
      {share && (
        <ShareDialog
          title={title}
          subtitle={subtitle}
          defaultFileName={`Приход_${doc.number ?? "новый"}`}
          canExcel
          parts={[
            { key: "form", label: "Приход", desc: "наш вид, с ценами продажи", on: true, form: true },
            { key: "hist", label: "История изменений" },
          ]}
          signatures
          excelHint="Каждая отмеченная часть — ниже, на том же листе."
          also={!draft && can(env, "stock.labels.print") ? [{ label: "Этикетки", icon: "tag", onClick: () => void (window.location.hash = stockHref("labels", id)) }] : undefined}
          preview={(s) => (
            <ShareSheet
              settings={s}
              storeName={env.me.store_name}
              storeLine=""
              title={title}
              subtitle={subtitle}
              head={sheetHead}
              rows={sheetLines}
              total={sheetTotal}
              summary={sheetSummary}
              mark={sheetMark}
              extra={extra(s)}
              date={dmy(doc.doc_date)}
              sheetName="Приход"
            />
          )}
          onDone={done}
          onClose={() => setShare(false)}
        />
      )}
      {printing &&
        createPortal(
          <PrintSheet
            settings={printing}
            onDone={() => setPrinting(null)}
            sheet={
              <ShareSheet
                settings={printing}
                storeName={env.me.store_name}
                storeLine=""
                title={title}
                subtitle={subtitle}
                head={sheetHead}
                rows={sheetLines}
                total={sheetTotal}
                summary={sheetSummary}
                mark={sheetMark}
                extra={extra(printing)}
                date={dmy(doc.doc_date)}
              />
            }
          />,
          document.body,
        )}
        </>
      }
    />
  );
}

/** Ячейка «Товар»: миниатюра главного фото, название, артикул. */
export function LineProduct({ session, line }: { session: string; line: Pick<Line, "name" | "article" | "photo"> }) {
  const [photo] = usePhotos(session, [line.photo]);
  return <ProductCell name={line.name} article={line.article} photo={photo} />;
}

/** Лист для окна печати системы (как в списке приходов). */
export function PrintSheet({ settings, sheet, onDone }: { settings: ShareSettings; sheet: ReactNode; onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(() => {
      outputSheet(settings, sheetPaper(settings.format, settings.orientation, settings.margins), onDone);
    }, 50);
    return () => window.clearTimeout(t);
  }, [onDone, settings]);
  return (
    <PrintArea className="uk-print-area--sheet">
      <style>{`@page { size: ${settings.format} ${settings.orientation}; margin: ${{ normal: "20mm", narrow: "10mm", binding: "20mm 10mm 20mm 30mm" }[settings.margins]}; }`}</style>
      {sheet}
    </PrintArea>
  );
}

/** Вид таблицы (⚙): порядок и скрытые столбцы, запоминается на компьютере. */
export function useStoredView<T>(key: string, columns: Column<T>[]): [ListView, (v: ListView | null) => void] {
  const all = (): ListView => ({ order: columns.map((c) => c.key), hidden: [], perPage: 50 });
  const [view, setView] = useState<ListView>(() => {
    const saved = prefs.listView(key);
    const d = all();
    if (!saved) return d;
    return { order: [...saved.order.filter((k) => d.order.includes(k)), ...d.order.filter((k) => !saved.order.includes(k))], hidden: saved.hidden, perPage: saved.perPage };
  });
  return [
    view,
    (v) => {
      setView(v ?? all());
      prefs.saveListView(key, v);
    },
  ];
}
