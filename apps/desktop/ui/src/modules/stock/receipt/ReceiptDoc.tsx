import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  dmy,
  DocActions,
  formatDateTime,
  SizePills,
  ColumnsMenu,
  ConfirmDialog,
  DataTable,
  DocHeader,
  DocSection,
  DocStatus,
  DocTotals,
  DoneBanner,
  LineDoubt,
  ErrorBanner,
  formatMoney,
  numberField,
  formatPercentBp,
  Icon,
  plural,
  ProductCell,
  Skeleton,
  ToolButton,
  useScanner,
  type Column,
  type ConfirmBy,
  DocumentScreen,
  ScreenLoading,
  IconButton,
  Button,
  Banner,
} from "@retail/ui-kit";
import { noText } from "../../../app/docNumber";
import { showNotice } from "../../../app/notice";
import {
  api,
  RequestError,
  type DocumentInput,
  type DocumentView,
  type HistoryEntry,
  type LineView,
  type NewProductInput,
  type ProductScreen,
  type References,
  type Suggestions,
  type SupplierView,
  type ZoneView,
} from "../../../api/client";
import { noBarcodeText } from "../../../app/scan";
import { useCrumbs } from "../../../app/crumbs";
import { useListView } from "../../../app/listView";
import type { ListView } from "../../../app/prefs";
import { replaceHash } from "../../../app/nav";
import { can, errorText, type StockEnv } from "../env";
import { AlsoHere } from "../AlsoHere";
import { useUndoRemove } from "../undo";
import { byKey, countGoods, DocStepsView, sizesText, type DocMenuItem } from "../docSteps";
import { deleteDraft, useDropEmptyDraft, useFollow } from "../drafts";
import { KINDS, docTitle, hashParam, lineNote, numSuffix, stockHref } from "../kinds";
import { HeadPanel, type Head } from "./HeadPanel";
import { usePhotos } from "./photos";
import { ProductPanel, type ExistingLine, type PanelMode } from "./ProductPanel";
import { ProductView } from "./ProductView";
import { ProductCorrect } from "../products/ProductEdit";
import { PrintExport } from "../../print/PrintExport";
import { docParts, labelsOfDocs } from "../../print/model";
import { tr, trForms } from "../../../i18n";
import { ActionConfirm } from "../../../app/security";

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
  /** Приход по фото: в чём распознавание не уверено (ADR-0069). */
  doubt?: string | null;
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
    doubt: l.doubt,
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
  create: tr("receipt.act_create"),
  update: tr("common.change_col"),
  post: tr("receipt.act_post"),
  unpost: tr("receipt.act_unpost"),
  delete: tr("receipt.act_delete"),
  print: tr("common.print_labels"),
};
export const CONFIRM_TEXT: Record<string, string> = { pin: tr("kit.pin"), badge: tr("receipt.badge"), face: "Face ID", none: "—" };

/**
 * «Сохранено · 17:52» — время последнего сохранения в часовом поясе компьютера; не сегодня — с датой
 * «17.12.2026, 23:22» (замечание 20 к b1.5).
 */
/** «Черновик будет удалён…» и какие новые товары уйдут вместе с ним (замечания 66, 105 к b1.6). */
function deleteText(lines: { product_id: string; name: string; new_in_draft: boolean }[]): string {
  const names = [...new Map(lines.filter((l) => l.new_in_draft).map((l) => [l.product_id, l.name])).values()];
  return names.length
    ? tr("receipt.delete_draft_with_new", { names: names.length, names2: names.join("; ") })
    : tr("receipt.delete_draft_text");
}

/** Комментарий записи истории; у печати этикеток — «12 этикеток · Zebra ZD421» (ADR-0049). */
export function historyNote(h: HistoryEntry): string {
  if (h.labels === null) return h.comment || "—";
  return [`${h.labels} ${plural(h.labels, trForms("labels.label_forms"))}`, h.printer].filter(Boolean).join(" · ");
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
  const Steps = useContext(DocStepsView);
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
  const [dialog, setDialog] = useState<"post" | "unpost" | "delete" | null>(null);
  /** Почему отменить проведение нельзя — узнаётся при открытии окна (ADR-0017). */
  const [unpostBlocked, setUnpostBlocked] = useState<string | null>(null);
  // Что будет с ценами при отмене (ADR-0036 п. 5).
  const [unpostNotes, setUnpostNotes] = useState<string[]>([]);
  const [panel, setPanel] = useState<PanelMode | null>(null);
  /** Товар из базы, карточку которого исправляют поверх строки приёмки (ADR-0093). */
  const [correct, setCorrect] = useState<string | null>(null);
  const [cardRev, setCardRev] = useState(0);
  // Поля шапки открыты «Изменить»; у нового документа без товаров они открыты сразу (ADR-0088).
  const [headPanel, setHeadPanel] = useState(false);
  const [fresh, setFresh] = useState(false);
  // Окно «Печать и экспорт»: обычное, сразу на этикетках или печать этикеток без вопроса.
  const [share, setShare] = useState<"form" | "labels" | "auto" | null>(null);
  /** Отмеченные товары: печать и отправка — только по ним; `null` — весь документ. */
  const [only, setOnly] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Окружение раздела пересоздаётся при каждой перерисовке — загрузка зависит только от сессии и документа.
  const envRef = useRef(env);
  envRef.current = env;
  const first = useRef(true);
  const version = useRef(0);
  const edits = useRef(0);
  const headRef = useRef<Head | null>(null);
  const linesRef = useRef<Line[]>([]);
  headRef.current = head;
  linesRef.current = lines;

  // Каким документ получен: сервер берёт только изменённое здесь, правки с других устройств остаются (ADR-0137).
  const base = useRef<DocumentInput | null>(null);

  const adopt = useCallback((d: DocumentView) => {
    version.current = d.version;
    base.current = toInput(headFrom(d), linesFrom(d), d.version);
    setDoc(d);
    setHead(headFrom(d));
    setLines(linesFrom(d));
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      // Новые записи сверху, как в истории товара (замечание 405; заменяет порядок макета ReceiptDone): так отдаёт сервер.
      setHistory(await api.history(env.session, id));
    } catch {
      setHistory([]);
    }
  }, [env.session, id]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await api.document(session, id);
      if (d.doc_type !== INFO.docType) {
        setLoadError(tr("receipt.not_found"));
        return;
      }
      adopt(d);
      setSaveState("saved");
      if (first.current) setFresh(d.status === "draft" && d.lines.length === 0);
      first.current = false;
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
      if (e instanceof RequestError && e.status === 404) replaceHash(stockHref("receipts"));
      else {
        const t = errorText(envRef.current, e, tr("receipt.load_failed"));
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
      const sent = toInput(h, linesRef.current, version.current);
      const d = await api.saveDocument(session, "receipts", id, { ...sent, base: base.current ?? undefined });
      version.current = d.version;
      base.current = edits.current === mine ? toInput(headFrom(d), linesFrom(d), d.version) : sent;
      setDoc(d);
      // История — сразу: что добавлено, убрано, изменено (замечание 237).
      void loadHistory();
      savedEdits.current = mine;
      if (edits.current === mine) {
        setHead(headFrom(d));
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
        setSaveError(errorText(envRef.current, e, tr("common.save_failed")));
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
  useFollow(session, "receipts", doc, saveState === "saved" && !panel && !headPanel && !dialog && !share, (d) => {
    adopt(d);
    void loadHistory();
  });
  // Чужой черновик при праве «свои» — только просмотр (замечание 134 к b1.6): решает сервер.
  const editable = draft && can(env, INFO.draft) && doc.editable;

  // Сканер: товар из базы открывается в панели с размером 1 (ТЗ 9.4).
  const onCode = (code: string) => {
    void (async () => {
      try {
        const b = await api.barcode(env.session, code);
        setPanel({ kind: "add", scan: { productId: b.product_id, skuId: b.sku_id } });
      } catch {
        setNote(noBarcodeText(code, tr("receipt.barcode_create_plus", { code })));
      }
    })();
  };
  useScanner(onCode, editable && !panel && !headPanel && !dialog && !share);

  const title = doc ? docTitle(INFO, doc.number) : INFO.title;
  useCrumbs([{ label: tr("kit.stock"), href: "#/stock" }, { label: INFO.tab, href: stockHref("receipts") }, { label: title }]);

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

  const supplierCreated = (s: SupplierView) => setSuppliers((l) => [...l, s].sort((a, b) => a.name.localeCompare(b.name, "ru")));
  const saveHead = (h: Head) => {
    setHead(h);
    touch();
  };
  /** Камера телефона: размер уже в приёмке — ещё одна пара, иначе — панель товара, как со сканера. */
  const scanToLines = async (code: string) => {
    const b = await api.barcode(session, code).catch(() => null);
    const line = b && linesRef.current.find((l) => l.sku_id === b.sku_id);
    if (!line) return onCode(code);
    setLines((ls) => ls.map((l) => (l.key === line.key ? { ...l, qty: l.qty + 1, amount: null } : l)));
    touch();
    setNote(tr("receipt.plus_one", { label: `${line.name} · ${line.size_label ?? "—"}`, want: line.qty + 1 }));
  };

  const setProductLines = (productId: string, name: string, article: string, next: ExistingLine[], unitCode = "pair", replaces?: string) => {
    const had = productLines(productId).length > 0;
    const n = next.reduce((a, l) => a + l.qty, 0);
    setLines((ls) => {
      const others = ls.filter((l) => l.product_id !== productId && l.product_id !== replaces);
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

  // Карточка — не документ: в строках приёмки меняются только подписи, сама приёмка не пересохраняется.
  const corrected = ({ card, sizes }: ProductScreen, placeError?: string) => {
    setLines((ls) =>
      ls.map((l) =>
        l.product_id === card.id
          ? { ...l, name: card.name, article: card.article, photo: card.photo_ids[0] ?? null, size_label: sizes.find((z) => z.sku_id === l.sku_id)?.label ?? l.size_label }
          : l,
      ),
    );
    setCorrect(null);
    setCardRev((r) => r + 1);
    setNote(placeError ?? tr("products.saved_history"));
  };
  const onCorrect = can(env, "stock.products.edit") ? setCorrect : undefined;

  const removeProduct = (productId: string) => {
    const name = productLines(productId)[0]?.name ?? tr("receipt.product_word");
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

  const confirmation = (by: ConfirmBy) => by;

  /** «Проверено» — подсветка снимается, строки не меняются (ADR-0069). */
  const checked = async (skus: string[]) => {
    try {
      await flush();
      adopt(await api.linesChecked(env.session, id, skus));
    } catch (e) {
      setSaveError(errorText(env, e, tr("common.save_failed")));
    }
  };

  const post = async (by: ConfirmBy) => {
    await flush();
    const d = await api.postDocument(env.session, "receipts", id, confirmation(by));
    adopt(d);
    setSaveState("saved");
    setDialog(null);
    void loadHistory();
    if (!can(env, "stock.labels.print")) return;
    // «После проведения прихода» — «Настройки › Печать»: спросить, печатать сразу или нет.
    const after = await api.printSettings(session).then((x) => x.after_receipt).catch(() => "skip");
    if (after !== "skip") setShare(after === "print" ? "auto" : "labels");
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
      setUnpostBlocked(c.allowed ? null : (c.reason ?? tr("common.cannot_unpost")));
      setUnpostNotes(c.notes ?? []);
    } catch {
      // Проверить не удалось — окно откроется обычным, сервер всё равно проверит при отмене.
      setUnpostBlocked(null);
    }
    setDialog("unpost");
  };

  const remove = async () => {
    await deleteDraft(env.session, "receipts", id);
    // Удалённый черновик не остаётся в истории переходов (замечание 21 к b1.5).
    replaceHash(stockHref("receipts"));
    showNotice(tr("receipt.draft_deleted", { doc: numSuffix(doc?.number ?? null) }));
  };

  // ⚙ столбцы позиций и истории — у каждого свой вид, запоминается.
  // Без права «видеть себестоимость» закупки нет ни в столбцах, ни в ⚙, ни в печати (замечания 132, 135 к b1.6).
  const seeCost = can(env, "stock.products.view_cost");
  const doubtful = lines.filter((l) => l.doubt);
  const lineColumns: Column<Line>[] = ([
    { key: "product", title: tr("kit.product"), flex: true, render: (l) => (
        <>
          <LineProduct session={env.session} line={l} view={lineView} />
          {l.doubt && <LineDoubt text={l.doubt} okLabel={tr("assistant.checked")} onOk={editable ? () => void checked([l.sku_id]) : undefined} />}
        </>
      ),
    },
    { key: "size", width: 80, title: tr("kit.size"), render: (l) => <SizePills sizes={[{ label: l.size_label ?? "—" }]} /> },
    { key: "qty", width: 100, title: tr("kit.quantity"), render: (l) => <b>{l.qty}</b> },
    // §8.5 (замечание 24 к b1.5): на узкой области второстепенные столбцы прячутся первыми — «Место», потом
    // «Закупочная цена»; «Сумма закупа» и «×» остаются видны.
    { key: "place", width: 90, hideBelow: 1000, title: tr("common.place"), render: (l) => locationCode(l.location_id) },
    { key: "cost", width: 150, hideBelow: 800, title: tr("receipt.cost_price"), render: (l) => (l.cost_unknown ? <span className="uk-imp-muted">{tr("common.cost_not_set")}</span> : l.unit_cost === null ? "—" : formatMoney(l.unit_cost)) },
    { key: "price", width: 120, hideBelow: 760, title: tr("common.sale_price"), render: (l) => formatMoney(l.sale_price) },
    { key: "sum", width: 130, title: tr("common.purchase_sum"), align: "right", render: (l) => <b>{l.amount === null ? (saveState === "saved" ? "—" : "…") : formatMoney(l.amount)}</b> },
    {
      key: "x",
      title: "",
      width: 52,
      render: (l) =>
        editable ? (
          <IconButton label={tr("common.remove_line_size", { l: l.name, sizeLabel: l.size_label ?? "—" })}
            onClick={() => undoRm.remove(lines, lines.filter((x) => x.key !== l.key), tr("common.line_size", { l: l.name, sizeLabel: l.size_label ?? "—" }))}
          >
            <Icon name="close" size={18} strokeWidth={2} />
          </IconButton>
        ) : null,
    },
  ] as Column<Line>[]).filter((c) => seeCost || (c.key !== "cost" && c.key !== "sum"));
  const histColumns: Column<HistoryEntry>[] = [
    { key: "at", title: tr("common.date_time"), width: 160, render: (h) => shortDateTime(h.at) },
    { key: "what", title: tr("common.action"), render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: tr("common.employee"), render: (h) => h.author || "—" },
    { key: "conf", hideBelow: 760, title: tr("common.confirmation"), render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", hideBelow: 600, title: tr("common.comment"), wrap: true, clamp: false, minWidth: 200, render: (h) => <span className="uk-text-soft">{historyNote(h)}</span> },
  ];
  const [lineView, setLineView] = useStoredView("receipt.lines", lineColumns);
  const [histView, setHistView] = useStoredView("receipt.history", histColumns);

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc || !head) return <ScreenLoading label={tr("receipt.loading")} />;

  const supplier = suppliers.find((s) => s.id === head.supplier_id);
  const metaText = [dmy(head.doc_date), supplier?.name ?? doc.supplier_name ?? tr("receipt.supplier_not_selected"), qtyText(doc.qty_units) || `0 ${plural(0, trForms("common.pair_forms"))}`].join(" · ");
  const savedText =
    saveState === "saved" && (lines.length > 0 || doc.version > 1) ? tr("common.saved_at", { updatedAt: hhmm(doc.updated_at) }) : saveState === "dirty" || saveState === "saving" ? tr("common.saving_now") : undefined;
  const noLines = lines.length === 0;
  const inSheet = only ? lines.filter((l) => only.includes(l.product_id)) : lines;
  const sheetLines = inSheet.map((l) => [
    tr("common.price_article", { salePrice: l.name, article: l.article }),
    l.size_label ?? "—",
    String(l.qty),
    locationCode(l.location_id),
    ...(seeCost ? [l.cost_unknown ? tr("common.cost_not_set") : l.unit_cost === null ? "—" : formatMoney(l.unit_cost)] : []),
    formatMoney(l.sale_price),
    ...(seeCost ? [l.amount === null ? "—" : formatMoney(l.amount)] : []),
  ]);
  const sheetHead = [tr("kit.product"), tr("kit.size"), tr("kit.quantity"), tr("common.place"), ...(seeCost ? [tr("receipt.cost_price")] : []), tr("common.sale_price"), ...(seeCost ? [tr("common.purchase_sum")] : [])];
  const histRows = (history ?? []).map((h) => [shortDateTime(h.at), ACTION_TEXT[h.action] ?? h.action, h.author || "—", CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by, historyNote(h)]);
  const histHead = [tr("common.date_time"), tr("common.action"), tr("common.employee"), tr("common.confirmation"), tr("common.comment")];
  // В печати — № и дата накладной, строка «Итого», отметка «Черновик» (замечание 55 к b1.2).
  const invoice = head.supplier_doc_no ? tr("receipt.invoice_named", { supplierDocNo: head.supplier_doc_no, supplierDocDate: head.supplier_doc_date ? tr("receipt.invoice_from", { supplierDocDate: dmy(head.supplier_doc_date) }) : "" }) : "";
  const subtitle = [metaText, invoice].filter(Boolean).join(" · ");
  // «Итого»: количество, сумма в ценах продажи (под «Ценой продажи») и сумма закупа (замечание 19 к b1.3).
  // Суммы и наценка — от сервера (ТЗ §12.2; замечание 227).
  const saleTotal = doc.total_sale;
  const sheetCost = only ? inSheet.reduce<number | null>((a, l) => (a === null || l.amount === null ? null : a + l.amount), 0) : doc.total_cost;
  const sheetQty = String(only ? inSheet.reduce((a, l) => a + l.qty, 0) : doc.total_qty);
  const sheetTotal = seeCost
    ? [tr("kit.total"), "", sheetQty, "", "", "", sheetCost === null ? "—" : formatMoney(sheetCost)]
    : [tr("kit.total"), "", sheetQty, "", only ? "" : formatMoney(saleTotal)];
  // «В ценах продажи» и наценка — строкой под таблицей, а не в узком столбце (замечание 59 к b1.6).
  const sheetSummary = [tr("receipt.sale_total", { saleTotal: formatMoney(saleTotal) }), doc.markup_bp !== null ? tr("receipt.markup_value", { markupBp: formatPercentBp(doc.markup_bp) }) : ""].filter(Boolean).join(" · ");
  const sheetTable = { head: sheetHead, rows: sheetLines, total: sheetTotal, summary: only ? undefined : sheetSummary };
  // З-1 — приход по закупочной стоимости: без цены продажи и наценки (замечание 538).
  const salePriceAt = sheetHead.indexOf(tr("common.sale_price"));
  const noSale = (row: string[]) => row.filter((_, i) => i !== salePriceAt);
  const orderTable = { head: noSale(sheetHead), rows: sheetLines.map(noSale), total: noSale(sheetTotal) };
  const fileNo = `${noText(doc.number) || tr("receipt.new_m")} ${dmy(doc.doc_date)}`;
  const sheetSub = only ? [dmy(head.doc_date), countGoods(only.length)].join(" · ") : subtitle;
  const sheetMark = draft ? tr("kit.draft") : undefined;
  const menu: DocMenuItem[] = [
                // Загрузка из Excel в открытый черновик (ADR-0028 п. 7; замечание 68 к b1.6).
                ...(editable ? [{ icon: "file" as const, label: tr("receipt.load_from_excel"), href: `${stockHref("receipts", id)}/excel` }] : []),
                { icon: "share", label: tr("kit.share_all"), popup: "dialog", disabled: lines.length === 0, title: lines.length === 0 ? tr("stock.share_empty") : undefined, onClick: () => setShare("form") }, ...(editable ? [{ icon: "trash" as const, label: tr("common.delete_draft"), danger: true, onClick: () => setDialog("delete") }] : []),
              ];
  const totals = [
          { label: tr("kit.quantity"), value: String(doc.total_qty) },
          ...(doc.total_cost !== null ? [{ label: tr("common.purchase_sum"), value: formatMoney(doc.total_cost) }] : []),
          { label: tr("common.in_sale_prices"), value: formatMoney(doc.total_sale) },
          ...(doc.markup_bp !== null ? [{ label: tr("common.markup"), value: formatPercentBp(doc.markup_bp) }] : []),
  ];
  const warnings = (
    <>
          {/* Чужой черновик — сразу сказано, почему только просмотр (замечание 185). */}
          {draft && <AlsoHere others={doc.others} />}
          {draft && !editable && (
            <Banner kind="info">
              {tr("common.draft_of")} {doc.author} {tr("common.view_only")} {can(env, INFO.draft) ? tr("common.only_own_drafts") : tr("common.drafts_by_right")}
            </Banner>
          )}
{draft && doc.unposted_at && (
        <DoneBanner tone="warn" strong={tr("common.unposted_by", { replace: shortDateTime(doc.unposted_at).replace(",", tr("common.at_time")) })}>
          {doc.unpost_reason ?? ""}
        </DoneBanner>
      )}
      {!draft && doc.posted_at && <DoneBanner strong={tr("common.posted_at", { posted: INFO.posted, replace: shortDateTime(doc.posted_at).replace(",", tr("common.at_time")) })}>{tr("receipt.posted_note")}</DoneBanner>}
      {draft && doubtful.length > 0 && (
        <Banner kind="warn" action={editable ? (
                <Button variant="secondary" onClick={() => void checked(doubtful.map((l) => l.sku_id))}>
                  {tr("assistant.checked_all")}
                </Button>
              ) : undefined}>
          {tr("assistant.doubts", { n: doubtful.length })}
        </Banner>
      )}
      {saveError && (
        <ErrorBanner
          message={saveState === "conflict" ? tr("receipt.reload_receipt", { saveError }) : saveError}
          onRetry={saveState === "conflict" ? () => void load() : () => void save()}
        />
      )}
    </>
  );
  const after = (
    <>
      {/* Чужой черновик без права менять — тоже только просмотр (замечание 184). */}
      {panel && panel.kind === "edit" && !editable && (
        <ProductView session={env.session} productId={panel.productId} lines={panel.lines} placeCode={(lid) => locationCode(lid).replace("—", "")} onClose={() => setPanel(null)} seeCost={seeCost} onEdit={refs && onCorrect ? () => onCorrect(panel.productId) : undefined} rev={cardRev} />
      )}
      {panel && refs && (editable || panel.kind !== "edit") && (
        <ProductPanel
          session={env.session}
          receiptId={id}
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
          onEditCard={onCorrect}
          rev={cardRev}
        />
      )}
      {correct && refs && <ProductCorrect env={env} refs={refs} id={correct} onSaved={corrected} onClose={() => setCorrect(null)} />}
      {dialog === "post" && (
        <ActionConfirm group="receipt"
          variant="pin"
          title={tr("receipt.post_receipt")}
          // Что проводим — одной строкой (замечание 103 к b1.6).
          text={[
            [qtyText(doc.qty_units), formatMoney(doc.total_cost ?? doc.total_sale), supplier?.name ?? doc.supplier_name].filter(Boolean).join(" · "),
            // Цена продажи товара в каталоге изменится — сказано заранее (замечание 222).
            priceChanges > 0 ? tr("receipt.prices_will_change", { priceChanges, priceChanges2: plural(priceChanges, trForms("common.product_forms")) }) : "",
            // Поставщик необязателен, но без него — предупреждение (ADR-0031 п. 7), в этом же окне (замечание 1304).
            head.supplier_id ? "" : tr("receipt.no_supplier_text"),
          ]
            .filter(Boolean)
            .join(". ")}
          okLabel={tr("kit.confirm")}
          danger={false}
          onConfirm={post}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "unpost" && (
        <ActionConfirm group="unpost"
          title={tr("receipt.unpost_question")}
          text={[tr("receipt.unpost_text"), ...unpostNotes].join(" ")}
          okLabel={tr("common.unpost")}
          reasonLabel={tr("common.unpost_reason")}
          reasons={(refs?.reasons ?? []).filter((r) => r.operation === "unpost").map((r) => r.name)}
          blocked={unpostBlocked ?? undefined}
          onConfirm={unpost}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title={tr("receipt.delete_draft_question", { doc: numSuffix(doc.number) })}
          text={deleteText(doc.lines)}
          okLabel={tr("common.delete")}
          pin={false}
          onConfirm={remove}
          onClose={() => setDialog(null)}
        />
      )}
      {share && (
        <PrintExport
          doc="receipt"
          session={session}
          storeName={env.me.store_name}
          title={title}
          subtitle={sheetSub}
          forms={[
            { key: "form", title: tr("common.receipt"), desc: tr("receipt.our_form"), name: tr("common.receipt"), heading: title, subtitle: sheetSub, table: sheetTable, fileName: tr("receipt.file", { doc: fileNo }), mark: sheetMark, sign: true },
            {
              key: "order",
              title: tr("print.receipt_order"),
              desc: tr("print.receipt_order_desc"),
              name: tr("print.receipt_order"),
              heading: `${tr("print.receipt_order")} · ${title}`,
              subtitle: sheetSub,
              table: orderTable,
              fileName: tr("print.receipt_order_file", { doc: fileNo }),
              official: tr("print.receipt_order_law"),
              mark: sheetMark,
              sign: true,
            },
          ]}
          parts={docParts(histHead, histRows, inSheet)}
          labels={!draft && can(env, "stock.labels.print") ? { kind: "goods", byDoc: true, load: () => labelsOfDocs(session, [id]) } : undefined}
          initial={share === "form" ? undefined : "labels"}
          auto={share === "auto"}
          onError={setNote}
          onPrinted={() => void loadHistory()}
          onClose={() => {
            setShare(null);
            setOnly(null);
          }}
        />
      )}
    </>
  );
  if (Steps && !draft) return <Steps.Posted />;
  if (Steps)
    return (
      <Steps.Draft
        editable={editable}
        kind="receipts"
        head={editable && refs ? <HeadPanel live session={session} title={title} head={head} suppliers={suppliers} canCreateSupplier={can(env, "stock.suppliers.manage")} onSupplierCreated={supplierCreated} onSave={saveHead} /> : null}
        summary={subtitle}
        total={noLines ? "" : [qtyText(doc.qty_units), formatMoney(doc.total_cost ?? doc.total_sale)].filter(Boolean).join(", ")}
        saved={editable ? savedText : undefined}
        banners={warnings}
        note={note}
        undo={undoRm.bar}
        rows={byKey(lines, (l) => l.product_id).map((ls) => {
          const l = ls[0];
          const qty = ls.reduce((a, x) => a + x.qty, 0);
          const sum = ls.some((x) => x.amount === null) ? null : ls.reduce((a, x) => a + (x.amount ?? 0), 0);
          const noCost = l.cost_unknown || l.unit_cost === null;
          return {
            key: l.product_id,
            title: l.name,
            photo: l.photo,
            sizes: sizesText(ls),
            sub: l.article,
            // Сумма закупа и из чего она; без права видеть закупку — цена продажи.
            value: !seeCost || noCost ? formatMoney(l.sale_price) : sum === null ? "…" : formatMoney(sum),
            tag: !seeCost ? `${qty}` : noCost ? tr("common.cost_not_set") : `${qty} × ${numberField((l.unit_cost ?? 0) / 100)}`,
            warn: ls.map((x) => x.doubt).filter(Boolean).join("; ") || undefined,
            onOpen: () => setPanel({ kind: "edit", productId: l.product_id, lines: ls }),
            onRemove: editable ? () => undoRm.remove(lines, lines.filter((x) => x.product_id !== l.product_id), l.name) : undefined,
          };
        })}
        onAdd={(find) => setPanel({ kind: "add", find })}
        onShareMany={(keys) => {
          setOnly(keys);
          setShare("form");
        }}
        onRemoveMany={(keys) => undoRm.remove(lines, lines.filter((x) => !keys.includes(x.product_id)), countGoods(keys.length))}
        onCode={(code) => void scanToLines(code)}
        busy={panel !== null}
        totals={totals}
        menu={menu}
        post={doc.can_post ? { blocked: noLines ? tr("common.add_one_product") : null, onClick: () => setDialog("post") } : null}
        history={history}
        after={after}
      />
    );
  return (
    <DocumentScreen
      header={
        headPanel && refs ? (
        <HeadPanel
          session={session}
          title={title}
          head={head}
          suppliers={suppliers}
          canCreateSupplier={can(env, "stock.suppliers.manage")}
          onSupplierCreated={supplierCreated}
          onSave={(h) => {
            setHead(h);
            touch();
            setHeadPanel(false);
          }}
          onClose={() => setHeadPanel(false)}
        />
        ) : (
<DocHeader
        title={title}
        status={<DocStatus status={draft ? "draft" : "posted"} posted={INFO.posted} />}
        // Подпись под заголовком серая, как в списании и переоценке (ADR-0037 п. 3).
        // № и дата накладной видны и после сохранения шапки (замечание 537).
        meta={subtitle}
        comment={head.comment}
        saved={editable ? savedText : undefined}
        actions={
          // Узкое окно: «Провести» — кнопкой, остальное — в «⋯» (замечание 61 к b1.6).
          draft ? (
            <DocActions
              doc
              primary={
                <>
                  {editable && !fresh && <ToolButton icon="pencil" label={tr("kit.edit")} text={tr("kit.edit")} onClick={() => setHeadPanel(true)} />}
                  {doc.can_post && (
                  <ToolButton
                    icon="checkCircle"
                    kind="primary"
                    label={tr("common.post")}
                    text={tr("common.post")}
                    disabled={noLines}
                    title={noLines ? tr("common.add_one_product") : tr("common.post")}
                    onClick={() => setDialog("post")}
                  />
                )}
                </>
              }
              items={menu}
            />
          ) : (
            <DocActions doc items={[{ icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setShare("form") }, ...(doc.can_unpost ? [{ icon: "xCircle" as const, label: tr("common.unpost"), danger: true, onClick: () => void askUnpost() }] : [])]} />
          )
        }
      />
        )
      }
      banners={
        <>
          {fresh && editable && !headPanel && refs && (
        <HeadPanel
          live
          session={session}
          title={title}
          head={head}
          suppliers={suppliers}
          canCreateSupplier={can(env, "stock.suppliers.manage")}
          onSupplierCreated={supplierCreated}
          onSave={saveHead}
        />
          )}
          {warnings}
        </>
      }
      lines={
<DocSection
        title={tr("common.positions_count", { lines: lines.length })}
        label={tr("common.positions_title")}
        tools={
          <>
            {editable && <ToolButton icon="plusBold" kind="primary" label={tr("common.add_product")} onClick={() => setPanel({ kind: "add" })} />}
            <ColumnsMenu
              columns={lineColumns.filter((c) => c.title).map((c, i) => ({ key: c.key, title: c.title, locked: i === 0 }))}
              order={lineView.order}
              hidden={lineView.hidden}
              photo={{ shown: lineView.photo !== false, onChange: (on) => setLineView({ ...lineView, photo: on }) }}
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
          <div className="uk-ds__empty">{tr("common.no_positions")}</div>
        ) : (
          <DataTable
            caption={tr("common.doc_positions")}
            columns={lineColumns}
            rows={lines}
            rowKey={(l) => l.key}
            onRowClick={(l) => setPanel({ kind: "edit", productId: l.product_id, lines: productLines(l.product_id) })}
            rowLabel={(l) => tr("common.line_size", { l: l.name, sizeLabel: l.size_label ?? "—" })}
            order={lineView.order}
            hidden={lineView.hidden}
            minWidth={520}
            rowTone={(l) => (l.doubt ? "warn" : undefined)}
          />
        )}
      </DocSection>
      }
      totals={
<DocTotals
        empty={noLines}
        items={totals}
      />
      }
      history={
<DocSection
        title={tr("common.history")}
        label={tr("common.history")}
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
          <div className="uk-ds__empty">{tr("common.no_records")}</div>
        ) : (
          <DataTable caption={tr("common.doc_history")} columns={histColumns} rows={history} rowKey={(h) => `${h.at}-${h.action}`} order={histView.order} hidden={histView.hidden} minWidth={480} />
        )}
      </DocSection>
      }
      after={after}
    />
  );
}

/** Ячейка «Товар»: миниатюра главного фото, название, артикул. */
export function LineProduct({ session, line, view }: { session: string; line: Pick<Line, "name" | "article" | "photo">; view: ListView }) {
  const thumb = view.photo !== false;
  const [photo] = usePhotos(session, [thumb ? line.photo : null]);
  return <ProductCell name={line.name} article={line.article} photo={photo} thumb={thumb} />;
}

/** Вид таблицы (⚙): порядок и скрытые столбцы, запоминается на компьютере. */
export function useStoredView<T>(key: string, columns: Column<T>[]): [ListView, (v: ListView | null) => void] {
  return useListView(key, columns.map((c) => c.key), []);
}
