import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  dmy,
  DocActions,
  SizePills,
  ColumnsMenu,
  ConfirmDialog,
  DataTable,
  DocHeader,
  DocSection,
  DocStatus,
  DocTotals,
  DoneBanner,
  ErrorBanner,
  formatMoney,
  plural,
  Skeleton,
  StatusPill,
  ToolButton,
  useScanner,
  type Column,
  type ConfirmBy,
  DocumentScreen,
  ScreenLoading,
  IconButton,
  Icon,
  Banner,
  Button,
} from "@retail/ui-kit";
import { noText } from "../../../app/docNumber";
import { showNotice } from "../../../app/notice";
import { api, RequestError, type DocumentInput, type DocumentView, type HistoryEntry, type ReasonView } from "../../../api/client";
import { noBarcodeText } from "../../../app/scan";
import { useCrumbs } from "../../../app/crumbs";
import { replaceHash } from "../../../app/nav";
import { can, errorText, type StockEnv } from "../env";
import { AlsoHere } from "../AlsoHere";
import { useUndoRemove } from "../undo";
import { byKey, countGoods, DocStepsView, type DocMenuItem, sizesText } from "../docSteps";
import { DocHeadPanel, type DocHead } from "../DocHeadPanel";
import { deleteDraft, useDropEmptyDraft, useFollow } from "../drafts";
import { KINDS, docTitle, numSuffix, hashParam, lineNote, reasonTitle, stockHref } from "../kinds";
import { ACTION_TEXT, CONFIRM_TEXT, LineProduct, hhmm, historyNote, shortDateTime, useStoredView } from "../receipt/ReceiptDoc";
import { GroupPrice } from "./GroupPrice";
import { RevaluePanel, revalueReasons, bpText, type RevalueGroup, type RevaluePanelMode } from "./RevaluePanel";
import { PrintExport } from "../../print/PrintExport";
import { docParts, labelsOfDocs } from "../../print/model";
import { tr, trForms } from "../../../i18n";
import { ActionConfirm } from "../../../app/security";

/**
 * Черновик переоценки (макет RevalueDoc; ТЗ 9.4; ADR-0021, ADR-0022): товары целиком — все размеры с остатком,
 * «Было», «Стало», изменение в % и в ₸ по строке, итоги, история. Количество и суммы считает сервер по текущему
 * остатку; черновик сохраняется сам; проведение — с бейджем или PIN. Проведённая переоценка (макет RevalueDone,
 * ADR-0023) — только просмотр: плашка с кнопкой «Печать этикеток», строка открывает панель «Товар»,
 * «Отменить проведение» — с проверкой при открытии окна (цену уже меняли — нельзя) и причиной из справочника.
 */

const INFO = KINDS.revaluations;
const FORMS: [string, string, string] = trForms("common.pair_forms");

interface Line {
  key: string;
  sku_id: string;
  product_id: string;
  name: string;
  article: string;
  size_label: string | null;
  photo: string | null;
  qty: number;
  sale_price: number;
  new_price: number;
  change_bp: number | null;
  amount: number | null;
  reason_id: string;
  comment: string | null;
  photo_file_ids: string[];
  location_code: string | null;
}

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

function linesFrom(d: DocumentView): Line[] {
  return d.lines.map((l) => ({
    key: l.id,
    sku_id: l.sku_id,
    product_id: l.product_id,
    name: l.name,
    article: l.article,
    size_label: l.size_label,
    photo: l.product_photo_id,
    qty: l.qty,
    sale_price: l.sale_price,
    new_price: l.new_price ?? l.sale_price,
    change_bp: l.change_bp,
    amount: l.amount,
    reason_id: l.reason_id ?? "",
    comment: l.comment,
    photo_file_ids: l.photo_file_ids,
    location_code: l.location_code,
  }));
}

function toInput(d: DocumentView, lines: Line[], version: number): DocumentInput {
  return {
    version,
    doc_date: d.doc_date,
    supplier_id: null,
    supplier_doc_no: null,
    supplier_doc_date: null,
    reason_id: null,
    comment: d.comment,
    lines: lines.map((l) => ({
      sku_id: l.sku_id,
      qty: l.qty,
      unit_cost: null,
      sale_price: null,
      new_price: l.new_price,
      location_id: null,
      reason_id: l.reason_id || null,
      reason_text: null,
      comment: l.comment,
      photo_file_ids: l.photo_file_ids,
    })),
  };
}

/** Изменение цены строки: «−20 %» — уценка оранжевая, наценка зелёная (макет RevalueDoc). */
function ChangePill({ bp }: { bp: number | null }) {
  if (bp === null) return <>—</>;
  return <StatusPill kind={bp < 0 ? "warn" : "ok"}>{`${bpText(bp)} %`}</StatusPill>;
}

export function RevalueDoc({ env, id }: { env: StockEnv; id: string }) {
  const Steps = useContext(DocStepsView);
  const session = env.session;
  const [doc, setDoc] = useState<DocumentView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<ReasonView[]>([]);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [dialog, setDialog] = useState<"post" | "unpost" | "delete" | null>(null);
  /** Почему отменить проведение нельзя — узнаётся при открытии окна (ADR-0023 п. 2). */
  const [unpostBlocked, setUnpostBlocked] = useState<string | null>(null);
  // Что будет с ценами при отмене (ADR-0036 п. 5).
  const [unpostNotes, setUnpostNotes] = useState<string[]>([]);
  const [unpostReasons, setUnpostReasons] = useState<string[]>([]);
  const [panel, setPanel] = useState<RevaluePanelMode | null>(null);
  /** Телефон: новая цена сразу нескольким отмеченным товарам. */
  const [repricing, setRepricing] = useState<{ keys: string[]; done: () => void } | null>(null);
  // Окно «Печать и экспорт»: обычное, сразу на этикетках или печать этикеток без вопроса.
  const [share, setShare] = useState<"form" | "labels" | "auto" | null>(null);
  /** Отмеченные товары: печать и отправка — только по ним; `null` — весь документ. */
  const [only, setOnly] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // Поля шапки открыты «Изменить»; у нового документа без товаров они открыты сразу (ADR-0088).
  const [headPanel, setHeadPanel] = useState(false);
  const [fresh, setFresh] = useState(false);

  // Окружение раздела пересоздаётся при каждой перерисовке — загрузка зависит только от сессии и документа.
  const envRef = useRef(env);
  envRef.current = env;
  const first = useRef(true);
  const version = useRef(0);
  const edits = useRef(0);
  const docRef = useRef<DocumentView | null>(null);
  const linesRef = useRef<Line[]>([]);
  docRef.current = doc;
  linesRef.current = lines;

  // Каким документ получен: сервер берёт только изменённое здесь, правки с других устройств остаются (ADR-0137).
  const base = useRef<DocumentInput | null>(null);

  const adopt = useCallback((d: DocumentView) => {
    version.current = d.version;
    base.current = toInput(d, linesFrom(d), d.version);
    setDoc(d);
    setLines(linesFrom(d));
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      // Новые записи сверху, как в истории товара (замечание 405): так отдаёт сервер.
      setHistory(await api.history(session, id));
    } catch {
      setHistory([]);
    }
  }, [session, id]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await api.document(session, id);
      if (d.doc_type !== INFO.docType) {
        setLoadError(tr("revalue.not_found"));
        return;
      }
      adopt(d);
      setSaveState("saved");
      if (first.current) setFresh(d.status === "draft" && d.lines.length === 0);
      first.current = false;
      void loadHistory();
      const refs = await api.references(session);
      setReasons(refs.reasons.filter((r) => r.operation === "revalue"));
      setUnpostReasons(refs.reasons.filter((r) => r.operation === "unpost").map((r) => r.name));
    } catch (e) {
      // Документа нет (удалён черновик, «Вперёд» на него) — список вместо «не найден» с «Повторить» (замечание 41 к b1.6).
      if (e instanceof RequestError && e.status === 404) replaceHash(stockHref("revaluations"));
      else {
        const t = errorText(envRef.current, e, tr("revalue.load_failed"));
        if (t) setLoadError(t);
      }
    }
  }, [session, id, adopt, loadHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveNow = useCallback(async () => {
    const d0 = docRef.current;
    if (!d0) return;
    const mine = edits.current;
    setSaveState("saving");
    setSaveError(null);
    try {
      const sent = toInput(d0, linesRef.current, version.current);
      const d = await api.saveDocument(session, "revaluations", id, { ...sent, base: base.current ?? undefined });
      version.current = d.version;
      base.current = edits.current === mine ? toInput(d, linesFrom(d), d.version) : sent;
      // Шапку изменили, пока шло сохранение, — остаётся набранное, оно уйдёт следующим.
      setDoc((cur) => (cur && edits.current !== mine ? { ...d, doc_date: cur.doc_date, comment: cur.comment } : d));
      // История — сразу: что добавлено, убрано, изменено (замечание 237).
      void loadHistory();
      savedEdits.current = mine;
      if (edits.current === mine) {
        // Ответ сервера несёт расчёт: количество по остатку, изменение по строкам и итоги.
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
  }, [saveState, lines, save]);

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
  useDropEmptyDraft(env.session, "revaluations", id, draft && lines.length === 0);
  useFollow(session, "revaluations", doc, saveState === "saved" && !panel && !headPanel && !dialog && !share, (d) => {
    adopt(d);
    void loadHistory();
  });
  // Чужой черновик при праве «свои» — только просмотр (замечание 134 к b1.6): решает сервер.
  const editable = draft && can(env, INFO.draft) && doc.editable;
  const seeCost = can(env, "stock.products.view_cost");

  // Товар документа — для панели «Изменить товар».
  const groupOf = (productId: string): RevalueGroup | null => {
    const same = lines.filter((x) => x.product_id === productId);
    const l = same[0];
    if (!l) return null;
    return {
      product_id: l.product_id,
      name: l.name,
      article: l.article,
      sale_price: l.sale_price,
      new_price: l.new_price,
      reason_id: l.reason_id,
      comment: l.comment,
      photo_file_ids: l.photo_file_ids,
      qty: Object.fromEntries(same.map((x) => [x.sku_id, x.qty])),
    };
  };

  // «Переоценить» из карточки товара (ADR-0027): черновик открывается сразу с панелью этого товара — цену вводит
  // сотрудник, пустую строку переоценки сервер не принимает.
  const preset = useRef(hashParam(window.location.hash, "product"));
  // Черновик создан кнопкой «%» в карточке только ради этого товара: закрыли панель без «Добавить» — черновик
  // удаляется, программа возвращается в карточку (замечание 7 к b1.4).
  const fromCard = useRef(hashParam(window.location.hash, "fresh") === "1" ? hashParam(window.location.hash, "product") : null);
  useEffect(() => {
    const pid = preset.current;
    if (!pid || !doc || doc.status !== "draft") return;
    preset.current = null;
    void (async () => {
      try {
        const c = await api.product(session, pid);
        const p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === pid);
        if (!p || p.skus.every((s) => s.qty <= 0)) return setNote(tr("revalue.zero_stock", { c: c.name }));
        setPanel({ kind: "add", scan: { product: p } });
      } catch {
        setNote(tr("revalue.open_product_failed"));
      }
    })();
  }, [doc, session]);

  // Сканер (ввод с клавиатуры и Enter, ADR-0022 п. 4): товар уже в переоценке — открывается он; нет — «Добавить
  // товар» с этим товаром; остатка нет совсем — сообщение. Панель открыта — скан уходит в неё.
  const [scanned, setScanned] = useState<{ code: string; seq: number } | null>(null);
  const onCode = (code: string) => {
    if (panel) {
      setScanned({ code, seq: Date.now() });
      return;
    }
    void (async () => {
      let b;
      try {
        b = await api.barcode(session, code);
      } catch {
        setNote(noBarcodeText(code, tr("common.barcode_not_found_search", { q: code })));
        return;
      }
      try {
        const g = groupOf(b.product_id);
        if (g) return setPanel({ kind: "edit", group: g });
        const c = await api.product(session, b.product_id);
        const p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id);
        if (!p || p.skus.every((s) => s.qty <= 0)) return setNote(tr("revalue.zero_stock", { c: c.name }));
        setPanel({ kind: "add", scan: { product: p } });
      } catch {
        setNote(tr("common.find_product_retry"));
      }
    })();
  };
  useScanner(onCode, editable && !dialog && !share && !headPanel);

  const title = doc ? docTitle(INFO, doc.number) : INFO.title;
  useCrumbs([{ label: tr("kit.stock"), href: "#/stock" }, { label: INFO.tab, href: stockHref("revaluations") }, { label: title }]);

  const setGroup = (old: RevalueGroup | null, next: RevalueGroup) => {
    setLines((ls) => {
      // Изменённый товар остаётся на своём месте в таблице.
      const at = ls.findIndex((x) => x.product_id === next.product_id);
      const kept = ls.filter((x) => x.product_id !== next.product_id);
      const prev = ls.filter((x) => x.product_id === next.product_id);
      const added: Line[] = Object.entries(next.qty).map(([sku, n]) => {
        const p = prev.find((x) => x.sku_id === sku);
        return {
          key: p?.key ?? `new-${sku}-${Date.now()}`,
          sku_id: sku,
          product_id: next.product_id,
          name: next.name,
          article: next.article,
          size_label: p?.size_label ?? null,
          photo: p?.photo ?? null,
          qty: n,
          sale_price: next.sale_price,
          new_price: next.new_price,
          // Изменение и суммы — после ответа сервера.
          change_bp: p && p.new_price === next.new_price ? p.change_bp : null,
          amount: null,
          reason_id: next.reason_id,
          comment: next.comment,
          photo_file_ids: next.photo_file_ids,
          location_code: p?.location_code ?? null,
        };
      });
      const out = [...kept];
      out.splice(at >= 0 ? at : out.length, 0, ...added);
      return out;
    });
    touch();
    setPanel(null);
    const n = Object.values(next.qty).reduce((a, b) => a + b, 0);
    setNote(lineNote("revaluations", old ? "changed" : "added", next.name, `${n} ${plural(n, FORMS)}`));
  };

  const removeProduct = (productId: string, name: string) => {
    setLines((ls) => ls.filter((x) => x.product_id !== productId));
    touch();
    setPanel(null);
    setNote(lineNote("revaluations", "removed", name));
  };

  const confirmation = (by: ConfirmBy) => by;

  const post = async (by: ConfirmBy) => {
    await flush();
    const d = await api.postDocument(session, "revaluations", id, confirmation(by));
    adopt(d);
    setSaveState("saved");
    setDialog(null);
    void loadHistory();
  };

  const askUnpost = async () => {
    try {
      const c = await api.unpostCheck(session, id);
      setUnpostBlocked(c.allowed ? null : (c.reason ?? tr("common.cannot_unpost")));
      setUnpostNotes(c.notes ?? []);
    } catch {
      // Проверить не удалось — окно откроется обычным, сервер всё равно проверит при отмене.
      setUnpostBlocked(null);
    }
    setDialog("unpost");
  };

  const unpost = async (by: ConfirmBy, reason: string) => {
    const d = await api.unpostDocument(session, id, confirmation(by), reason);
    adopt(d);
    setSaveState("saved");
    setDialog(null);
    void loadHistory();
  };

  const remove = async () => {
    await deleteDraft(session, "revaluations", id);
    // Удалённый черновик не остаётся в истории переходов (замечание 21 к b1.5).
    replaceHash(stockHref("revaluations"));
    showNotice(tr("revalue.draft_deleted", { doc: numSuffix(doc?.number ?? null) }));
  };

  // Причина — с заглавной, как в списке переоценок (ADR-0018 п. 2; замечание 22 к b1.5).
  const reasonOf = (l: Line) => reasonTitle(reasons.find((r) => r.id === l.reason_id)?.name ?? "");
  const pending = saveState !== "saved";
  const money = (v: number | null, sign = false) => (v === null ? (pending ? "…" : "—") : formatMoney(v, sign));

  const lineColumns: Column<Line>[] = [
    { key: "product", title: tr("kit.product"), flex: true, render: (l) => <LineProduct session={session} line={l} view={lineView} /> },
    { key: "size", width: 80, title: tr("kit.size"), render: (l) => <SizePills sizes={[{ label: l.size_label ?? "—" }]} /> },
    { key: "qty", width: 90, title: tr("kit.quantity"), render: (l) => <b>{l.qty}</b> },
    { key: "place", width: 80, hideBelow: 1000, title: tr("common.place"), render: (l) => l.location_code ?? "—" },
    { key: "old", width: 110, title: tr("revalue.was"), render: (l) => <span className="uk-rv-money">{formatMoney(l.sale_price)}</span> },
    { key: "new", width: 110, title: tr("revalue.became"), render: (l) => <b className="uk-rv-money">{formatMoney(l.new_price)}</b> },
    // Причина — у каждой строки (ADR-0021 п. 1, замечание 61 к b1.2).
    { key: "reason", width: 130, hideBelow: 900, title: tr("kit.reason"), wrap: true, render: (l) => reasonOf(l) || "—" },
    // Плашка «−58,3 %» не обрезается: столбец не уже её (замечания 11 и 810).
    { key: "pct", width: 128, hideBelow: 760, title: tr("common.change_col"), render: (l) => (l.change_bp === null && pending ? "…" : <ChangePill bp={l.change_bp} />) },
    { key: "sum", width: 130, title: tr("revalue.change_sum"), align: "right", render: (l) => <b className="uk-rv-money">{money(l.amount, true)}</b> },
    {
      key: "x",
      title: "",
      width: 52,
      render: (l) =>
        editable ? (
          <IconButton label={tr("revalue.remove_line", { l: l.name })} onClick={() => undoRm.remove(lines, lines.filter((x) => x.product_id !== l.product_id), l.name)}>
            <Icon name="close" size={18} strokeWidth={2} />
          </IconButton>
        ) : null,
    },
  ];
  const histColumns: Column<HistoryEntry>[] = [
    { key: "at", title: tr("common.date_time"), width: 160, render: (h) => shortDateTime(h.at) },
    { key: "what", title: tr("common.action"), render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: tr("common.employee"), render: (h) => h.author || "—" },
    { key: "conf", hideBelow: 760, title: tr("common.confirmation"), render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", hideBelow: 600, title: tr("common.comment"), wrap: true, clamp: false, minWidth: 200, render: (h) => <span className="uk-text-soft">{historyNote(h)}</span> },
  ];
  const [lineView, setLineView] = useStoredView("revalue.lines", lineColumns);
  const [histView, setHistView] = useStoredView("revalue.history", histColumns);

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc) return <ScreenLoading label={tr("revalue.loading")} />;
  const totalQty = lines.reduce((a, l) => a + l.qty, 0);
  const metaText = `${dmy(doc.doc_date)} · ${totalQty} ${plural(totalQty, FORMS)}`;
  const savedText = saveState === "saved" && (lines.length > 0 || doc.version > 1) ? tr("common.saved_at", { updatedAt: hhmm(doc.updated_at) }) : saveState === "dirty" || saveState === "saving" ? tr("common.saving_now") : undefined;
  const noLines = lines.length === 0;
  const postBlocked = noLines ? tr("common.add_one_product") : lines.some((l) => !l.reason_id) ? tr("revalue.reason_each") : null;

  const sheetHead = [tr("kit.product"), tr("kit.size"), tr("kit.quantity"), tr("common.place"), tr("revalue.was"), tr("revalue.became"), tr("common.change_col"), tr("revalue.change_sum")];
  const inSheet = only ? lines.filter((l) => only.includes(l.product_id)) : lines;
  const sheetSub = only ? `${dmy(doc.doc_date)} · ${countGoods(only.length)}` : metaText;
  const sheetLines = inSheet.map((l) => [
    tr("common.price_article", { salePrice: l.name, article: l.article }),
    l.size_label ?? "—",
    String(l.qty),
    l.location_code ?? "—",
    formatMoney(l.sale_price),
    formatMoney(l.new_price),
    l.change_bp === null ? "—" : `${bpText(l.change_bp)} %`,
    l.amount === null ? "—" : formatMoney(l.amount, true),
  ]);
  const sheetChange = only ? inSheet.reduce<number | null>((a, l) => (a === null || l.amount === null ? null : a + l.amount), 0) : doc.total_change;
  const sheetTotal = [tr("kit.total"), "", String(inSheet.reduce((a, l) => a + l.qty, 0)), "", "", "", "", sheetChange === null ? "—" : formatMoney(sheetChange, true)];
  const histRows = (history ?? []).map((h) => [shortDateTime(h.at), ACTION_TEXT[h.action] ?? h.action, h.author || "—", CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by, historyNote(h)]);
  const histHead = [tr("common.date_time"), tr("common.action"), tr("common.employee"), tr("common.confirmation"), tr("common.comment")];
  const saveHead = (h: DocHead) => {
    setDoc({ ...doc, doc_date: h.doc_date, comment: h.comment || null });
    touch();
  };
  const menu: DocMenuItem[] = [{ icon: "share", label: tr("kit.share_all"), popup: "dialog", disabled: lines.length === 0, title: lines.length === 0 ? tr("stock.share_empty") : undefined, onClick: () => setShare("form") }, ...(editable ? [{ icon: "trash" as const, label: tr("common.delete_draft"), danger: true, onClick: () => setDialog("delete") }] : [])];
  const totals = [
          { label: tr("kit.quantity"), value: String(totalQty) },
          // Итоги — расчёт сервера; пока черновик не сохранён — «…».
          { label: tr("revalue.was_in_sale_prices"), value: pending ? "…" : formatMoney(doc.total_sale) },
          { label: tr("revalue.became"), value: pending ? "…" : formatMoney(doc.total_sale_new ?? doc.total_sale) },
          { label: tr("common.change_col"), value: pending ? "…" : formatMoney(doc.total_change ?? 0, true) },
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
{/* После печати этикеток — когда напечатаны; ссылка остаётся, чтобы допечатать (ADR-0023 п. 4). */}
      {!draft && doc.posted_at && (
        <DoneBanner strong={tr("common.posted_at", { posted: INFO.posted, replace: shortDateTime(doc.posted_at).replace(",", tr("common.at_time")) })}>
          {tr("revalue.posted_note")}{" "}
          {doc.labels_printed_at && doc.labels_printed_count < doc.total_qty ? tr("revalue.labels_part", { printed: doc.labels_printed_count, total: doc.total_qty }) : doc.labels_printed_at ? tr("revalue.labels_printed", { replace: shortDateTime(doc.labels_printed_at).replace(",", tr("common.at_time")) }) : tr("revalue.labels_reminder")}
          {can(env, "stock.labels.print") ? <Button variant="text" onClick={() => setShare("labels")}>{tr("common.print_labels")}</Button> : tr("common.print_labels")}
        </DoneBanner>
      )}
      {draft && doc.unposted_at && (
        <DoneBanner tone="warn" strong={tr("common.unposted_by", { replace: shortDateTime(doc.unposted_at).replace(",", tr("common.at_time")) })}>
          {doc.unpost_reason ?? ""}
        </DoneBanner>
      )}
      {saveError && (
        <ErrorBanner
          message={saveState === "conflict" ? tr("revalue.reload", { saveError }) : saveError}
          onRetry={saveState === "conflict" ? () => void load() : () => void save()}
        />
      )}
    </>
  );
  const after = (
    <>
      {repricing && (
        <GroupPrice
          session={session}
          goods={byKey(lines, (l) => l.product_id)
            .filter((ls) => repricing.keys.includes(ls[0].product_id))
            .map(([l, ...more]) => ({ product_id: l.product_id, name: l.name, article: l.article, price: l.sale_price, photo_file_id: l.photo, sizes: [l, ...more].map((x) => ({ sku_id: x.sku_id, qty: x.qty })) }))}
          reasons={revalueReasons(reasons)}
          onSave={(groups) => {
            for (const g of groups) {
              const old = groupOf(g.product_id);
              setGroup(old, { ...g, comment: old?.comment ?? null, photo_file_ids: old?.photo_file_ids ?? [] });
            }
            setNote(tr("revalue.prices_set", { goods: countGoods(groups.length) }));
            repricing.done();
            setRepricing(null);
          }}
          onClose={() => setRepricing(null)}
        />
      )}
{panel && (
        <RevaluePanel
          session={session}
          reasons={reasons}
          mode={panel}
          scanned={scanned}
          seeCost={seeCost}
          onSave={(...args: Parameters<typeof setGroup>) => {
            fromCard.current = null;
            return setGroup(...args);
          }}
          inDoc={lines.map((l) => l.product_id)}
          onSaveMany={(groups) => {
            for (const g of groups) setGroup(null, g);
            setNote(tr("revalue.prices_set", { goods: countGoods(groups.length) }));
          }}
          onRemove={(g) => removeProduct(g.product_id, g.name)}
          onClose={() => {
            setPanel(null);
            const pid = fromCard.current;
            fromCard.current = null;
            if (pid && doc && doc.status === "draft" && lines.length === 0) {
              void deleteDraft(session, "revaluations", id)
                .catch(() => undefined)
                .finally(() => {
                  // Удалённого черновика нет и в истории переходов: «Назад» не приведёт на «Переоценка не найдена»
                  // (замечание 21 к b1.5). Пока черновик удалялся, открыли другой экран — остаёмся на нём.
                  if (window.location.hash.startsWith(stockHref("revaluations", id))) replaceHash(stockHref("products", pid));
                });
            }
          }}
        />
      )}
      {dialog === "unpost" && (
        <ActionConfirm group="unpost"
          title={tr("revalue.unpost_question")}
          text={[tr("revalue.unpost_text"), ...unpostNotes].join(" ")}
          okLabel={tr("common.unpost")}
          reasonLabel={tr("common.unpost_reason")}
          reasons={unpostReasons}
          blocked={unpostBlocked ?? undefined}
          onConfirm={unpost}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "post" && (
        <ActionConfirm group="price" variant="pin" title={tr("revalue.post")} text={`${totalQty} ${plural(totalQty, FORMS)}${doc.total_change !== null ? tr("revalue.change_line", { totalChange: doc.total_change > 0 ? "+" : "", totalChange2: formatMoney(doc.total_change) }) : ""}`} okLabel={tr("kit.confirm")} danger={false} onConfirm={post} onClose={() => setDialog(null)} />
      )}
      {dialog === "delete" && (
        <ConfirmDialog title={tr("revalue.delete_draft_question", { doc: numSuffix(doc.number) })} text={tr("revalue.delete_draft_text")} okLabel={tr("common.delete")} pin={false} onConfirm={remove} onClose={() => setDialog(null)} />
      )}
      {share && (
        <PrintExport
          session={session}
          storeName={env.me.store_name}
          title={title}
          subtitle={sheetSub}
          forms={[
            { key: "form", title: tr("revalue.act"), name: tr("common.revaluation"), heading: title, subtitle: sheetSub, table: { head: sheetHead, rows: sheetLines, total: sheetTotal }, fileName: tr("common.revalue_file", { today: `${noText(doc.number) || tr("revalue.new_f")} ${dmy(doc.doc_date)}` }), mark: draft ? tr("kit.draft") : undefined, sign: true },
          ]}
          parts={docParts(histHead, histRows, inSheet)}
          labels={!draft && can(env, "stock.labels.print") ? { kind: "goods", byDoc: true, load: () => labelsOfDocs(session, [id]) } : undefined}
          initial={share === "form" ? undefined : "labels"}
          auto={share === "auto"}
          onError={setNote}
          onPrinted={() => void load()}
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
        kind="revaluations"
        head={editable ? <DocHeadPanel live title={title} head={{ doc_date: doc.doc_date, comment: doc.comment ?? "" }} onSave={saveHead} /> : null}
        summary={metaText}
        total={noLines ? "" : [`${totalQty} ${plural(totalQty, FORMS)}`, totals[3].value].join(", ")}
        saved={editable ? savedText : undefined}
        banners={warnings}
        note={note}
        undo={undoRm.bar}
        rows={byKey(lines, (l) => l.product_id).map((ls) => {
          const l = ls[0];
          const g = groupOf(l.product_id);
          return {
            key: l.product_id,
            title: l.name,
            photo: l.photo,
            sizes: sizesText(ls),
            sub: tr("revalue.was_price", { price: formatMoney(l.sale_price) }),
            value: formatMoney(l.new_price),
            tag: reasonOf(l) || tr("revalue.no_reason"),
            onOpen: () => g && setPanel({ kind: editable ? "edit" : "view", group: g }),
            onRemove: editable ? () => undoRm.remove(lines, lines.filter((x) => x.product_id !== l.product_id), l.name) : undefined,
          };
        })}
        onAdd={(find) => setPanel({ kind: "add", find })}
        onShareMany={(keys) => {
          setOnly(keys);
          setShare("form");
        }}
        onRemoveMany={(keys) => undoRm.remove(lines, lines.filter((x) => !keys.includes(x.product_id)), countGoods(keys.length))}
        group={{ icon: "percent", label: tr("revalue.new_price"), run: (keys, done) => setRepricing({ keys, done }) }}
        onCode={onCode}
        busy={panel !== null}
        totals={totals}
        menu={menu}
        post={doc.can_post ? { blocked: postBlocked, onClick: () => setDialog("post") } : null}
        history={history}
        after={after}
      />
    );
  return (
    <DocumentScreen
      header={
        headPanel ? (
            <DocHeadPanel
              title={title}
              head={{ doc_date: doc.doc_date, comment: doc.comment ?? "" }}
              onSave={(h) => {
                setDoc({ ...doc, doc_date: h.doc_date, comment: h.comment || null });
                touch();
                setHeadPanel(false);
              }}
              onClose={() => setHeadPanel(false)}
            />
        ) : (
<DocHeader
        title={title}
        status={<DocStatus status={draft ? "draft" : "posted"} posted={INFO.posted} />}
        meta={metaText}
        comment={doc.comment}
        saved={editable ? savedText : undefined}
        actions={
          // Узкое окно: «Провести» — кнопкой, остальное — в «⋯» (замечание 61 к b1.6).
          draft ? (
            <DocActions
              doc
              primary={
                <>
                  {editable && !fresh && <ToolButton icon="pencil" label={tr("kit.edit")} text={tr("kit.edit")} onClick={() => setHeadPanel(true)} />}
                  {doc.can_post && <ToolButton icon="checkCircle" kind="primary" label={tr("common.post")} text={tr("common.post")} disabled={Boolean(postBlocked)} title={postBlocked ?? tr("common.post")} onClick={() => setDialog("post")} />}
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
          {fresh && editable && !headPanel && (
            <DocHeadPanel
          live
              title={title}
              head={{ doc_date: doc.doc_date, comment: doc.comment ?? "" }}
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
            onRowClick={(l) => {
              const g = groupOf(l.product_id);
              // Чужой черновик без права менять — только просмотр (замечание 184).
              if (g) setPanel({ kind: editable ? "edit" : "view", group: g });
            }}
            rowLabel={(l) => tr("common.line_size_reason", { l: l.name, sizeLabel: l.size_label ?? "—", l2: reasonOf(l) || tr("revalue.no_reason") })}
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
