import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DocActions,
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
  plural,
  ShareDialog,
  ShareSheet,
  Skeleton,
  StatusPill,
  ToolButton,
  useScanner,
  XLSX_MIME,
  type Column,
  type ConfirmBy,
  type ShareSettings,
  DocumentScreen,
  ScreenLoading,
  IconButton,
  Icon,
  Banner,
} from "@retail/ui-kit";
import { showNotice } from "../../../app/notice";
import { api, RequestError, type DocumentInput, type DocumentView, type HistoryEntry, type ReasonView } from "../../../api/client";
import { useCrumbs } from "../../../app/crumbs";
import { can, errorText, type StockEnv } from "../env";
import { useUndoRemove } from "../undo";
import { useDropEmptyDraft } from "../drafts";
import { KINDS, docTitle, numSuffix, hashParam, lineNote, stockHref } from "../kinds";
import { dmy } from "../pages/ReceiptList";
import { reasonTitle } from "../pages/WriteoffList";
import { ACTION_TEXT, CONFIRM_TEXT, LineProduct, PrintSheet, hhmm, shortDateTime, useStoredView } from "../receipt/ReceiptDoc";
import { RevaluePanel, bpText, type RevalueGroup, type RevaluePanelMode } from "./RevaluePanel";

/**
 * Черновик переоценки (макет RevalueDoc; ТЗ 9.4; ADR-0021, ADR-0022): товары целиком — все размеры с остатком,
 * «Было», «Стало», изменение в % и в ₸ по строке, итоги, история. Количество и суммы считает сервер по текущему
 * остатку; черновик сохраняется сам; проведение — с бейджем или PIN. Проведённая переоценка (макет RevalueDone,
 * ADR-0023) — только просмотр: плашка со ссылкой «Печать этикеток ›», строка открывает панель «Товар»,
 * «Отменить проведение» — с проверкой при открытии окна (цену уже меняли — нельзя) и причиной из справочника.
 */

const INFO = KINDS.revaluations;
const FORMS: [string, string, string] = ["пара", "пары", "пар"];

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
  const [share, setShare] = useState(false);
  const [printing, setPrinting] = useState<ShareSettings | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Окружение раздела пересоздаётся при каждой перерисовке — загрузка зависит только от сессии и документа.
  const envRef = useRef(env);
  envRef.current = env;
  const version = useRef(0);
  const edits = useRef(0);
  const docRef = useRef<DocumentView | null>(null);
  const linesRef = useRef<Line[]>([]);
  docRef.current = doc;
  linesRef.current = lines;

  const adopt = useCallback((d: DocumentView) => {
    version.current = d.version;
    setDoc(d);
    setLines(linesFrom(d));
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      // Старые записи сверху, как в макете.
      setHistory((await api.history(session, id)).sort((a, b) => a.at.localeCompare(b.at)));
    } catch {
      setHistory([]);
    }
  }, [session, id]);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await api.document(session, id);
      if (d.doc_type !== INFO.docType) {
        setLoadError("Переоценка не найдена");
        return;
      }
      adopt(d);
      setSaveState("saved");
      void loadHistory();
      const refs = await api.references(session);
      setReasons(refs.reasons.filter((r) => r.operation === "revalue"));
      setUnpostReasons(refs.reasons.filter((r) => r.operation === "unpost").map((r) => r.name));
    } catch (e) {
      // Документа нет (удалён черновик, «Вперёд» на него) — список вместо «не найден» с «Повторить» (замечание 41 к b1.6).
      if (e instanceof RequestError && e.status === 404) window.location.replace(stockHref("revaluations"));
      else {
        const t = errorText(envRef.current, e, "Не удалось загрузить переоценку");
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
      const d = await api.saveDocument(session, "revaluations", id, toInput(d0, linesRef.current, version.current));
      version.current = d.version;
      setDoc(d);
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
        if (!p || p.skus.every((s) => s.qty === 0)) return setNote(`«${c.name}»: на складе 0 — переоценивать нечего`);
        setPanel({ kind: "add", scan: { product: p } });
      } catch {
        setNote("Не удалось открыть товар — добавьте его поиском");
      }
    })();
  }, [doc, session]);

  // Сканер (ввод с клавиатуры и Enter, ADR-0022 п. 4): товар уже в переоценке — открывается он; нет — «Добавить
  // товар» с этим товаром; остатка нет совсем — сообщение. Панель открыта — скан уходит в неё.
  const [scanned, setScanned] = useState<{ code: string; seq: number } | null>(null);
  useScanner(
    (code) => {
      if (panel) {
        setScanned({ code, seq: Date.now() });
        return;
      }
      void (async () => {
        let b;
        try {
          b = await api.barcode(session, code);
        } catch {
          setNote(`Штрихкод ${code} не найден — проверьте этикетку или найдите товар поиском`);
          return;
        }
        try {
          const g = groupOf(b.product_id);
          if (g) return setPanel({ kind: "edit", group: g });
          const c = await api.product(session, b.product_id);
          const p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id);
          if (!p || p.skus.every((s) => s.qty === 0)) return setNote(`«${c.name}»: на складе 0 — переоценивать нечего`);
          setPanel({ kind: "add", scan: { product: p } });
        } catch {
          setNote("Не удалось найти товар — попробуйте ещё раз");
        }
      })();
    },
    editable && !dialog && !share,
  );

  const title = doc ? docTitle(INFO, doc.number) : INFO.title;
  useCrumbs([{ label: "Склад", href: "#/stock" }, { label: INFO.tab, href: stockHref("revaluations") }, { label: title }]);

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

  const confirmation = (by: ConfirmBy) => (by.by === "pin" ? { by: "pin" as const, pin: by.pin, user_id: by.user_id } : { by: "badge" as const, code: by.code });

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
      setUnpostBlocked(c.allowed ? null : (c.reason ?? "Отменить проведение нельзя"));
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
    await api.deleteDocument(session, "revaluations", id);
    // Удалённый черновик не остаётся в истории переходов (замечание 21 к b1.5).
    window.location.replace(stockHref("revaluations"));
    showNotice(`Черновик переоценки${numSuffix(doc?.number ?? null)} удалён`);
  };

  // Причина — с заглавной, как в списке переоценок (ADR-0018 п. 2; замечание 22 к b1.5).
  const reasonOf = (l: Line) => reasonTitle(reasons.find((r) => r.id === l.reason_id)?.name ?? "");
  const pending = saveState !== "saved";
  const money = (v: number | null, sign = false) => (v === null ? (pending ? "…" : "—") : formatMoney(v, sign));

  const lineColumns: Column<Line>[] = [
    { key: "product", title: "Товар", flex: true, render: (l) => <LineProduct session={session} line={l} /> },
    { key: "size", width: 80, title: "Размер", render: (l) => <SizePills sizes={[{ label: l.size_label ?? "—" }]} /> },
    { key: "qty", width: 90, title: "Количество", render: (l) => <b>{l.qty}</b> },
    { key: "place", width: 80, hideBelow: 1000, title: "Место", render: (l) => l.location_code ?? "—" },
    { key: "old", width: 110, title: "Было", render: (l) => <span className="uk-rv-money">{formatMoney(l.sale_price)}</span> },
    { key: "new", width: 110, title: "Стало", render: (l) => <b className="uk-rv-money">{formatMoney(l.new_price)}</b> },
    // Причина — у каждой строки (ADR-0021 п. 1, замечание 61 к b1.2).
    { key: "reason", width: 130, hideBelow: 900, title: "Причина", wrap: true, render: (l) => reasonOf(l) || "—" },
    // Плашка «−58,3 %» не обрезается: столбец не уже её (замечание 11).
    { key: "pct", width: 90, hideBelow: 760, title: "Изменение", minWidth: 120, render: (l) => (l.change_bp === null && pending ? "…" : <ChangePill bp={l.change_bp} />) },
    { key: "sum", width: 130, title: "Сумма изменения", align: "right", render: (l) => <b className="uk-rv-money">{money(l.amount, true)}</b> },
    {
      key: "x",
      title: "",
      width: 52,
      render: (l) =>
        editable ? (
          <IconButton label={`Убрать из документа: ${l.name}`} onClick={() => undoRm.remove(lines, lines.filter((x) => x.product_id !== l.product_id), l.name)}>
            <Icon name="close" size={18} strokeWidth={2} />
          </IconButton>
        ) : null,
    },
  ];
  const histColumns: Column<HistoryEntry>[] = [
    { key: "at", title: "Дата и время", width: 160, render: (h) => shortDateTime(h.at) },
    { key: "what", title: "Действие", render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: "Сотрудник", render: (h) => h.author || "—" },
    { key: "conf", hideBelow: 760, title: "Подтверждение", render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", hideBelow: 600, title: "Комментарий", wrap: true, clamp: false, minWidth: 200, render: (h) => <span className="uk-text-soft">{h.comment || "—"}</span> },
  ];
  const [lineView, setLineView] = useStoredView("revalue.lines", lineColumns);
  const [histView, setHistView] = useStoredView("revalue.history", histColumns);

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc) return <ScreenLoading label="Загрузка переоценки" />;
  const totalQty = lines.reduce((a, l) => a + l.qty, 0);
  const metaText = `${dmy(doc.doc_date)} · ${totalQty} ${plural(totalQty, FORMS)}`;
  const labelsHref = stockHref("labels", id);
  const savedText = saveState === "saved" && lines.length > 0 ? `Сохранено · ${hhmm(doc.updated_at)}` : saveState === "dirty" || saveState === "saving" ? "Сохраняется…" : undefined;
  const noLines = lines.length === 0;
  const postBlocked = noLines ? "Добавьте хотя бы один товар" : lines.some((l) => !l.reason_id) ? "Укажите причину у каждого товара" : null;

  const sheetHead = ["Товар", "Размер", "Количество", "Место", "Было", "Стало", "Изменение", "Сумма изменения"];
  const sheetLines = lines.map((l) => [
    `${l.name} · арт. ${l.article}`,
    l.size_label ?? "—",
    String(l.qty),
    l.location_code ?? "—",
    formatMoney(l.sale_price),
    formatMoney(l.new_price),
    l.change_bp === null ? "—" : `${bpText(l.change_bp)} %`,
    l.amount === null ? "—" : formatMoney(l.amount, true),
  ]);
  const histRows = (history ?? []).map((h) => [shortDateTime(h.at), ACTION_TEXT[h.action] ?? h.action, h.author || "—", CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by, h.comment || "—"]);
  const histHead = ["Дата и время", "Действие", "Сотрудник", "Подтверждение", "Комментарий"];
  const extra = (s: ShareSettings) => (s.parts.includes("hist") ? [{ title: "История изменений", head: histHead, rows: histRows }] : undefined);
  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      const rows = [...sheetLines, ...(s.parts.includes("hist") ? [[], ["История изменений"], histHead, ...histRows] : [])];
      outputFile(s, s.fileName, buildXlsx("Переоценка", sheetHead, rows, `${title} · ${metaText}`), XLSX_MIME);
      return;
    }
    // Печать и PDF — окно печати системы (PDF файлом — веха В8).
    setPrinting(s);
  };

  return (
    <DocumentScreen
      header={
<DocHeader
        title={title}
        status={<DocStatus status={draft ? "draft" : "posted"} />}
        meta={metaText}
        saved={editable ? savedText : undefined}
        actions={
          // Узкое окно: «Провести» — кнопкой, остальное — в «⋯» (замечание 61 к b1.6).
          draft ? (
            <DocActions
              primary={can(env, INFO.post) && <ToolButton icon="checkCircle" kind="primary" label="Провести" text="Провести" disabled={Boolean(postBlocked)} title={postBlocked ?? "Провести"} onClick={() => setDialog("post")} />}
              items={[{ icon: "share", label: "Поделиться: печать, PDF, Excel", popup: "dialog", disabled: lines.length === 0, title: lines.length === 0 ? "Добавьте хотя бы один товар" : undefined, onClick: () => setShare(true) }, ...(editable ? [{ icon: "trash" as const, label: "Удалить черновик", danger: true, onClick: () => setDialog("delete") }] : [])]}
            />
          ) : (
            <DocActions items={[...(can(env, "stock.labels.print") ? [{ icon: "tag" as const, label: "Печать этикеток", text: "Этикетки", onClick: () => void (window.location.hash = labelsHref) }] : []), { icon: "share", label: "Поделиться: печать, PDF, Excel", popup: "dialog", onClick: () => setShare(true) }, ...(can(env, "stock.unpost") ? [{ icon: "xCircle" as const, label: "Отменить проведение", danger: true, onClick: () => void askUnpost() }] : [])]} />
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
{/* После печати этикеток — когда напечатаны; ссылка остаётся, чтобы допечатать (ADR-0023 п. 4). */}
      {!draft && doc.posted_at && (
        <DoneBanner strong={`Проведён ${shortDateTime(doc.posted_at).replace(",", " в")}.`}>
          Новые цены действуют в кассе, количество товара не изменилось.{" "}
          {doc.labels_printed_at ? `Этикетки напечатаны ${shortDateTime(doc.labels_printed_at).replace(",", " в")}: ` : "Не забудьте напечатать этикетки с новой ценой: "}
          {can(env, "stock.labels.print") ? <a href={labelsHref}>Печать этикеток ›</a> : "Печать этикеток"}
        </DoneBanner>
      )}
      {draft && doc.unposted_at && (
        <DoneBanner tone="warn" strong={`Проведение отменено ${shortDateTime(doc.unposted_at).replace(",", " в")}:`}>
          {doc.unpost_reason ?? ""}
        </DoneBanner>
      )}
      {saveError && (
        <ErrorBanner
          message={saveState === "conflict" ? `${saveError}. Загрузите переоценку заново` : saveError}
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
            onRowClick={(l) => {
              const g = groupOf(l.product_id);
              // Чужой черновик без права менять — только просмотр (замечание 184).
              if (g) setPanel({ kind: editable ? "edit" : "view", group: g });
            }}
            rowLabel={(l) => `${l.name}, размер ${l.size_label ?? "—"}, ${reasonOf(l) || "без причины"}`}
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
          { label: "Количество", value: String(totalQty) },
          // Итоги — расчёт сервера; пока черновик не сохранён — «…».
          { label: "Было в ценах продажи", value: pending ? "…" : formatMoney(doc.total_sale) },
          { label: "Стало", value: pending ? "…" : formatMoney(doc.total_sale_new ?? doc.total_sale) },
          { label: "Изменение", value: pending ? "…" : formatMoney(doc.total_change ?? 0, true) },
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
          onRemove={(g) => removeProduct(g.product_id, g.name)}
          onClose={() => {
            setPanel(null);
            const pid = fromCard.current;
            fromCard.current = null;
            if (pid && doc && doc.status === "draft" && lines.length === 0) {
              void api
                .deleteDocument(session, "revaluations", id)
                .catch(() => undefined)
                .finally(() => {
                  // Удалённого черновика нет и в истории переходов: «Назад» не приведёт на «Переоценка не найдена»
                  // (замечание 21 к b1.5).
                  window.location.replace(stockHref("products", pid));
                });
            }
          }}
        />
      )}
      {dialog === "unpost" && (
        <ConfirmDialog
          title="Отменить проведение переоценки?"
          text={["Документ станет черновиком. Этикетки с новой ценой нужно будет заменить.", ...unpostNotes].join(" ")}
          okLabel="Отменить проведение"
          reasonLabel="Причина отмены"
          reasons={unpostReasons}
          blocked={unpostBlocked ?? undefined}
          onConfirm={unpost}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "post" && (
        <ConfirmDialog variant="pin" title="Провести переоценку" text={`${totalQty} ${plural(totalQty, FORMS)}${doc.total_change !== null ? ` · изменение ${doc.total_change > 0 ? "+" : ""}${formatMoney(doc.total_change)} в ценах продажи` : ""}`} okLabel="Подтвердить" danger={false} onConfirm={post} onClose={() => setDialog(null)} />
      )}
      {dialog === "delete" && (
        <ConfirmDialog title={`Удалить черновик переоценки${numSuffix(doc.number)}?`} text="Черновик будет удалён. Цены и остатки не изменятся." okLabel="Удалить" pin={false} onConfirm={remove} onClose={() => setDialog(null)} />
      )}
      {share && (
        <ShareDialog
          title={title}
          subtitle={metaText}
          defaultFileName={`Переоценка_${doc.number ?? "новая"}`}
          canExcel
          parts={[
            { key: "form", label: "Акт переоценки", on: true, form: true },
            { key: "hist", label: "История изменений" },
          ]}
          signatures
          excelHint="Каждая отмеченная часть — ниже, на том же листе."
          preview={(s) => (
            <ShareSheet
              settings={s}
              storeName={env.me.store_name}
              storeLine=""
              title={title}
              subtitle={metaText}
              head={sheetHead}
              rows={sheetLines}
              extra={extra(s)}
              date={dmy(doc.doc_date)}
              sheetName="Переоценка"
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
                subtitle={metaText}
                head={sheetHead}
                rows={sheetLines}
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
