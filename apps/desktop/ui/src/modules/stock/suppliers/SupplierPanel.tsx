import { useState } from "react";
import { PanelRow, SidePanel, formatPhone } from "@retail/ui-kit";
import { api, RequestError, type SupplierInput, type SupplierView } from "../../../api/client";
import { stockHref } from "../kinds";

/**
 * Карточка поставщика (макет Suppliers, 05-row-panel): название, БИН / ИИН, контакт, телефон, WhatsApp,
 * город, адрес, условия; у существующего — «Приходы этого поставщика ›». Открывается и из шапки прихода
 * («+ Новый поставщик», ADR-0016).
 */
export function SupplierPanel({
  session,
  supplier,
  canEdit,
  onSaved,
  onClose,
}: {
  session: string;
  /** `null` — новый поставщик. */
  supplier: SupplierView | null;
  canEdit: boolean;
  onSaved: (s: SupplierView) => void;
  onClose: () => void;
}) {
  const [f, setF] = useState<SupplierInput>(
    supplier ? { ...supplier, phone: formatPhone(supplier.phone) || null, whatsapp: formatPhone(supplier.whatsapp) || null } : { name: "", tax_id: null, contact_name: null, phone: null, whatsapp: null, city: null, address: null, payment_delay_days: null, delivery_terms: null },
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Похожий поставщик уже есть (сервер, замечание 14): текст и «Создать всё равно». */
  const [similar, setSimilar] = useState<string | null>(null);
  const set = (p: Partial<SupplierInput>) => setF((x) => ({ ...x, ...p }));
  const text = (v: string | null) => v ?? "";
  const opt = (v: string) => (v.trim() ? v : null);

  const save = async (anyway = false) => {
    setError(null);
    setSimilar(null);
    if (!f.name.trim()) return setError("Введите название поставщика");
    setBusy(true);
    try {
      const body = { ...f, name: f.name.trim(), ...(anyway ? { confirm_similar: true } : {}) };
      onSaved(supplier ? await api.updateSupplier(session, supplier.id, body) : await api.createSupplier(session, body));
    } catch (e) {
      if (e instanceof RequestError && e.status === 409 && !supplier) setSimilar(e.message);
      else setError(e instanceof Error ? e.message : "Не удалось сохранить поставщика");
    } finally {
      setBusy(false);
    }
  };

  const field = (label: string, value: string | null, onChange: (v: string) => void, placeholder = "", type = "text") => (
    <PanelRow label={label} wide>
      {(id) => <input id={id} type={type} value={text(value)} placeholder={placeholder} disabled={!canEdit} onChange={(e) => onChange(e.target.value)} />}
    </PanelRow>
  );

  return (
    <SidePanel
      title={supplier ? supplier.name : "Новый поставщик"}
      onClose={onClose}
      footer={
        canEdit ? (
          <>
            <button type="button" className="uk-btn48 uk-btn48--grey" onClick={onClose}>
              Отмена
            </button>
            <button type="button" className="uk-btn48 uk-btn48--primary" disabled={busy} onClick={() => void save()}>
              Сохранить
            </button>
          </>
        ) : (
          <button type="button" className="uk-btn48 uk-btn48--grey" onClick={onClose}>
            Закрыть
          </button>
        )
      }
    >
      {similar && (
        <div className="uk-cf__error uk-sp__hit" role="alert">
          <span>{similar}</span>
          <button type="button" className="uk-btn48 uk-btn48--grey" disabled={busy} onClick={() => void save(true)}>
            Создать всё равно
          </button>
        </div>
      )}
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      {field("Название", f.name, (v) => set({ name: v }), "ТОО или ИП")}
      {field("БИН / ИИН", f.tax_id, (v) => set({ tax_id: opt(v) }), "12 цифр")}
      {field("Контактное лицо", f.contact_name, (v) => set({ contact_name: opt(v) }))}
      {field("Телефон", f.phone, (v) => set({ phone: opt(v) }), "+7", "tel")}
      {field("WhatsApp", f.whatsapp, (v) => set({ whatsapp: opt(v) }), "+7", "tel")}
      {field("Город", f.city, (v) => set({ city: opt(v) }))}
      {field("Адрес", f.address, (v) => set({ address: opt(v) }))}
      <PanelRow label="Условия" wide>
        {(id) => (
          <textarea
            id={id}
            rows={3}
            maxLength={500}
            placeholder="Отсрочка, доставка, минимальный заказ"
            disabled={!canEdit}
            value={text(f.delivery_terms)}
            onChange={(e) => set({ delivery_terms: opt(e.target.value) })}
          />
        )}
      </PanelRow>
      {supplier && (
        <a className="uk-sp__link" href={`${stockHref("receipts")}?supplier=${supplier.id}`}>
          Приходы этого поставщика ›
        </a>
      )}
    </SidePanel>
  );
}
