import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { KINDS, docTitle, numSuffix, lineNote, stockHref } from "../kinds";
import { dmy } from "../pages/ReceiptList";
import { reasonTitle } from "../pages/WriteoffList";
import { ACTION_TEXT, CONFIRM_TEXT, LineProduct, PrintSheet, hhmm, shortDateTime, useStoredView } from "../receipt/ReceiptDoc";
import { OTHER, WriteoffPanel, groupKey, type Group, type WriteoffPanelMode } from "./WriteoffPanel";

/**
 * Черновик списания (макет WriteoffDoc; ТЗ 7.1, 7.6, 9.4; ADR-0018, ADR-0019): позиции с поставщиком партии,
 * причиной, фото и расчётной себестоимостью, итоги, история. Черновик сохраняется сам; проведение — с PIN
 * или бейджем. Не хватает остатка — надпись в строке, плашка над позициями, «Провести» неактивна.
 * Проведённое списание (макет WriteoffDone, ADR-0020) — только просмотр: строка открывает панель «Товар»,
 * «Отменить проведение» — с проверкой при открытии окна и причиной из справочника.
 */

const INFO = KINDS.writeoffs;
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
  reason_id: string;
  reason_text: string | null;
  comment: string | null;
  photo_file_ids: string[];
  location_id: string | null;
  location_code: string | null;
  supplier_name: string | null;
  amount: number | null;
  available: number | null;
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
    reason_id: l.reason_id ?? "",
    reason_text: l.reason_text,
    comment: l.comment,
    photo_file_ids: l.photo_file_ids,
    location_id: l.location_id,
    location_code: l.location_code,
    supplier_name: l.supplier_name,
    amount: l.amount,
    available: l.available,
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
      new_price: null,
      location_id: l.location_id,
      reason_id: l.reason_id,
      reason_text: l.reason_text,
      comment: l.comment,
      photo_file_ids: l.photo_file_ids,
    })),
  };
}

/** Нехватка остатка по размерам: в черновике больше, чем есть на складе (ADR-0019 п. 1). */
export function shortages(lines: Pick<Line, "sku_id" | "qty" | "available" | "name" | "size_label">[]) {
  const by = new Map<string, { name: string; size: string | null; want: number; have: number }>();
  for (const l of lines) {
    if (l.available === null) continue;
    const s = by.get(l.sku_id) ?? { name: l.name, size: l.size_label, want: 0, have: l.available };
    s.want += l.qty;
    by.set(l.sku_id, s);
  }
  return [...by.entries()].filter(([, s]) => s.want > s.have).map(([sku, s]) => ({ sku, ...s }));
}

export function WriteoffDoc({ env, id }: { env: StockEnv; id: string }) {
  const session = env.session;
  const [doc, setDoc] = useState<DocumentView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<ReasonView[]>([]);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [dialog, setDialog] = useState<"post" | "unpost" | "delete" | null>(null);
  /** Почему отменить проведение нельзя — узнаётся при открытии окна (ADR-0017, ADR-0020). */
  const [unpostBlocked, setUnpostBlocked] = useState<string | null>(null);
  const [unpostReasons, setUnpostReasons] = useState<string[]>([]);
  const [panel, setPanel] = useState<WriteoffPanelMode | null>(null);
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
        setLoadError("Списание не найдено");
        return;
      }
      adopt(d);
      setSaveState("saved");
      void loadHistory();
      const refs = await api.references(session);
      setReasons(refs.reasons.filter((r) => r.operation === "writeoff"));
      setUnpostReasons(refs.reasons.filter((r) => r.operation === "unpost").map((r) => r.name));
    } catch (e) {
      // Документа нет (удалён черновик, «Вперёд» на него) — список вместо «не найден» с «Повторить» (замечание 41 к b1.6).
      if (e instanceof RequestError && e.status === 404) window.location.replace(stockHref("writeoffs"));
      else {
        const t = errorText(envRef.current, e, "Не удалось загрузить списание");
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
      const d = await api.saveDocument(session, "writeoffs", id, toInput(d0, linesRef.current, version.current));
      version.current = d.version;
      setDoc(d);
      // История — сразу: что добавлено, убрано, изменено (замечание 237).
      void loadHistory();
      savedEdits.current = mine;
      if (edits.current === mine) {
        // Ответ сервера несёт расчёт: себестоимость, остаток и поставщика по строкам.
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
  useDropEmptyDraft(env.session, "writeoffs", id, draft && lines.length === 0);
  // Чужой черновик при праве «свои» — только просмотр (замечание 134 к b1.6): решает сервер.
  const editable = draft && can(env, INFO.draft) && doc.editable;

  // Сканер: размер товара открывается в панели с количеством 1 (макет WriteoffDoc 02-add).
  // Сканер (ввод с клавиатуры и Enter, ADR-0019 п. 7): размера нет в черновике — панель с этим размером, 1 пара;
  // размер в одной строке — +1 к ней, в пределах остатка; в нескольких строках с разными причинами — панель, причину
  // выбирает продавец; на складе 0 — сообщение, черновик не меняется.
  // Панель открыта — скан уходит в неё (тот же товар — +1 в панели).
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
          const c = await api.product(session, b.product_id);
          const p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id);
          const size = c.skus.find((k) => k.id === b.sku_id)?.size_label;
          const label = `${c.name}${size ? ` · ${size}` : ""}`;
          const have = p?.skus.find((s) => s.sku_id === b.sku_id)?.qty ?? 0;
          const inDoc = linesRef.current.filter((l) => l.sku_id === b.sku_id);
          const want = inDoc.reduce((a, l) => a + l.qty, 0);
          if (have === 0) return setNote(`${label}: на складе 0 — списывать нечего`);
          if (want >= have) return setNote(`${label}: на складе ${have}, в списании уже ${want}`);
          if (inDoc.length === 1) {
            const only = inDoc[0];
            setLines((ls) => ls.map((x) => (x.key === only.key ? { ...x, qty: x.qty + 1, amount: null } : x)));
            touch();
            return setNote(`+1: ${label} — в списании ${want + 1}`);
          }
          if (p) setPanel({ kind: "add", scan: { product: p, skuId: b.sku_id } });
        } catch {
          setNote("Не удалось найти товар — попробуйте ещё раз");
        }
      })();
    },
    editable && !dialog && !share,
  );

  const title = doc ? docTitle(INFO, doc.number) : INFO.title;
  useCrumbs([{ label: "Склад", href: "#/stock" }, { label: INFO.tab, href: stockHref("writeoffs") }, { label: title }]);

  // Группа «товар + причина» (ADR-0019 п. 3).
  const groupOf = (l: Line): Group => {
    const same = lines.filter((x) => groupKey(x) === groupKey(l));
    return {
      product_id: l.product_id,
      name: l.name,
      article: l.article,
      reason_id: l.reason_id,
      reason_text: l.reason_text,
      comment: l.comment,
      photo_file_ids: l.photo_file_ids,
      qty: Object.fromEntries(same.map((x) => [x.sku_id, x.qty])),
    };
  };

  const setGroup = (old: Group | null, nextIn: Group) => {
    setLines((ls) => {
      // Новые строки в уже существующую группу «товар + причина» (например, после скана): фото и комментарий
      // группы не теряются — фото объединяются (до 4), комментарий без нового текста остаётся прежним.
      // То же — если в панели сменили причину на причину другой группы этого товара.
      const joined = old && groupKey(old) === groupKey(nextIn) ? undefined : ls.find((x) => groupKey(x) === groupKey(nextIn));
      const next: Group = joined
        ? {
            ...nextIn,
            photo_file_ids: [...new Set([...joined.photo_file_ids, ...nextIn.photo_file_ids])].slice(0, 4),
            comment: nextIn.comment ?? joined.comment,
          }
        : nextIn;
      // Изменённая группа остаётся на своём месте в таблице.
      const at = old ? ls.findIndex((x) => groupKey(x) === groupKey(old)) : -1;
      const kept = old ? ls.filter((x) => groupKey(x) !== groupKey(old)) : ls;
      const out = kept.map((x) => ({ ...x }));
      const added: Line[] = [];
      for (const [sku, n] of Object.entries(next.qty)) {
        const same = out.find((x) => x.sku_id === sku && groupKey(x) === groupKey(next));
        const prev = ls.find((x) => x.sku_id === sku && x.product_id === next.product_id);
        // Строка не изменилась — расчёт сервера остаётся до ответа на сохранение.
        const kept0 = old ? ls.find((x) => x.sku_id === sku && groupKey(x) === groupKey(old)) : undefined;
        const unchanged = kept0 && kept0.qty === n && groupKey(old as Group) === groupKey(next);
        if (same) same.qty += n;
        else
          added.push({
            key: `new-${sku}-${Date.now()}`,
            sku_id: sku,
            product_id: next.product_id,
            name: next.name,
            article: next.article,
            size_label: prev?.size_label ?? null,
            photo: prev?.photo ?? null,
            qty: n,
            reason_id: next.reason_id,
            reason_text: next.reason_text,
            comment: next.comment,
            photo_file_ids: next.photo_file_ids,
            location_id: prev?.location_id ?? null,
            location_code: prev?.location_code ?? null,
            supplier_name: unchanged ? kept0.supplier_name : null,
            amount: unchanged ? kept0.amount : null,
            available: unchanged ? kept0.available : null,
          });
      }
      out.splice(at >= 0 ? at : out.length, 0, ...added);
      // Фото и комментарий — общие для группы.
      return out.map((x) => (groupKey(x) === groupKey(next) ? { ...x, comment: next.comment, photo_file_ids: next.photo_file_ids } : x));
    });
    touch();
    setPanel(null);
    const n = Object.values(nextIn.qty).reduce((a, b) => a + b, 0);
    setNote(lineNote("writeoffs", old ? "changed" : "added", nextIn.name, `${n} ${plural(n, FORMS)}`));
  };

  const removeGroup = (g: Group) => {
    setLines((ls) => ls.filter((x) => groupKey(x) !== groupKey(g)));
    touch();
    setPanel(null);
    setNote(lineNote("writeoffs", "removed", g.name));
  };

  const confirmation = (by: ConfirmBy) => (by.by === "pin" ? { by: "pin" as const, pin: by.pin, user_id: by.user_id } : { by: "badge" as const, code: by.code });

  const post = async (by: ConfirmBy) => {
    await flush();
    const d = await api.postDocument(session, "writeoffs", id, confirmation(by));
    adopt(d);
    setSaveState("saved");
    setDialog(null);
    void loadHistory();
  };

  const askUnpost = async () => {
    try {
      const c = await api.unpostCheck(session, id);
      setUnpostBlocked(c.allowed ? null : (c.reason ?? "Отменить проведение нельзя"));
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
    await api.deleteDocument(session, "writeoffs", id);
    // Удалённый черновик не остаётся в истории переходов (замечание 21 к b1.5).
    window.location.replace(stockHref("writeoffs"));
    showNotice(`Черновик списания${numSuffix(doc?.number ?? null)} удалён`);
  };

  const reasonName = (l: Line) => reasons.find((r) => r.id === l.reason_id)?.name ?? "";
  const reasonLabel = (l: Line) => (reasons.find((r) => r.id === l.reason_id)?.name === OTHER && l.reason_text ? l.reason_text : reasonTitle(reasons.find((r) => r.id === l.reason_id)?.name ?? ""));
  const short = useMemo(() => shortages(lines), [lines]);
  const shortSku = new Set(short.map((s) => s.sku));

  // Без права «видеть себестоимость» столбца нет и в ⚙ (замечание 135 к b1.6).
  const lineColumns: Column<Line>[] = ([
    { key: "product", title: "Товар", flex: true, render: (l) => <LineProduct session={session} line={l} /> },
    { key: "size", width: 96, hideBelow: 1, title: "Размер", render: (l) => <SizePills sizes={[{ label: l.size_label ?? "—" }]} /> },
    {
      key: "qty",
      width: 130,
      title: "Количество",
      render: (l) => (
        <span className="uk-wo-qty">
          <b>{l.qty}</b>
          {shortSku.has(l.sku_id) && l.available !== null && <span className="uk-wo-short">на складе {l.available}</span>}
        </span>
      ),
    },
    { key: "place", width: 90, hideBelow: 1000, title: "Место", render: (l) => l.location_code ?? "—" },
    { key: "supplier", width: 150, hideBelow: 1100, title: "Поставщик", render: (l) => l.supplier_name ?? "—" },
    // Метка причины: брак — оранжевая, остальные — серые (макет WriteoffDoc).
    {
      key: "reason",
      width: 150,
      // Прячется, только когда строка не помещается: «×» и «›» важнее (замечание 248); размер — после неё.
      hideBelow: 2,
      title: "Причина",
      render: (l) => (l.reason_id ? <StatusPill kind={reasonName(l) === "брак" ? "warn" : "mute"}>{reasonLabel(l)}</StatusPill> : "—"),
    },
    { key: "photo", width: 90, hideBelow: 900, title: "Фото", render: (l) => (l.photo_file_ids.length ? `${l.photo_file_ids.length} фото` : "—") },
    {
      key: "cost",
      width: 170,
      title: "Себестоимость",
      align: "right",
      // Остатка нет совсем — расчёт 0 ₸, без минуса (ADR-0018 п. 5).
      // Не хватает остатка — себестоимость посчитана только за то, что есть: так и написано (замечание 196).
      render: (l) =>
        shortSku.has(l.sku_id) && l.available !== null ? (
          <span className="uk-wo-qty">
            <b>{l.available > 0 && l.amount ? `−${formatMoney(l.amount)}` : "—"}</b>
            <span className="uk-wo-short">{l.available > 0 ? `за ${l.available} из ${l.qty}` : "остатка нет"}</span>
          </span>
        ) : (
          <b>{l.amount === null ? (saveState === "saved" ? "—" : "…") : l.amount ? `−${formatMoney(l.amount)}` : formatMoney(0)}</b>
        ),
    },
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
  ] as Column<Line>[]).filter((c) => can(env, "stock.products.view_cost") || c.key !== "cost");
  const histColumns: Column<HistoryEntry>[] = [
    { key: "at", title: "Дата и время", width: 160, render: (h) => shortDateTime(h.at) },
    { key: "what", title: "Действие", render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: "Сотрудник", render: (h) => h.author || "—" },
    { key: "conf", hideBelow: 760, title: "Подтверждение", render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", hideBelow: 600, title: "Комментарий", wrap: true, clamp: false, minWidth: 200, render: (h) => <span className="uk-text-soft">{h.comment || "—"}</span> },
  ];
  const [lineView, setLineView] = useStoredView("writeoff.lines", lineColumns);
  const [histView, setHistView] = useStoredView("writeoff.history", histColumns);

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc) return <ScreenLoading label="Загрузка списания" />;
  const totalQty = lines.reduce((a, l) => a + l.qty, 0);
  const totalCost = lines.reduce((a, l) => a + (l.amount ?? 0), 0);
  const metaText = `${dmy(doc.doc_date)} · ${totalQty} ${plural(totalQty, FORMS)}`;
  const savedText = saveState === "saved" && lines.length > 0 ? `Сохранено · ${hhmm(doc.updated_at)}` : saveState === "dirty" || saveState === "saving" ? "Сохраняется…" : undefined;
  const noLines = lines.length === 0;
  const seeCost = doc.total_cost !== null;
  const postBlocked = noLines ? "Добавьте хотя бы один товар" : short.length ? "Исправьте количество" : null;

  const sheetHead = ["Товар", "Размер", "Количество", "Место", "Поставщик", "Причина", "Фото", ...(seeCost ? ["Себестоимость"] : [])];
  const sheetLines = lines.map((l) => [
    `${l.name} · арт. ${l.article}`,
    l.size_label ?? "—",
    String(l.qty),
    l.location_code ?? "—",
    l.supplier_name ?? "—",
    reasonLabel(l),
    l.photo_file_ids.length ? `${l.photo_file_ids.length} фото` : "—",
    ...(seeCost ? [l.amount === null ? "—" : `−${formatMoney(l.amount)}`] : []),
  ]);
  const histRows = (history ?? []).map((h) => [shortDateTime(h.at), ACTION_TEXT[h.action] ?? h.action, h.author || "—", CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by, h.comment || "—"]);
  const histHead = ["Дата и время", "Действие", "Сотрудник", "Подтверждение", "Комментарий"];
  const extra = (s: ShareSettings) => (s.parts.includes("hist") ? [{ title: "История изменений", head: histHead, rows: histRows }] : undefined);
  const done = (s: ShareSettings) => {
    setShare(false);
    if (s.output !== "print" && s.file === "xlsx") {
      const rows = [...sheetLines, ...(s.parts.includes("hist") ? [[], ["История изменений"], histHead, ...histRows] : [])];
      outputFile(s, s.fileName, buildXlsx("Списание", sheetHead, rows, `${title} · ${metaText}`), XLSX_MIME);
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
            <DocActions items={[{ icon: "share", label: "Поделиться: печать, PDF, Excel", popup: "dialog", onClick: () => setShare(true) }, ...(can(env, "stock.unpost") ? [{ icon: "xCircle" as const, label: "Отменить проведение", danger: true, onClick: () => void askUnpost() }] : [])]} />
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
{/* До вехи В5 сумма в расходы не записывается — без «Деньги › Расходы» (ADR-0020 п. 1). */}
      {!draft && doc.posted_at && <DoneBanner strong={`Проведён ${shortDateTime(doc.posted_at).replace(",", " в")}.`}>Остатки уменьшены.</DoneBanner>}
      {draft && doc.unposted_at && (
        <DoneBanner tone="warn" strong={`Проведение отменено ${shortDateTime(doc.unposted_at).replace(",", " в")}:`}>
          {doc.unpost_reason ?? ""}
        </DoneBanner>
      )}
      {short.length > 0 && (
        <DoneBanner tone="warn" strong="Не хватает остатка:">
          {short.map((s) => `${s.name}${s.size ? ` · ${s.size}` : ""} — на складе ${s.have}, в списании ${s.want}`).join("; ")}
        </DoneBanner>
      )}
      {saveError && (
        <ErrorBanner
          message={saveState === "conflict" ? `${saveError}. Загрузите списание заново` : saveError}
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
            onRowClick={editable ? (l) => setPanel({ kind: "edit", group: groupOf(l) }) : (l) => setPanel({ kind: "view", group: groupOf(l) })}
            rowLabel={(l) => `${l.name}, размер ${l.size_label ?? "—"}, ${reasonLabel(l)}`}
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
          // Пока сервер не посчитал новые строки — «…», а не неполная сумма.
          ...(seeCost ? [{ label: "По себестоимости", value: lines.some((l) => l.amount === null) ? "…" : totalCost ? `−${formatMoney(totalCost)}` : formatMoney(0) }] : []),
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
        <WriteoffPanel session={session} reasons={reasons} mode={panel} scanned={scanned} onSave={setGroup} onRemove={removeGroup} onClose={() => setPanel(null)} />
      )}
      {dialog === "unpost" && (
        <ConfirmDialog
          title="Отменить проведение списания?"
          text="Остатки вернутся к прежним, документ станет черновиком."
          okLabel="Отменить проведение"
          reasonLabel="Причина отмены"
          reasons={unpostReasons}
          blocked={unpostBlocked ?? undefined}
          onConfirm={unpost}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "post" && (
        <ConfirmDialog variant="pin" title="Провести списание" text={`${totalQty} ${plural(totalQty, FORMS)}${doc.total_cost !== null ? ` · ${formatMoney(doc.total_cost)} по себестоимости` : ""}`} okLabel="Подтвердить" danger={false} onConfirm={post} onClose={() => setDialog(null)} />
      )}
      {dialog === "delete" && (
        <ConfirmDialog title={`Удалить черновик списания${numSuffix(doc.number)}?`} text={`Черновик будет удалён${lines.some((l) => l.photo_file_ids.length > 0) ? " вместе с фото" : ""}. Остатки не изменятся.`} okLabel="Удалить" pin={false} onConfirm={remove} onClose={() => setDialog(null)} />
      )}
      {share && (
        <ShareDialog
          title={title}
          subtitle={metaText}
          defaultFileName={`Списание_${doc.number ?? "новое"}`}
          canExcel
          parts={[
            { key: "form", label: "Акт списания", on: true, form: true },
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
              sheetName="Списание"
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
