import { useCallback, useEffect, useRef, useState } from "react";
import {
  Banner,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorBanner,
  IconButton,
  Icon,
  Select,
  Skeleton,
  TextField,
  Toast,
  formatDate,
  formatDateTime,
  formatMoney,
  formatPercentBp,
  parseMoney,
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
import { AddPanel, type AddedLine } from "../AddPanel";
import { can, errorText, type StockEnv } from "../env";
import { KINDS, docTitle, numSuffix, STATUS_TEXT, lineNote, stockHref } from "../kinds";

/** Строка черновика на экране: поля для сервера + подписи. */
export interface LineDraft {
  key: string;
  sku_id: string;
  product_id: string;
  name: string;
  article: string;
  size_label: string | null;
  qty: number;
  unit_cost: number | null;
  sale_price: number | null;
  new_price: number | null;
  location_id: string | null;
  reason_id: string | null;
  reason_text: string | null;
  comment: string | null;
  /** Сумма строки от сервера (после сохранения). */
  amount: number | null;
}

interface Header {
  doc_date: string;
  supplier_id: string | null;
  supplier_doc_no: string;
  supplier_doc_date: string;
  reason_id: string | null;
  comment: string;
}

type SaveState = "saved" | "dirty" | "saving" | "error" | "conflict";

function linesFrom(d: DocumentView): LineDraft[] {
  return d.lines.map((l: LineView) => ({
    key: l.id,
    sku_id: l.sku_id,
    product_id: l.product_id,
    name: l.name,
    article: l.article,
    size_label: l.size_label,
    qty: l.qty,
    unit_cost: l.unit_cost,
    sale_price: l.sale_price,
    new_price: l.new_price,
    location_id: l.location_id,
    reason_id: l.reason_id,
    reason_text: l.reason_text,
    comment: l.comment,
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
      photo_file_ids: [],
    })),
  };
}

const ACTION_TEXT: Record<string, string> = {
  create: "Создан",
  post: "Проведён",
  unpost: "Отменено проведение",
  delete: "Удалён",
  print: "Напечатаны этикетки",
};
const CONFIRM_TEXT: Record<string, string> = { pin: "PIN-код", badge: "Бейдж", none: "—" };

/** Документ склада (макеты Receipt / ReceiptDone, WriteoffDoc / WriteoffDone, RevalueDoc / RevalueDone). */
export function DocPage({ env, kind, id }: { env: StockEnv; kind: DocKind; id: string }) {
  const info = KINDS[kind];
  const [doc, setDoc] = useState<DocumentView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [header, setHeader] = useState<Header | null>(null);
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [refs, setRefs] = useState<References | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierView[]>([]);
  const [zones, setZones] = useState<ZoneView[]>([]);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [dialog, setDialog] = useState<"post" | "unpost" | "delete" | null>(null);
  const [panel, setPanel] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const version = useRef(0);
  const edits = useRef(0);
  const headerRef = useRef<Header | null>(null);
  const linesRef = useRef<LineDraft[]>([]);
  headerRef.current = header;
  linesRef.current = lines;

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

  // Окружение раздела пересоздаётся при каждой перерисовке — загрузка и сохранение зависят только от сессии.
  const envRef = useRef(env);
  envRef.current = env;
  const session = env.session;
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const d = await api.document(session, id);
      if (d.doc_type !== info.docType) {
        setLoadError("Документ не найден");
        return;
      }
      adopt(d);
      setSaveState("saved");
      void loadHistory();
      const [r, s, z] = await Promise.all([
        api.references(session),
        api.suppliers(session).catch(() => [] as SupplierView[]),
        api.locations(session).catch(() => [] as ZoneView[]),
      ]);
      setRefs(r);
      setSuppliers(s);
      setZones(z);
    } catch (e) {
      if (e instanceof RequestError && e.status === 404) setLoadError("Документ не найден");
      else {
        const t = errorText(envRef.current, e, "Не удалось загрузить документ");
        if (t) setLoadError(t);
      }
    }
  }, [session, id, info.docType, adopt, loadHistory]);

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
      const d = await api.saveDocument(session, kind, id, toInput(h, linesRef.current, version.current));
      version.current = d.version;
      setDoc(d);
      if (edits.current === mine) {
        setLines(linesFrom(d));
        setSaveState("saved");
      } else {
        setSaveState("dirty");
      }
      setSavedAt(formatDateTime(new Date().toISOString()).slice(11));
    } catch (e) {
      if (e instanceof RequestError && e.code === "conflict") {
        setSaveState("conflict");
        setSaveError(e.message);
      } else {
        const t = errorText(envRef.current, e, "Не удалось сохранить");
        setSaveState("error");
        setSaveError(t);
      }
    }
  }, [session, kind, id]);

  // Автосохранение через 2 секунды после изменения (ТЗ 7.1).
  useEffect(() => {
    if (saveState !== "dirty") return;
    const t = window.setTimeout(() => void save(), 2000);
    return () => window.clearTimeout(t);
  }, [saveState, lines, header, save]);

  const clearToast = useCallback(() => setToast(null), []);

  const touch = () => {
    edits.current += 1;
    setSaveState("dirty");
  };
  const editHeader = (patch: Partial<Header>) => {
    setHeader((h) => (h ? { ...h, ...patch } : h));
    touch();
  };
  const editLine = (key: string, patch: Partial<LineDraft>) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch, amount: null } : l)));
    touch();
  };
  const removeLine = (key: string) => {
    setLines((ls) => ls.filter((l) => l.key !== key));
    touch();
  };

  /** Сохранить несохранённое перед проведением или новым товаром. */
  const flush = async (): Promise<boolean> => {
    if (saveState === "dirty" || saveState === "error") await save();
    return true;
  };

  const addLines = (added: AddedLine[]) => {
    setLines((ls) => {
      const next = [...ls];
      for (const a of added) {
        const i = next.findIndex((l) => l.sku_id === a.sku_id);
        if (i >= 0 && kind !== "revaluations") next[i] = { ...next[i], qty: next[i].qty + a.qty, amount: null };
        else if (i >= 0) next[i] = { ...next[i], new_price: a.new_price, amount: null };
        else next.push({ ...a, key: `new-${a.sku_id}-${Date.now()}`, amount: null });
      }
      return next;
    });
    touch();
    setPanel(false);
    setToast(added.length === 1 ? "Позиция добавлена" : `Добавлено позиций: ${added.length}`);
  };

  const addNewProduct = async (p: Omit<NewProductInput, "version">) => {
    await flush();
    const d = await api.addNewProduct(env.session, id, { ...p, version: version.current });
    adopt(d);
    setSaveState("saved");
    setPanel(false);
    setToast(lineNote("receipts", "added", p.name));
  };

  const confirmation = (by: ConfirmBy) =>
    by.by === "pin" ? { by: "pin" as const, pin: by.pin, user_id: by.user_id } : { by: "badge" as const, code: by.code };

  const post = async (by: ConfirmBy) => {
    const d = await api.postDocument(env.session, kind, id, confirmation(by));
    adopt(d);
    setSaveState("saved");
    setDialog(null);
    setToast(`${docTitle(info, d.number)} проведён`);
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

  const draft = doc.status === "draft";
  const editable = draft && can(env, info.draft);
  const title = docTitle(info, doc.number);
  const locationCodes = zones.flatMap((z) => z.locations);
  const reasons = (refs?.reasons ?? []).filter((r) => r.operation === (kind === "revaluations" ? "revalue" : "writeoff"));

  const productCell: Column<LineDraft> = {
    key: "name",
    title: "Товар",
    wrap: true,
    render: (l) => (
      <span className="line-name">
        {l.name}
        <span className="line-sub">арт. {l.article}</span>
      </span>
    ),
  };
  const sizeCell: Column<LineDraft> = { key: "size", title: "Размер", align: "center", render: (l) => l.size_label ?? "—" };
  const qtyCell: Column<LineDraft> = {
    key: "qty",
    title: "Количество",
    align: "right",
    render: (l) =>
      editable && kind !== "revaluations" ? (
        <input
          className="uk-input cell-input cell-input--qty"
          aria-label={`Количество: ${l.name} ${l.size_label ?? ""}`}
          inputMode="numeric"
          value={l.qty}
          onChange={(e) => editLine(l.key, { qty: Math.max(0, Number(e.target.value.replace(/\D/g, "")) || 0) })}
        />
      ) : (
        l.qty
      ),
  };
  const money = (key: string, title: string, get: (l: LineDraft) => number | null, set?: (l: LineDraft, v: number) => Partial<LineDraft>): Column<LineDraft> => ({
    key,
    title,
    align: "right",
    render: (l) =>
      editable && set ? (
        <MoneyInput label={`${title}: ${l.name} ${l.size_label ?? ""}`} value={get(l)} onChange={(v) => editLine(l.key, set(l, v))} />
      ) : get(l) === null ? (
        "—"
      ) : (
        formatMoney(get(l) ?? 0)
      ),
  });
  const amountCell = (title: string, signed = false): Column<LineDraft> => ({
    key: "amount",
    title,
    align: "right",
    render: (l) => (l.amount === null ? (saveState === "saved" ? "—" : "…") : formatMoney(l.amount, signed)),
  });
  const removeCell: Column<LineDraft> = {
    key: "remove",
    title: "",
    align: "center",
    render: (l) => (
      <IconButton label={`Убрать из документа: ${l.name} ${l.size_label ?? ""}`} onClick={() => removeLine(l.key)}>
        <Icon name="close" size={16} />
      </IconButton>
    ),
  };

  const columns: Column<LineDraft>[] =
    kind === "receipts"
      ? [
          productCell,
          sizeCell,
          qtyCell,
          {
            key: "place",
            title: "Место",
            render: (l) =>
              editable ? (
                <select
                  className="uk-input uk-select cell-input"
                  aria-label={`Место: ${l.name} ${l.size_label ?? ""}`}
                  value={l.location_id ?? ""}
                  onChange={(e) => editLine(l.key, { location_id: e.target.value || null })}
                >
                  <option value="">—</option>
                  {locationCodes
                    .filter((c) => !c.disabled || c.id === l.location_id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code}
                      </option>
                    ))}
                </select>
              ) : (
                (locationCodes.find((c) => c.id === l.location_id)?.code ?? "—")
              ),
          },
          money("cost", "Закупочная цена", (l) => l.unit_cost, (_, v) => ({ unit_cost: v })),
          money("price", "Цена продажи", (l) => l.sale_price, (cur, v) => ({ sale_price: v, ...samePrice(cur, v) })),
          amountCell("Сумма закупа"),
        ]
      : kind === "writeoffs"
        ? [
            productCell,
            sizeCell,
            qtyCell,
            {
              key: "reason",
              title: "Причина",
              render: (l) =>
                editable ? (
                  <select
                    className="uk-input uk-select cell-input"
                    aria-label={`Причина: ${l.name} ${l.size_label ?? ""}`}
                    value={l.reason_id ?? ""}
                    onChange={(e) => editLine(l.key, { reason_id: e.target.value || null })}
                  >
                    <option value="">Выберите</option>
                    {reasons.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  (reasons.find((r) => r.id === l.reason_id)?.name ?? "—")
                ),
            },
            amountCell("Себестоимость"),
          ]
        : [
            productCell,
            sizeCell,
            qtyCell,
            money("was", "Было", (l) => l.sale_price),
            money("now", "Стало", (l) => l.new_price, (cur, v) => ({ new_price: v, ...samePrice(cur, v) })),
            amountCell("Изменение", true),
          ];
  if (editable) columns.push(removeCell);

  /** Цена продажи — одна на все размеры товара (ТЗ 9.4): меняем у всех строк товара сразу. */
  function samePrice(cur: LineDraft, v: number): Partial<LineDraft> {
    setLines((ls) =>
      ls.map((l) =>
        l.product_id === cur.product_id && l.key !== cur.key
          ? kind === "receipts"
            ? { ...l, sale_price: v, amount: null }
            : { ...l, new_price: v, amount: null }
          : l,
      ),
    );
    return {};
  }

  const savedText =
    saveState === "saving" ? "Сохраняется…" : saveState === "dirty" ? "Есть изменения" : savedAt ? `Сохранено · ${savedAt}` : "Сохранено";

  return (
    <div className="doc">
      <header className="doc__head">
        <div className="doc__title">
          <h1 className="doc__h1">{title}</h1>
          <span className={`pill pill--${doc.status}`}>{STATUS_TEXT[doc.status] ?? doc.status}</span>
          {editable && (
            <span className="doc__saved" role="status">
              {savedText}
            </span>
          )}
        </div>
        <div className="doc__actions">
          {draft && can(env, info.post) && (
            <Button
              variant="primary"
              disabled={lines.length === 0 || saveState === "conflict"}
              onClick={() => void flush().then(() => setDialog("post"))}
            >
              Провести
            </Button>
          )}
          {!draft && kind !== "writeoffs" && can(env, "stock.labels.print") && (
            <a className="uk-btn uk-btn--primary" href={stockHref("labels", doc.id)}>
              <Icon name="print" size={18} /> Печать этикеток
            </a>
          )}
          {draft && can(env, info.draft) && !doc.posted_at && (
            <Button variant="ghost" onClick={() => setDialog("delete")}>
              Удалить черновик
            </Button>
          )}
          {!draft && can(env, "stock.unpost") && (
            <Button variant="ghost" onClick={() => setDialog("unpost")}>
              Отменить проведение
            </Button>
          )}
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
      {!draft && (
        <Banner kind="info">
          {`${info.title} проведён ${doc.posted_at ? formatDateTime(doc.posted_at) : ""}. `}
          {kind === "receipts" ? "Остатки увеличены, товары в продаже." : kind === "writeoffs" ? "Остатки уменьшены." : "Цены продажи изменены — напечатайте этикетки с новой ценой."}
        </Banner>
      )}
      {draft && doc.unpost_reason && <Banner kind="warn">Проведение отменено: {doc.unpost_reason}</Banner>}

      <section className="uk-card doc__meta" aria-label="Шапка документа">
        <TextField
          label="Дата"
          type="date"
          value={header.doc_date}
          disabled={!editable}
          onChange={(e) => e.target.value && editHeader({ doc_date: e.target.value })}
        />
        {kind === "receipts" && (
          <>
            <Select label="Поставщик" value={header.supplier_id ?? ""} disabled={!editable} onChange={(e) => editHeader({ supplier_id: e.target.value || null })}>
              <option value="">Не указан</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <TextField
              label="№ накладной"
              value={header.supplier_doc_no}
              maxLength={40}
              disabled={!editable}
              onChange={(e) => editHeader({ supplier_doc_no: e.target.value })}
            />
            <TextField
              label="Дата накладной"
              type="date"
              value={header.supplier_doc_date}
              disabled={!editable}
              onChange={(e) => editHeader({ supplier_doc_date: e.target.value })}
            />
          </>
        )}
        {kind === "revaluations" && (
          <Select label="Причина переоценки" value={header.reason_id ?? ""} disabled={!editable} onChange={(e) => editHeader({ reason_id: e.target.value || null })}>
            <option value="">Выберите причину</option>
            {reasons.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        )}
        <TextField
          label="Комментарий"
          value={header.comment}
          maxLength={1000}
          disabled={!editable}
          onChange={(e) => editHeader({ comment: e.target.value })}
        />
        <span className="doc__author">
          Автор: {doc.author} · {formatDate(doc.doc_date)}
        </span>
      </section>

      <section className="uk-card" aria-label="Позиции">
        <div className="section-head">
          <h2 className="section-title">Позиции · {lines.length}</h2>
          {editable && (
            <Button variant="secondary" disabled={!refs} onClick={() => setPanel(true)}>
              <Icon name="plus" size={18} /> Добавить товар
            </Button>
          )}
        </div>
        {lines.length === 0 ? (
          <EmptyState text={editable ? "Позиций пока нет. Нажмите «+ Добавить товар»" : "В документе нет позиций"} />
        ) : (
          <DataTable caption="Позиции документа" columns={columns} rows={lines} rowKey={(l) => l.key} />
        )}
      </section>

      <section className="uk-card doc__totals" aria-label="Итоги">
        <Total label="Количество" value={String(doc.total_qty)} />
        {kind === "receipts" && (
          <>
            {doc.total_cost !== null && <Total label="Сумма закупа" value={formatMoney(doc.total_cost)} />}
            <Total label="В ценах продажи" value={formatMoney(doc.total_sale)} />
            {doc.markup_bp !== null && <Total label="Наценка" value={formatPercentBp(doc.markup_bp)} />}
          </>
        )}
        {kind === "writeoffs" && !draft && doc.total_cost !== null && <Total label="Себестоимость" value={formatMoney(doc.total_cost)} />}
        {kind === "revaluations" && (
          <>
            <Total label="Было" value={formatMoney(doc.total_sale)} />
            <Total label="Стало" value={formatMoney(doc.total_sale_new ?? doc.total_sale)} />
            <Total label="Изменение в ценах продажи" value={formatMoney(doc.total_change ?? 0, true)} />
          </>
        )}
        {saveState !== "saved" && <span className="doc__totals-note">Итоги обновятся после сохранения</span>}
      </section>

      <section className="uk-card" aria-label="История">
        <h2 className="section-title">История</h2>
        {history === null ? (
          <Skeleton />
        ) : history.length === 0 ? (
          <EmptyState text="Записей пока нет" />
        ) : (
          <DataTable
            caption="История документа"
            columns={[
              { key: "at", title: "Дата и время", render: (h: HistoryEntry) => formatDateTime(h.at) },
              { key: "what", title: "Действие", render: (h: HistoryEntry) => ACTION_TEXT[h.action] ?? h.action },
              { key: "who", title: "Сотрудник", render: (h: HistoryEntry) => h.author || "—" },
              { key: "conf", title: "Подтверждение", render: (h: HistoryEntry) => CONFIRM_TEXT[h.confirmed_by] ?? h.confirmed_by },
              { key: "note", title: "Комментарий", wrap: true, render: (h: HistoryEntry) => h.comment ?? "" },
            ]}
            rows={history}
            rowKey={(h) => `${h.at}-${h.action}`}
          />
        )}
      </section>

      {panel && refs && (
        <AddPanel
          env={env}
          kind={kind}
          refs={refs}
          zones={zones}
          onClose={() => setPanel(false)}
          onAdd={addLines}
          onNewProduct={kind === "receipts" ? addNewProduct : undefined}
        />
      )}
      {dialog === "post" && (
        <ConfirmDialog
          title={`Провести ${info.title.toLowerCase()}${numSuffix(doc.number)}?`}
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
            <Button variant="danger" onClick={() => void remove()}>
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

/** Сумма в тенге: ввод текстом, разбор при выходе из поля. */
export function MoneyInput({ label, value, onChange }: { label: string; value: number | null; onChange: (tiyn: number) => void }) {
  const shown = value === null ? "" : String(Math.round(value / 100));
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  return (
    <input
      className="uk-input cell-input cell-input--money"
      aria-label={label}
      inputMode="decimal"
      placeholder="0 ₸"
      value={focused ? text : shown}
      onFocus={() => {
        setText(shown);
        setFocused(true);
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setFocused(false);
        const v = parseMoney(text);
        if (v !== null && v !== value) onChange(v);
      }}
    />
  );
}
