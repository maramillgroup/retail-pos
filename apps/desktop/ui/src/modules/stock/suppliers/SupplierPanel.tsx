import { useEffect, useState } from "react";
import {
  dmy,
  ConfirmDialog,
  CountedInput,
  DataTable,
  DocSection,
  DocStatus,
  KpiCards,
  formatMoney,
  MoreFields,
  PanelRow,
  PanelValue,
  FormPanel,
  formatPhone,
  phoneError,
  phoneText,
  scrollToFirstError,
  taxIdError,
  Button,
  PHONE_PLACEHOLDER,
} from "@retail/ui-kit";
import { api, RequestError, type DocumentSummary, type SupplierInput, type SupplierRow, type SupplierView } from "../../../api/client";
import { KINDS, docNo, stockHref } from "../kinds";
import { tr } from "../../../i18n";
import { COMPANY_FORMS } from "../../../i18n/data";

/** Название для сравнения: без кавычек, регистра, знаков и «ТОО», «ИП» (как на сервере, замечание 59). */
export function supplierKey(name: string): string {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !COMPANY_FORMS.includes(w))
    .join("");
}

/**
 * Карточка поставщика (макет Suppliers, 05-row-panel): название, БИН / ИИН, контакт, телефон, WhatsApp,
 * город, адрес, условия; у существующего — «Приходы этого поставщика ›». Открывается и из шапки прихода
 * («+ Новый поставщик», ADR-0016). Из списка — страницей: просмотр, «Изменить» открывает поля на месте (ADR-0088).
 */
export function SupplierPanel(props: SupplierPanelProps) {
  // «Отмена» и «Сохранить» возвращают к просмотру: форма начинается заново, с сохранёнными значениями.
  const [n, setN] = useState(0);
  return <SupplierForm key={n} {...props} onView={() => setN((x) => x + 1)} />;
}

/** Показатели и приёмки поставщика под его данными. */
function SupplierReceipts({ session, row }: { session: string; row: SupplierRow }) {
  const id = row.supplier.id;
  const [docs, setDocs] = useState<DocumentSummary[] | null>(null);
  useEffect(() => {
    let live = true;
    void api
      .documents(session, "receipts", { supplier_id: id })
      .then((d) => live && setDocs(d.rows))
      .catch(() => live && setDocs([]));
    return () => {
      live = false;
    };
  }, [session, id]);
  const seeCost = row.year_cost !== null;
  return (
    <>
      <KpiCards
        label={tr("kit.totals")}
        items={[
          { label: tr("suppliers.receipts_qty"), value: String(row.receipts) },
          ...(seeCost ? [{ label: tr("suppliers.purchases_year"), value: formatMoney(row.year_cost ?? 0) }] : []),
          { label: tr("suppliers.last_receipt"), value: row.last_receipt ? dmy(row.last_receipt) : "—" },
          { label: tr("suppliers.sold_percent"), value: row.sold_percent === null ? "—" : `${row.sold_percent} %` },
        ]}
      />
      <DocSection
        title={tr("common.receipts")}
        label={tr("common.receipts")}
        tools={
          <a className="uk-sp__link" href={`${stockHref("receipts")}?supplier=${id}`}>
            {tr("suppliers.receipts_link")}
          </a>
        }
      >
        {docs?.length === 0 ? (
          <div className="uk-ds__empty">{tr("common.no_records")}</div>
        ) : (
          <DataTable
            caption={tr("common.receipts")}
            columns={[
              { key: "number", title: "№", render: (d: DocumentSummary) => <b>{docNo(d.number)}</b> },
              { key: "date", title: tr("common.date"), render: (d: DocumentSummary) => dmy(d.doc_date) },
              { key: "goods", title: tr("common.goods"), wrap: true, render: (d: DocumentSummary) => d.products },
              { key: "qty", title: tr("kit.quantity"), align: "right" as const, render: (d: DocumentSummary) => d.total_qty },
              ...(seeCost ? [{ key: "cost", title: tr("common.purchase_sum"), align: "right" as const, render: (d: DocumentSummary) => <b>{d.total_cost === null ? "—" : formatMoney(d.total_cost)}</b> }] : []),
              { key: "status", title: tr("kit.status"), render: (d: DocumentSummary) => <DocStatus status={d.status} posted={KINDS.receipts.posted} /> },
            ]}
            rows={docs ?? []}
            rowKey={(d) => d.id}
            rowHref={(d) => stockHref("receipts", d.id)}
            rowLabel={(d) => docNo(d.number)}
          />
        )}
      </DocSection>
    </>
  );
}

interface SupplierPanelProps {
  session: string;
  /** `null` — новый поставщик. */
  supplier: SupplierView | null;
  canEdit: boolean;
  onSaved: (s: SupplierView) => void;
  /** «Удалить поставщика» — только в списке поставщиков (дубль без приходов, замечание 71 к b1.2). */
  onDeleted?: () => void;
  onClose: () => void;
  /** Строка списка: показатели и приёмки под данными; без неё — новый поставщик или окно в приёмке. */
  row?: SupplierRow;
  /** Из приёмки «+ Новый поставщик» — окном: приёмка остаётся на экране. */
  inWindow?: boolean;
}

function SupplierForm({
  session,
  supplier,
  canEdit: mayEdit,
  onSaved,
  onDeleted,
  onClose,
  row,
  inWindow,
  onView,
}: SupplierPanelProps & { onView: () => void }) {
  const receipts = row?.receipts ?? 0;
  const [editing, setEditing] = useState(supplier === null);
  const canEdit = mayEdit && editing;
  const [initial] = useState<SupplierInput>(() =>
    supplier ? { ...supplier, phone: formatPhone(supplier.phone) || null, whatsapp: formatPhone(supplier.whatsapp) || null } : { name: "", tax_id: null, contact_name: null, phone: null, whatsapp: null, city: null, address: null, payment_delay_days: null, delivery_terms: null },
  );
  const [f, setF] = useState<SupplierInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  /** Похожий поставщик уже есть (сервер, замечания 14 к b1.1 и 59 к b1.2): текст, «Выбрать этого поставщика», «Создать всё равно». */
  const [similar, setSimilar] = useState<{ text: string; existing: SupplierView | null } | null>(null);
  const set = (p: Partial<SupplierInput>) => {
    setF((x) => ({ ...x, ...p }));
    setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !(k in p))));
  };
  const text = (v: string | null) => v ?? "";
  const opt = (v: string) => (v.trim() ? v : null);
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const [asking, setAsking] = useState(false);
  const remove = async () => {
    if (!supplier) return;
    try {
      await api.deleteSupplier(session, supplier.id);
      onDeleted?.();
    } catch (err) {
      setAsking(false);
      setError(err instanceof Error ? err.message : tr("suppliers.delete_failed"));
    }
  };

  const save = async (anyway = false) => {
    setError(null);
    setSimilar(null);
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = tr("suppliers.enter_name");
    const bin = (f.tax_id ?? "").replace(/\s/g, "");
    const binErr = taxIdError(bin);
    if (binErr) e.tax_id = binErr;
    const phone = phoneError(f.phone);
    if (phone) e.phone = phone;
    const wa = phoneError(f.whatsapp);
    if (wa) e.whatsapp = wa;
    setErrs(e);
    if (Object.keys(e).length > 0) return scrollToFirstError();
    setBusy(true);
    try {
      const body = {
        ...f,
        name: f.name.trim(),
        tax_id: bin || null,
        phone: f.phone && f.phone !== "+" ? phoneText(f.phone) : null,
        whatsapp: f.whatsapp && f.whatsapp !== "+" ? phoneText(f.whatsapp) : null,
        ...(anyway ? { confirm_similar: true } : {}),
      };
      onSaved(supplier ? await api.updateSupplier(session, supplier.id, body) : await api.createSupplier(session, body));
      if (supplier) onView();
    } catch (err) {
      if (err instanceof RequestError && err.status === 409 && !supplier) {
        const all = await api.suppliers(session).catch(() => [] as SupplierView[]);
        const key = supplierKey(f.name);
        const existing = all.find((x) => supplierKey(x.name) === key || (bin !== "" && x.tax_id === bin)) ?? null;
        setSimilar({ text: err.message, existing });
      } else setError(err instanceof Error ? err.message : tr("suppliers.save_failed"));
    } finally {
      setBusy(false);
    }
  };

  // Без права править — «подпись — значение» текстом, пустое — «—», как в «Добавить товар» (замечание 136 к b1.6).
  const field = (label: string, key: keyof SupplierInput, value: string | null, onChange: (v: string) => void, placeholder = "", opts: { type?: string; max?: number; required?: boolean; mode?: "numeric" | "tel"; check?: (v: string) => string | null } = {}) =>
    !canEdit ? (
      <PanelValue label={label} value={text(value) || "—"} />
    ) : (
    <PanelRow label={label} wide required={opts.required} error={errs[key]}>
      {(id) => (
        <CountedInput
          id={id}
          value={text(value)}
          placeholder={placeholder}
          disabled={!canEdit}
          inputMode={opts.mode}
          maxLength={opts.max ?? 160}
          onChange={(v) => {
            onChange(opts.type === "tel" ? phoneText(v) : v);
            if (errs[key]) setErrs((e) => ({ ...e, [key]: "" }));
          }}
          // Проверка — сразу при выходе из поля, как на сервере (замечание 8 к b1.4).
          onBlur={() => {
            const bad = opts.check && value ? opts.check(value) : null;
            if (bad) setErrs((e) => ({ ...e, [key]: bad }));
          }}
        />
      )}
    </PanelRow>
  );

  return (
    <FormPanel
      place={inWindow ? "window" : "page"}
      readOnly={!canEdit}
      onEdit={mayEdit && !editing ? () => setEditing(true) : undefined}
      onCancel={supplier && editing ? onView : undefined}
      subtitle={supplier ? [supplier.city, supplier.tax_id ? `${tr("common.bin_iin")} ${supplier.tax_id}` : ""].filter(Boolean).join(" · ") || undefined : undefined}
      below={row && <SupplierReceipts session={session} row={row} />}
      title={supplier ? supplier.name : tr("suppliers.new")}
      onClose={onClose}
      dirty={canEdit && dirty}
      // Есть приходы — «Удалить поставщика» красная неактивная, при наведении — почему (замечания 42 к b1.6, 265).
      remove={
        canEdit && supplier && onDeleted
          ? { label: tr("suppliers.delete"), disabled: Boolean(receipts), tip: receipts ? tr("suppliers.cannot_delete", { receipts }) : undefined, onClick: () => setAsking(true) }
          : undefined
      }
      primary={canEdit ? { label: tr("kit.save"), disabled: busy, onClick: () => void save() } : undefined}
      error={canEdit ? error : undefined}
    >
      {similar && (
        <div className="uk-cf__error uk-sp__hit" role="alert">
          <span>{similar.text}</span>
          {similar.existing && (
            <Button variant="primary" size="lg" disabled={busy} onClick={() => similar.existing && onSaved(similar.existing)}>
              {tr("suppliers.choose_this")}
            </Button>
          )}
          <Button variant="secondary" size="lg" disabled={busy} onClick={() => void save(true)}>
            {tr("suppliers.create_anyway")}
          </Button>
        </div>
      )}
      {field(tr("common.name"), "name", f.name, (v) => set({ name: v }), tr("suppliers.legal_form"), { required: true })}
      {field(tr("common.bin_iin"), "tax_id", f.tax_id, (v) => set({ tax_id: opt(v) }), tr("suppliers.digits_12"), { max: 12, mode: "numeric", check: taxIdError })}
      {field(tr("suppliers.contact_person"), "contact_name", f.contact_name, (v) => set({ contact_name: opt(v) }), "", { max: 80 })}
      {field(tr("suppliers.phone"), "phone", f.phone, (v) => set({ phone: opt(v) }), PHONE_PLACEHOLDER, { type: "tel", max: 20, mode: "tel", check: phoneError })}
      <MoreFields names={["WhatsApp", tr("suppliers.city"), tr("common.address"), tr("suppliers.terms")].join(", ")} filled={!canEdit || Boolean(f.whatsapp || f.city || f.address || f.delivery_terms || errs.whatsapp)}>
      {field("WhatsApp", "whatsapp", f.whatsapp, (v) => set({ whatsapp: opt(v) }), PHONE_PLACEHOLDER, { type: "tel", max: 20, mode: "tel", check: phoneError })}
      {field(tr("suppliers.city"), "city", f.city, (v) => set({ city: opt(v) }), "", { max: 60 })}
      {field(tr("common.address"), "address", f.address, (v) => set({ address: opt(v) }), "", { max: 200 })}
      {!canEdit ? (
        <PanelValue label={tr("suppliers.terms")} value={text(f.delivery_terms) || "—"} />
      ) : (
      <PanelRow label={tr("suppliers.terms")} wide>
        {(id) => (
          <textarea
            id={id}
            rows={3}
            maxLength={500}
            placeholder={tr("suppliers.terms_hint")}
            disabled={!canEdit}
            value={text(f.delivery_terms)}
            onChange={(e) => set({ delivery_terms: opt(e.target.value) })}
          />
        )}
      </PanelRow>
      )}
      </MoreFields>
      {asking && supplier && (
        <ConfirmDialog
          title={tr("suppliers.delete_question", { supplier: supplier.name })}
          text={tr("suppliers.delete_text")}
          blocked={receipts ? tr("suppliers.cannot_delete_text", { receipts }) : undefined}
          okLabel={tr("common.delete")}
          pin={false}
          onConfirm={remove}
          onClose={() => setAsking(false)}
        />
      )}
    </FormPanel>
  );
}
