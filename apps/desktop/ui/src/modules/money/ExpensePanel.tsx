import { useEffect, useRef, useState } from "react";
import { Banner, Button, Checkbox, ConfirmDialog, CountedInput, DateField, FormPanel, Icon, IconButton, MoneyInput, PanelRow, PanelSection, PanelTable, PanelValue, PhotoPicker, PhotoViewer, PickList, PillRow, dateError, dmy, formatDateTime, formatMoney, moneyRules, numberError, numberField, parseDmy, parseMoneyField, todayIso, useNumbers, usePhone, type ConfirmBy } from "@retail/ui-kit";
import { api, RequestError, type ExpenseCategory, type ExpenseDue, type ExpenseEvent, type ExpenseInput, type ExpenseReceipt, type ExpenseView } from "../../api/client";
import { useNeedsPin } from "../../app/security";
import { tr } from "../../i18n";
import { noText } from "../../app/docNumber";
import { compress, usePhotos } from "../stock/receipt/photos";
import { METHODS, METHODS_SHORT, methodText } from "./methods";
import { monthChoices, monthTitle } from "./months";

interface Form {
  category: string;
  amount: string;
  date: string;
  /** Пусто — месяц даты. */
  month: string;
  method: string;
  receipt: string;
  comment: string;
  photo: string | null;
  repeat: boolean;
}
type Errors = Partial<Record<"category" | "amount" | "date" | "method", string>>;

const FIELDS: Record<string, string> = {
  category: tr("money.category"),
  amount: tr("kit.sum"),
  date: tr("common.date"),
  month: tr("money.for_month"),
  method: tr("money.paid_from"),
  receipt: tr("money.to_receipt"),
  comment: tr("common.comment"),
  photo: tr("money.receipt_photo"),
};

function changeText(e: ExpenseEvent): string {
  if (e.action === "create") return tr("money.expense_created");
  const show = (field: string, v: string | null) => {
    if (v === null) return "—";
    if (field === "amount") return formatMoney(Number(v));
    if (field === "date") return dmy(v);
    if (field === "month") return monthTitle(v);
    if (field === "method") return methodText(v);
    if (field === "receipt") return tr("money.receipt_no", { number: v });
    return field === "photo" ? tr("common.photo") : v;
  };
  const text = e.changes.map((c) => `${FIELDS[c.field] ?? c.field}: ${show(c.field, c.old)} → ${show(c.field, c.new)}`).join("; ");
  return e.after_shift ? `${tr("money.after_shift_event")}: ${text}` : text;
}

/**
 * Расход (макет Money, боковая панель): новый, «Ежемесячный расход» или записанный. Что нельзя исправить — сервер говорит
 * почему, и панель открывается для просмотра. PIN-код спрашивается, когда меняются деньги в кассе (ADR-0067).
 */
export function ExpensePanel(props: ExpensePanelProps) {
  // «Отмена» и «Сохранить» возвращают к просмотру с сохранёнными значениями (ADR-0088).
  const [n, setN] = useState(0);
  return <ExpenseForm key={n} {...props} onView={() => setN((x) => x + 1)} />;
}

interface ExpensePanelProps {
  session: string;
  id: string | null;
  due: ExpenseDue | null;
  categories: ExpenseCategory[];
  onCategories: (c: ExpenseCategory[]) => void;
  /** `stay` — изменили этот расход: остаёмся на его странице. */
  onSaved: (stay: boolean) => void;
  onClose: () => void;
  onLock: (reason: string | null) => void;
}

function ExpenseForm({
  session,
  id,
  due,
  categories,
  onCategories,
  onSaved,
  onClose,
  onLock,
  onView,
}: ExpensePanelProps & { onView: () => void }) {
  const [editing, setEditing] = useState(!id);
  const rules = moneyRules(useNumbers());
  const cashPin = useNeedsPin("cash_out");
  const today = todayIso();
  const [newId] = useState(() => crypto.randomUUID());
  const [form, setForm] = useState<Form>({
    category: due?.category_id ?? "",
    amount: due ? numberField(due.amount / 100) : "",
    date: dmy(today),
    month: due?.month ?? "",
    method: due?.method ?? "",
    receipt: "",
    comment: due?.comment ?? "",
    photo: null,
    repeat: false,
  });
  const [saved, setSaved] = useState<ExpenseView | null>(null);
  const [receipts, setReceipts] = useState<ExpenseReceipt[]>([]);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<"save" | "delete" | null>(null);
  const [setup, setSetup] = useState(false);
  const [viewer, setViewer] = useState(false);
  const phone = usePhone();
  const photoInput = useRef<HTMLInputElement>(null);
  const photos = usePhotos(session, form.photo ? [form.photo] : []);
  const failed = (e: unknown) => {
    if (e instanceof RequestError && e.status === 401) return onLock(null);
    // Смена не открыта — ошибка у «Источника оплаты»: её исправляют там (замечание 557).
    if (e instanceof RequestError && e.code === "no_shift") return setErrors((x) => ({ ...x, method: e.message }));
    setError(e instanceof Error ? e.message : tr("common.save_failed"));
  };
  useEffect(() => {
    if (!id) return;
    api.expense(session, id).then((v) => {
      setSaved(v);
      setForm({
        category: v.row.category_id ?? "",
        amount: numberField(v.row.amount / 100),
        date: dmy(v.row.date),
        month: v.row.month,
        method: v.row.method ?? "",
        receipt: v.row.receipt?.id ?? "",
        comment: v.row.comment ?? "",
        photo: v.row.photo_id,
        repeat: false,
      });
    }, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, id]);
  const category = categories.find((c) => c.id === form.category);
  const delivery = category?.group === "delivery";
  useEffect(() => {
    if (delivery) api.expenseReceipts(session).then(setReceipts, failed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, delivery]);

  const loading = Boolean(id) && !saved;
  const locked = loading || Boolean(saved?.locked);
  const view = locked || !editing;
  const set = (part: Partial<Form>) => {
    setForm((f) => ({ ...f, ...part }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in part))));
    setError(null);
  };
  const dateMonth = (parseDmy(form.date) || today).slice(0, 7);
  const month = form.month || dateMonth;
  const months = monthChoices(today.slice(0, 7), 12, 2);
  if (!months.some(([m]) => m === month)) months.push([month, monthTitle(month)]);
  const receiptText = (r: ExpenseReceipt) => [`${tr("money.receipt_no", { number: noText(r.number) })} · ${dmy(r.date)}`, r.supplier].filter(Boolean).join(" · ");
  const bound = saved?.row.receipt;
  const receiptOptions = bound && !receipts.some((r) => r.id === bound.id) ? [bound, ...receipts] : receipts;

  const save = async (confirmation: ConfirmBy | null) => {
    const amount = parseMoneyField(form.amount, rules);
    const date = parseDmy(form.date);
    const found: Errors = {
      ...(form.category ? {} : { category: tr("money.choose_category") }),
      ...(amount ? {} : { amount: numberError(form.amount, rules) ?? tr("money.enter_sum") }),
      ...(date ? {} : { date: dateError(form.date) ?? tr("money.enter_date") }),
      ...(form.method ? {} : { method: tr("money.choose_method") }),
    };
    setErrors(found);
    if (Object.keys(found).length || !amount || !date) return;
    const body: ExpenseInput = {
      id: id ?? newId,
      version: saved?.version ?? null,
      category_id: form.category,
      amount,
      date,
      month,
      method: form.method,
      receipt_id: delivery && form.receipt ? form.receipt : null,
      comment: form.comment.trim() || null,
      photo_id: form.photo,
      repeat: form.repeat,
      plan: due ? { plan_id: due.plan_id, month: due.month } : null,
      confirmation,
    };
    await api.saveExpense(session, body);
    onSaved(Boolean(id));
    if (id) onView();
  };
  const submit = () => {
    setBusy(true);
    setError(null);
    save(null)
      .catch((e: unknown) => (e instanceof RequestError && e.status === 428 ? setAsk("save") : failed(e)))
      .finally(() => setBusy(false));
  };
  const addPhoto = async (f: File) => {
    setBusy(true);
    try {
      set({ photo: (await api.uploadFile(session, await compress(f))).id });
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  };

  const categoryField = (
    <PanelRow label={tr("money.category")} required error={errors.category}>
      {(fid) => (
        <>
          <PickList
            id={fid}
            label={tr("money.category")}
            value={form.category}
            invalid={Boolean(errors.category)}
            disabled={view}
            options={categories.filter((c) => !c.is_system && (!c.hidden || c.id === form.category)).map((c) => [c.id, c.name])}
            onChange={(v) => set({ category: v })}
          />
          {!view && (
            <IconButton label={tr("money.setup_categories")} aria-expanded={setup} data-no-dirty="" onClick={() => setSetup(!setup)}>
              <Icon name="gear" size={18} />
            </IconButton>
          )}
        </>
      )}
    </PanelRow>
  );
  const sumField = (
    <PanelRow label={tr("kit.sum")} required error={errors.amount}>
      {(fid) => <MoneyInput id={fid} value={form.amount} readOnly={view} showError={false} placeholder={phone ? "0" : undefined} aria-invalid={Boolean(errors.amount) || undefined} onChange={(v) => set({ amount: v })} />}
    </PanelRow>
  );
  const dateFields = (
    <>
      <PanelRow label={tr("common.date")} required error={errors.date}>
        {(fid) => (view ? <input id={fid} value={form.date} readOnly /> : <DateField id={fid} label={tr("common.date")} value={form.date} max={today} invalid={Boolean(errors.date)} onChange={(v) => set({ date: v })} />)}
      </PanelRow>
      <PanelRow label={tr("money.for_month")} hint={tr("money.for_month_hint")}>
        {(fid) => <PickList id={fid} label={tr("money.for_month")} value={month} options={months} disabled={view} onChange={(v) => set({ month: v })} />}
      </PanelRow>
    </>
  );
  const methodField = (
    <PanelRow label={tr("money.paid_from")} required error={errors.method} hint={form.method === "cash" && !saved?.after_shift ? tr("money.cash_hint") : null}>
      {() => (
        <PillRow label={tr("money.paid_from")} value={form.method} options={phone ? METHODS_SHORT : METHODS} disabled={view} onChange={(v) => set({ method: v })} />
      )}
    </PanelRow>
  );
  const setupList = setup && (
    <Categories
      session={session}
      list={categories}
      onList={onCategories}
      onAdded={(c) => {
        set({ category: c });
        setSetup(false);
      }}
    />
  );

  return (
    <FormPanel
      doc
      place="page"
      onEdit={locked ? undefined : () => setEditing(true)}
      onCancel={id && editing ? onView : undefined}
      title={id ? tr("money.expense") : tr("money.new_expense")}
      subtitle={saved ? [saved.row.author, dmy(saved.row.date)].filter(Boolean).join(" · ") : undefined}
      onClose={onClose}
      error={error}
      dockStart={view ? undefined : [{ icon: "photo", label: tr("kit.add_photo"), disabled: busy || Boolean(form.photo), onClick: () => photoInput.current?.click() }]}
      readOnly={view}
      primary={{ label: tr("kit.save"), onClick: submit, disabled: busy, checksAll: true }}
      remove={saved && !view ? { label: tr("common.delete"), onClick: () => setAsk("delete") } : undefined}
    >
      {saved?.locked && <Banner kind="info">{saved.locked}</Banner>}
      {saved?.after_shift && <Banner kind="info">{tr("money.after_shift")}</Banner>}
      {view ? (
        <>
          <PanelValue label={tr("money.category")} value={saved?.row.category} />
          <PanelValue label={tr("kit.sum")} value={saved && formatMoney(saved.row.amount)} />
          <PanelValue label={tr("common.date")} value={form.date} />
          <PanelValue label={tr("money.for_month")} value={monthTitle(month)} />
          <PanelValue label={tr("money.paid_from")} value={METHODS.find(([m]) => m === form.method)?.[1]} />
          {bound && <PanelValue label={tr("money.to_receipt")} value={receiptText(bound)} />}
          <PanelValue label={tr("common.comment")} value={form.comment} />
        </>
      ) : (
        <>
          {phone ? (
            // Телефон: сначала то, что написано в чеке, — сколько, за что и чем платили (ADR-0149).
            <>
              <div className="uk-bigsum">{sumField}</div>
              {categoryField}
              {setupList}
              {methodField}
              {dateFields}
            </>
          ) : (
            <>
              {categoryField}
              {setupList}
              {sumField}
              {dateFields}
              {methodField}
            </>
          )}
          {delivery && (
            <PanelRow label={tr("money.to_receipt")} hint={tr("money.to_receipt_hint")}>
              {(fid) => (
                <PickList
                  id={fid}
                  label={tr("money.to_receipt")}
                  value={form.receipt}
                  disabled={view}
                  options={[["", tr("money.no_receipt")], ...receiptOptions.map((r): [string, string] => [r.id, receiptText(r)])]}
                  onChange={(v) => set({ receipt: v, ...(v ? { repeat: false } : {}) })}
                />
              )}
            </PanelRow>
          )}
          {!id && !due && !(delivery && form.receipt) && (
            <PanelRow label={tr("money.repeat")} hint={tr("money.repeat_hint")}>
              {(fid) => <Checkbox id={fid} label={tr("money.repeat")} checked={form.repeat} onChange={() => set({ repeat: !form.repeat })} />}
            </PanelRow>
          )}
          <PanelRow label={tr("common.comment")} wide>
            {(fid) => <CountedInput id={fid} maxLength={500} value={form.comment} readOnly={view} placeholder={tr("common.optional")} onChange={(v) => set({ comment: v })} />}
          </PanelRow>
        </>
      )}
      {(!view || form.photo) && (
        <PhotoPicker
          input={photoInput}
          urls={photos}
          max={1}
          busy={busy}
          caption={tr("money.receipt_photo")}
          onAdd={view ? undefined : (f) => void addPhoto(f)}
          onRemove={view ? undefined : () => set({ photo: null })}
          onOpen={() => setViewer(true)}
        />
      )}
      {viewer && <PhotoViewer urls={photos} start={0} title={tr("money.receipt_photo")} onClose={() => setViewer(false)} />}
      {saved && saved.history.length > 0 && (
        <PanelSection title={tr("common.change_history")}>
          <PanelTable
            caption={tr("common.change_history")}
            columns={[{ title: tr("common.date_time") }, { title: tr("common.employee") }, { title: tr("common.change_col") }]}
            rows={saved.history.map((e, i) => ({ key: `${e.at} ${i}`, cells: [formatDateTime(e.at), e.author ?? "—", changeText(e)] }))}
          />
        </PanelSection>
      )}
      {ask === "save" && (
        <ConfirmDialog
          anyone={!saved?.after_shift}
          right="pos.cash_out"
          title={tr(saved?.after_shift ? "money.after_shift_question" : "money.cash_question")}
          text={tr(saved?.after_shift ? "money.after_shift_text" : "money.cash_question_text")}
          okLabel={tr("kit.save")}
          danger={false}
          pin={cashPin || Boolean(saved?.after_shift)}
          onConfirm={async (by) => save(by)}
          onClose={() => setAsk(null)}
        />
      )}
      {ask === "delete" && saved && (
        <ConfirmDialog
          anyone={!saved.after_shift}
          right="pos.cash_out"
          title={tr("money.delete_question")}
          text={saved.after_shift ? tr("money.after_shift_text") : saved.row.method === "cash" ? tr("money.delete_cash_text") : `${saved.row.category} · ${formatMoney(saved.row.amount)}`}
          okLabel={tr("common.delete")}
          pin={saved.row.method === "cash" && (cashPin || saved.after_shift)}
          onConfirm={async (by) => {
            await api.deleteExpense(session, saved.row.id, saved.row.method === "cash" ? by : null);
            onSaved(false);
          }}
          onClose={() => setAsk(null)}
        />
      )}
    </FormPanel>
  );
}

/** «Настроить статьи» (ADR-0067, вопрос 167): своя статья и скрытие ненужных; прежние расходы остаются. */
function Categories({ session, list, onList, onAdded }: { session: string; list: ExpenseCategory[]; onList: (c: ExpenseCategory[]) => void; onAdded: (id: string) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const failed = (e: unknown) => setError(e instanceof Error ? e.message : tr("common.save_failed"));
  const add = async () => {
    if (!name.trim()) return setError(tr("common.enter_name"));
    try {
      const next = await api.addExpenseCategory(session, name);
      onList(next);
      const added = next.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
      if (added) onAdded(added.id);
    } catch (e) {
      failed(e);
    }
  };
  return (
    <div data-no-dirty="">
      <PanelRow label={tr("money.new_category")} error={error}>
        {(fid) => <CountedInput id={fid} maxLength={60} value={name} onChange={(v) => (setName(v), setError(null))} />}
      </PanelRow>
      <Button onClick={() => void add()}>{tr("money.add_category")}</Button>
      <PanelTable
        caption={tr("money.categories")}
        columns={[{ title: tr("money.category") }, { title: tr("money.category_shown") }]}
        rows={list
          .filter((c) => !c.is_system)
          .map((c) => ({
            key: c.id,
            cells: [c.name, <Checkbox key={c.id} label={tr("money.show_category", { name: c.name })} checked={!c.hidden} onChange={() => void api.hideExpenseCategory(session, c.id, !c.hidden).then(onList, failed)} />],
          }))}
      />
    </div>
  );
}
