import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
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
  formatCount,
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
import { byKey, countGoods, DocStepsView, sizesText, type DocMenuItem } from "../docSteps";
import { DocHeadPanel, type DocHead } from "../DocHeadPanel";
import { deleteDraft, useDropEmptyDraft, useFollow } from "../drafts";
import { KINDS, docTitle, numSuffix, lineNote, stockHref, reasonTitle } from "../kinds";
import { ACTION_TEXT, CONFIRM_TEXT, LineProduct, hhmm, shortDateTime, useStoredView } from "../receipt/ReceiptDoc";
import { WriteoffMany } from "./WriteoffMany";
import { WriteoffPanel, groupKey, writeoffReasons, type Group, type WriteoffPanelMode } from "./WriteoffPanel";
import { PrintExport } from "../../print/PrintExport";
import { docParts } from "../../print/model";
import { tr, trForms } from "../../../i18n";
import { REASON_DEFECT, REASON_OTHER } from "../../../i18n/data";
import { ActionConfirm } from "../../../app/security";

/**
 * Черновик списания (макет WriteoffDoc; ТЗ 7.1, 7.6, 9.4; ADR-0018, ADR-0019): позиции с поставщиком партии,
 * причиной, фото и расчётной себестоимостью, итоги, история. Черновик сохраняется сам; проведение — с PIN
 * или бейджем. Не хватает остатка — надпись в строке, плашка над позициями, «Провести» неактивна.
 * Проведённое списание (макет WriteoffDone, ADR-0020) — только просмотр: строка открывает панель «Товар»,
 * «Отменить проведение» — с проверкой при открытии окна и причиной из справочника.
 */

const INFO = KINDS.writeoffs;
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
  reason_id: string;
  reason_text: string | null;
  comment: string | null;
  photo_file_ids: string[];
  location_id: string | null;
  location_code: string | null;
  supplier_name: string | null;
  amount: number | null;
  available: number | null;
  reserved: number;
  reserved_for: string[];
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
    reserved: l.reserved,
    reserved_for: l.reserved_for,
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

/** Списывают товар, отложенный для заказов онлайн: заказ выдать будет нечем (замечание 708). Не запрет — брак тоже списывают. */
export function takenFromOrders(lines: Pick<Line, "sku_id" | "qty" | "available" | "name" | "size_label" | "reserved" | "reserved_for">[]) {
  const by = new Map<string, { name: string; size: string | null; want: number; have: number; reserved: number; orders: string[] }>();
  for (const l of lines) {
    if (l.available === null || l.reserved === 0) continue;
    const s = by.get(l.sku_id) ?? { name: l.name, size: l.size_label, want: 0, have: l.available, reserved: l.reserved, orders: l.reserved_for };
    s.want += l.qty;
    by.set(l.sku_id, s);
  }
  return [...by.values()].filter((s) => s.want <= s.have && s.want > s.have - s.reserved);
}

export function WriteoffDoc({ env, id }: { env: StockEnv; id: string }) {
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
  /** Почему отменить проведение нельзя — узнаётся при открытии окна (ADR-0017, ADR-0020). */
  const [unpostBlocked, setUnpostBlocked] = useState<string | null>(null);
  const [unpostReasons, setUnpostReasons] = useState<string[]>([]);
  const [panel, setPanel] = useState<WriteoffPanelMode | null>(null);
  const [share, setShare] = useState(false);
  /** Отмеченные товары: печать и отправка — только по ним; `null` — весь документ. */
  const [only, setOnly] = useState<string[] | null>(null);
  /** Телефон: причина сразу нескольким отмеченным товарам. */
  const [changing, setChanging] = useState<{ keys: string[]; done: () => void } | null>(null);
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
        setLoadError(tr("writeoff.not_found"));
        return;
      }
      adopt(d);
      setSaveState("saved");
      if (first.current) setFresh(d.status === "draft" && d.lines.length === 0);
      first.current = false;
      void loadHistory();
      const refs = await api.references(session);
      setReasons(refs.reasons.filter((r) => r.operation === "writeoff"));
      setUnpostReasons(refs.reasons.filter((r) => r.operation === "unpost").map((r) => r.name));
    } catch (e) {
      // Документа нет (удалён черновик, «Вперёд» на него) — список вместо «не найден» с «Повторить» (замечание 41 к b1.6).
      if (e instanceof RequestError && e.status === 404) replaceHash(stockHref("writeoffs"));
      else {
        const t = errorText(envRef.current, e, tr("writeoff.load_failed"));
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
      const d = await api.saveDocument(session, "writeoffs", id, { ...sent, base: base.current ?? undefined });
      version.current = d.version;
      base.current = edits.current === mine ? toInput(d, linesFrom(d), d.version) : sent;
      // Шапку изменили, пока шло сохранение, — остаётся набранное, оно уйдёт следующим.
      setDoc((cur) => (cur && edits.current !== mine ? { ...d, doc_date: cur.doc_date, comment: cur.comment } : d));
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
  useDropEmptyDraft(env.session, "writeoffs", id, draft && lines.length === 0);
  useFollow(session, "writeoffs", doc, saveState === "saved" && !panel && !headPanel && !dialog && !share, (d) => {
    adopt(d);
    void loadHistory();
  });
  // Чужой черновик при праве «свои» — только просмотр (замечание 134 к b1.6): решает сервер.
  const editable = draft && can(env, INFO.draft) && doc.editable;

  // Сканер: размер товара открывается в панели с количеством 1 (макет WriteoffDoc 02-add).
  // Сканер (ввод с клавиатуры и Enter, ADR-0019 п. 7): размера нет в черновике — панель с этим размером, 1 пара;
  // размер в одной строке — +1 к ней, в пределах остатка; в нескольких строках с разными причинами — панель, причину
  // выбирает продавец; на складе 0 — сообщение, черновик не меняется.
  // Панель открыта — скан уходит в неё (тот же товар — +1 в панели).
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
        const c = await api.product(session, b.product_id);
        const p = (await api.searchProducts(session, c.article)).find((x) => x.product_id === b.product_id);
        const size = c.skus.find((k) => k.id === b.sku_id)?.size_label;
        const label = `${c.name}${size ? ` · ${size}` : ""}`;
        const have = p?.skus.find((s) => s.sku_id === b.sku_id)?.qty ?? 0;
        const inDoc = linesRef.current.filter((l) => l.sku_id === b.sku_id);
        const want = inDoc.reduce((a, l) => a + l.qty, 0);
        if (have <= 0) return setNote(tr("writeoff.zero_stock", { label }));
        if (want >= have) return setNote(tr("writeoff.stock_limit", { label, have, want }));
        if (inDoc.length === 1) {
          const only = inDoc[0];
          setLines((ls) => ls.map((x) => (x.key === only.key ? { ...x, qty: x.qty + 1, amount: null } : x)));
          touch();
          return setNote(tr("writeoff.plus_one", { label, want: want + 1 }));
        }
        if (p) setPanel({ kind: "add", scan: { product: p, skuId: b.sku_id } });
      } catch {
        setNote(tr("common.find_product_retry"));
      }
    })();
  };
  useScanner(onCode, editable && !dialog && !share && !headPanel);

  const title = doc ? docTitle(INFO, doc.number) : INFO.title;
  useCrumbs([{ label: tr("kit.stock"), href: "#/stock" }, { label: INFO.tab, href: stockHref("writeoffs") }, { label: title }]);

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
            size_label: prev?.size_label ?? next.sizes?.[sku] ?? null,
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
            reserved: unchanged ? kept0.reserved : 0,
            reserved_for: unchanged ? kept0.reserved_for : [],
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

  const confirmation = (by: ConfirmBy) => by;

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
      setUnpostBlocked(c.allowed ? null : (c.reason ?? tr("common.cannot_unpost")));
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
    await deleteDraft(session, "writeoffs", id);
    // Удалённый черновик не остаётся в истории переходов (замечание 21 к b1.5).
    replaceHash(stockHref("writeoffs"));
    showNotice(tr("writeoff.draft_deleted", { doc: numSuffix(doc?.number ?? null) }));
  };

  const reasonName = (l: Line) => reasons.find((r) => r.id === l.reason_id)?.name ?? "";
  const reasonLabel = (l: Line) => (reasons.find((r) => r.id === l.reason_id)?.name === REASON_OTHER && l.reason_text ? l.reason_text : reasonTitle(reasons.find((r) => r.id === l.reason_id)?.name ?? ""));
  const short = useMemo(() => shortages(lines), [lines]);
  const taken = useMemo(() => takenFromOrders(lines).map((s) => tr("writeoff.reserved_line", { name: `${s.name}${s.size ? ` · ${s.size}` : ""}`, reserved: formatCount(s.reserved), orders: s.orders.map((n) => `№ ${n}`).join(", ") })).join("; "), [lines]);
  const shortSku = new Set(short.map((s) => s.sku));

  // Без права «видеть себестоимость» столбца нет и в ⚙ (замечание 135 к b1.6).
  const lineColumns: Column<Line>[] = ([
    { key: "product", title: tr("kit.product"), flex: true, render: (l) => <LineProduct session={session} line={l} view={lineView} /> },
    { key: "size", width: 96, hideBelow: 1, title: tr("kit.size"), render: (l) => <SizePills sizes={[{ label: l.size_label ?? "—" }]} /> },
    {
      key: "qty",
      width: 108,
      title: tr("kit.quantity"),
      render: (l) => (
        <span className="uk-wo-qty">
          <b>{l.qty}</b>
          {shortSku.has(l.sku_id) && l.available !== null && <span className="uk-wo-short">{tr("writeoff.on_stock")} {formatCount(l.available)}</span>}
        </span>
      ),
    },
    { key: "place", width: 90, hideBelow: 1000, title: tr("common.place"), render: (l) => l.location_code ?? "—" },
    { key: "supplier", width: 150, hideBelow: 1100, title: tr("common.supplier"), render: (l) => l.supplier_name ?? "—" },
    // Метка причины: брак — оранжевая, остальные — серые (макет WriteoffDoc).
    {
      key: "reason",
      width: 150,
      // Прячется, только когда строка не помещается: «×» и «›» важнее (замечание 248); размер — после неё.
      hideBelow: 2,
      title: tr("kit.reason"),
      render: (l) => (l.reason_id ? <StatusPill kind={reasonName(l) === REASON_DEFECT ? "warn" : "mute"}>{reasonLabel(l)}</StatusPill> : "—"),
    },
    { key: "photo", width: 90, hideBelow: 900, title: tr("common.photo"), render: (l) => (l.photo_file_ids.length ? tr("common.photo_count", { photoCount: l.photo_file_ids.length }) : "—") },
    {
      key: "cost",
      width: 120,
      wrap: true,
      title: tr("writeoff.cost"),
      align: "right",
      // Остатка нет совсем — расчёт 0 ₸, без минуса (ADR-0018 п. 5).
      // Не хватает остатка — себестоимость посчитана только за то, что есть: так и написано (замечание 196).
      render: (l) =>
        shortSku.has(l.sku_id) && l.available !== null ? (
          <span className="uk-wo-qty">
            <b>{l.available > 0 && l.amount ? `−${formatMoney(l.amount)}` : "—"}</b>
            <span className="uk-wo-short">{l.available > 0 ? tr("writeoff.for_available", { available: l.available, qty: l.qty }) : tr("writeoff.no_stock")}</span>
          </span>
        ) : (
          <b>{l.amount === null ? (saveState === "saved" ? "—" : "…") : l.amount ? `−${formatMoney(l.amount)}` : formatMoney(0)}</b>
        ),
    },
    {
      key: "x",
      title: "",
      width: 44,
      render: (l) =>
        editable ? (
          <IconButton label={tr("common.remove_line_size", { l: l.name, sizeLabel: l.size_label ?? "—" })}
            onClick={() => undoRm.remove(lines, lines.filter((x) => x.key !== l.key), tr("common.line_size", { l: l.name, sizeLabel: l.size_label ?? "—" }))}
          >
            <Icon name="close" size={18} strokeWidth={2} />
          </IconButton>
        ) : null,
    },
  ] as Column<Line>[]).filter((c) => can(env, "stock.products.view_cost") || c.key !== "cost");
  const histColumns: Column<HistoryEntry>[] = [
    { key: "at", title: tr("common.date_time"), width: 160, render: (h) => shortDateTime(h.at) },
    { key: "what", title: tr("common.action"), render: (h) => <b>{ACTION_TEXT[h.action] ?? h.action}</b> },
    { key: "who", title: tr("common.employee"), render: (h) => h.author || "—" },
    { key: "conf", hideBelow: 760, title: tr("common.confirmation"), render: (h) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
    { key: "note", hideBelow: 600, title: tr("common.comment"), wrap: true, clamp: false, minWidth: 200, render: (h) => <span className="uk-text-soft">{h.comment || "—"}</span> },
  ];
  const [lineView, setLineView] = useStoredView("writeoff.lines", lineColumns);
  const [histView, setHistView] = useStoredView("writeoff.history", histColumns);

  if (loadError) return <ErrorBanner message={loadError} onRetry={() => void load()} />;
  if (!doc) return <ScreenLoading label={tr("writeoff.loading")} />;
  const totalQty = lines.reduce((a, l) => a + l.qty, 0);
  const totalCost = lines.reduce((a, l) => a + (l.amount ?? 0), 0);
  const metaText = `${dmy(doc.doc_date)} · ${totalQty} ${plural(totalQty, FORMS)}`;
  const savedText = saveState === "saved" && (lines.length > 0 || doc.version > 1) ? tr("common.saved_at", { updatedAt: hhmm(doc.updated_at) }) : saveState === "dirty" || saveState === "saving" ? tr("common.saving_now") : undefined;
  const noLines = lines.length === 0;
  const seeCost = doc.total_cost !== null;
  const postBlocked = noLines ? tr("common.add_one_product") : short.length ? tr("writeoff.fix_qty") : null;

  const sheetHead = [tr("kit.product"), tr("kit.size"), tr("kit.quantity"), tr("common.place"), tr("common.supplier"), tr("kit.reason"), tr("common.photo"), ...(seeCost ? [tr("writeoff.cost")] : [])];
  const inSheet = only ? lines.filter((l) => only.includes(groupKey(l))) : lines;
  const sheetSub = only ? `${dmy(doc.doc_date)} · ${countGoods(only.length)}` : metaText;
  const sheetCost = inSheet.reduce((a, l) => a + (l.amount ?? 0), 0);
  const sheetLines = inSheet.map((l) => [
    tr("common.price_article", { salePrice: l.name, article: l.article }),
    l.size_label ?? "—",
    String(l.qty),
    l.location_code ?? "—",
    l.supplier_name ?? "—",
    reasonLabel(l),
    l.photo_file_ids.length ? tr("common.photo_count", { photoCount: l.photo_file_ids.length }) : "—",
    ...(seeCost ? [l.amount === null ? "—" : `−${formatMoney(l.amount)}`] : []),
  ]);
  const sheetTotal = [tr("kit.total"), "", String(inSheet.reduce((a, l) => a + l.qty, 0)), "", "", "", "", ...(seeCost ? [sheetCost ? `−${formatMoney(sheetCost)}` : formatMoney(0)] : [])];
  const histRows = (history ?? []).map((h) => [shortDateTime(h.at), ACTION_TEXT[h.action] ?? h.action, h.author || "—", CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by, h.comment || "—"]);
  const histHead = [tr("common.date_time"), tr("common.action"), tr("common.employee"), tr("common.confirmation"), tr("common.comment")];
  const saveHead = (h: DocHead) => {
    setDoc({ ...doc, doc_date: h.doc_date, comment: h.comment || null });
    touch();
  };
  const menu: DocMenuItem[] = [{ icon: "share", label: tr("kit.share_all"), popup: "dialog", disabled: lines.length === 0, title: lines.length === 0 ? tr("stock.share_empty") : undefined, onClick: () => setShare(true) }, ...(editable ? [{ icon: "trash" as const, label: tr("common.delete_draft"), danger: true, onClick: () => setDialog("delete") }] : [])];
  const totals = [
          { label: tr("kit.quantity"), value: String(totalQty) },
          // Пока сервер не посчитал новые строки — «…», а не неполная сумма.
          ...(seeCost ? [{ label: tr("writeoff.by_cost"), value: lines.some((l) => l.amount === null) ? "…" : totalCost ? `−${formatMoney(totalCost)}` : formatMoney(0) }] : []),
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
      {!draft && doc.posted_at && <DoneBanner strong={tr("common.posted_at", { posted: INFO.posted, replace: shortDateTime(doc.posted_at).replace(",", tr("common.at_time")) })}>
          {tr("writeoff.posted_note")} {can(env, "money.expenses.manage") ? <a href="#/money/expenses">{tr("money.expenses_path")}</a> : tr("money.expenses_path")}.
        </DoneBanner>}
      {draft && doc.unposted_at && (
        <DoneBanner tone="warn" strong={tr("common.unposted_by", { replace: shortDateTime(doc.unposted_at).replace(",", tr("common.at_time")) })}>
          {doc.unpost_reason ?? ""}
        </DoneBanner>
      )}
      {short.length > 0 && (
        <DoneBanner tone="warn" strong={tr("writeoff.not_enough_label")}>
          {short.map((s) => tr("writeoff.not_enough_line", { s: s.name, s2: s.size ? ` · ${s.size}` : "", have: formatCount(s.have), want: s.want })).join("; ")}
        </DoneBanner>
      )}
      {draft && taken && (
        <DoneBanner tone="warn" strong={tr("writeoff.reserved_label")}>
          {taken}. {tr("writeoff.reserved_note")}
        </DoneBanner>
      )}
      {saveError && (
        <ErrorBanner
          message={saveState === "conflict" ? tr("writeoff.reload", { saveError }) : saveError}
          onRetry={saveState === "conflict" ? () => void load() : () => void save()}
        />
      )}
    </>
  );
  const inDoc = (productId: string) => {
    const n = lines.filter((l) => l.product_id === productId).reduce((a, l) => a + l.qty, 0);
    return n ? tr("stock.in_doc", { n }) : undefined;
  };
  const after = (
    <>
      {changing && (
        <WriteoffMany
          choices={writeoffReasons(reasons)}
          count={changing.keys.length}
          onSave={(reason_id, reason_text) => {
            const groups = byKey(lines, groupKey).filter((ls) => changing.keys.includes(groupKey(ls[0]))).map((ls) => groupOf(ls[0]));
            // Строка с этой причиной уже есть — к ней прибавляются остальные, сама она не меняется.
            for (const g of groups) {
              const next = { ...g, reason_id, reason_text };
              if (groupKey(next) !== groupKey(g)) setGroup(g, next);
            }
            setNote(tr("stock.changed_goods", { goods: countGoods(groups.length) }));
            changing.done();
            setChanging(null);
          }}
          onClose={() => setChanging(null)}
        />
      )}
{panel && (
        <WriteoffPanel session={session} reasons={reasons} mode={panel} scanned={scanned} noteOf={inDoc} onSave={setGroup} onSaveMany={(groups) => {
          for (const g of groups) setGroup(null, g);
          setNote(tr("stock.added_goods", { goods: countGoods(groups.length) }));
        }} onRemove={removeGroup} onClose={() => setPanel(null)} />
      )}
      {dialog === "unpost" && (
        <ActionConfirm group="unpost"
          title={tr("writeoff.unpost_question")}
          text={tr("writeoff.unpost_text")}
          okLabel={tr("common.unpost")}
          reasonLabel={tr("common.unpost_reason")}
          reasons={unpostReasons}
          blocked={unpostBlocked ?? undefined}
          onConfirm={unpost}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "post" && (
        <ActionConfirm group="writeoff" variant="pin" title={tr("writeoff.post")} text={`${totalQty} ${plural(totalQty, FORMS)}${doc.total_cost !== null ? tr("writeoff.cost_line", { totalCost: formatMoney(doc.total_cost) }) : ""}${taken ? `. ${tr("writeoff.reserved_label")} ${taken}. ${tr("writeoff.reserved_note")}` : ""}`} okLabel={tr("kit.confirm")} danger={false} onConfirm={post} onClose={() => setDialog(null)} />
      )}
      {dialog === "delete" && (
        <ConfirmDialog title={tr("writeoff.delete_draft_question", { doc: numSuffix(doc.number) })} text={tr("writeoff.delete_draft_text", { photoFileIds: lines.some((l) => l.photo_file_ids.length > 0) ? tr("writeoff.with_photos_suffix") : "" })} okLabel={tr("common.delete")} pin={false} onConfirm={remove} onClose={() => setDialog(null)} />
      )}
      {share && (
        <PrintExport
          session={session}
          storeName={env.me.store_name}
          title={title}
          subtitle={sheetSub}
          forms={[
            { key: "form", title: tr("writeoff.act"), name: tr("writeoff.act"), heading: `${tr("writeoff.act")} · ${title}`, subtitle: sheetSub, table: { head: sheetHead, rows: sheetLines, total: sheetTotal }, fileName: tr("writeoff.file", { doc: `${noText(doc.number) || tr("writeoff.new_n")} ${dmy(doc.doc_date)}` }), mark: draft ? tr("kit.draft") : undefined, sign: true, act: tr("writeoff.act_text", { reasons: [...new Set(inSheet.map(reasonLabel))].join(", ") }) },
          ]}
          parts={docParts(histHead, histRows, inSheet)}
          onError={setNote}
          onClose={() => {
            setShare(false);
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
        kind="writeoffs"
        head={editable ? <DocHeadPanel live title={title} head={{ doc_date: doc.doc_date, comment: doc.comment ?? "" }} onSave={saveHead} /> : null}
        summary={metaText}
        total={noLines ? "" : [`${totalQty} ${plural(totalQty, FORMS)}`, ...totals.slice(1).map((t) => t.value)].join(", ")}
        saved={editable ? savedText : undefined}
        banners={warnings}
        note={note}
        undo={undoRm.bar}
        rows={byKey(lines, groupKey).map((ls) => {
          const l = ls[0];
          return {
            key: groupKey(l),
            title: l.name,
            photo: l.photo,
            sizes: sizesText(ls),
            sub: l.article,
            tag: l.reason_id ? reasonLabel(l) : tr("revalue.no_reason"),
            value: !seeCost ? "" : ls.some((x) => x.amount === null) ? "…" : `−${formatMoney(ls.reduce((a, x) => a + (x.amount ?? 0), 0))}`,
            warn: ls.some((x) => shortSku.has(x.sku_id)) ? tr("writeoff.not_enough_label") : undefined,
            onOpen: () => setPanel({ kind: editable ? "edit" : "view", group: groupOf(l) }),
            onRemove: editable ? () => undoRm.remove(lines, lines.filter((x) => groupKey(x) !== groupKey(l)), l.name) : undefined,
          };
        })}
        onAdd={(find) => setPanel({ kind: "add", find })}
        onShareMany={(keys) => {
          setOnly(keys);
          setShare(true);
        }}
        onRemoveMany={(keys) => undoRm.remove(lines, lines.filter((x) => !keys.includes(groupKey(x))), countGoods(keys.length))}
        group={{ icon: "pencil", label: tr("kit.reason"), run: (keys, done) => setChanging({ keys, done }) }}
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
            <DocActions doc items={[{ icon: "share", label: tr("kit.share_all"), popup: "dialog", onClick: () => setShare(true) }, ...(doc.can_unpost ? [{ icon: "xCircle" as const, label: tr("common.unpost"), danger: true, onClick: () => void askUnpost() }] : [])]} />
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
            onRowClick={editable ? (l) => setPanel({ kind: "edit", group: groupOf(l) }) : (l) => setPanel({ kind: "view", group: groupOf(l) })}
            rowLabel={(l) => tr("common.line_size_reason", { l: l.name, sizeLabel: l.size_label ?? "—", l2: reasonLabel(l) })}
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
