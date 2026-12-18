import { useState } from "react";
import { ConfirmDialog, CountedInput, PanelRow, PanelValue, SidePanel, formatPhone, phoneError, phoneText, scrollToFirstError, taxIdError } from "@retail/ui-kit";
import { api, RequestError, type SupplierInput, type SupplierView } from "../../../api/client";
import { stockHref } from "../kinds";

/** Название для сравнения: без кавычек, регистра, знаков и «ТОО», «ИП» (как на сервере, замечание 59). */
export function supplierKey(name: string): string {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !["тоо", "ип", "ао", "ооо", "llp", "ltd"].includes(w))
    .join("");
}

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
  onDeleted,
  onClose,
  receipts,
}: {
  session: string;
  /** `null` — новый поставщик. */
  supplier: SupplierView | null;
  canEdit: boolean;
  onSaved: (s: SupplierView) => void;
  /** «Удалить поставщика» — только в списке поставщиков (дубль без приходов, замечание 71 к b1.2). */
  onDeleted?: () => void;
  onClose: () => void;
  /** Приходов у поставщика: есть — окно сразу говорит «нельзя удалить» (замечание 25 к b1.5). */
  receipts?: number;
}) {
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
      setError(err instanceof Error ? err.message : "Не удалось удалить поставщика");
    }
  };

  const save = async (anyway = false) => {
    setError(null);
    setSimilar(null);
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = "Введите название поставщика";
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
    } catch (err) {
      if (err instanceof RequestError && err.status === 409 && !supplier) {
        const all = await api.suppliers(session).catch(() => [] as SupplierView[]);
        const key = supplierKey(f.name);
        const existing = all.find((x) => supplierKey(x.name) === key || (bin !== "" && x.tax_id === bin)) ?? null;
        setSimilar({ text: err.message, existing });
      } else setError(err instanceof Error ? err.message : "Не удалось сохранить поставщика");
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
    <SidePanel
      cancel={canEdit}
      title={supplier ? supplier.name : "Новый поставщик"}
      onClose={onClose}
      dirty={canEdit && dirty}
      footerStart={
        canEdit && supplier && onDeleted ? (
          // Есть приходы — кнопка неактивна, при наведении — почему (замечание 42 к b1.6).
          <span data-tip={receipts ? `Нельзя удалить: есть приходы (${receipts})` : undefined}>
            <button type="button" className="uk-btn48 uk-btn48--grey" disabled={Boolean(receipts)} onClick={() => setAsking(true)}>
              Удалить поставщика
            </button>
          </span>
        ) : undefined
      }
      footer={
        canEdit ? (
          <>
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
          <span>{similar.text}</span>
          {similar.existing && (
            <button type="button" className="uk-btn48 uk-btn48--primary" disabled={busy} onClick={() => similar.existing && onSaved(similar.existing)}>
              Выбрать этого поставщика
            </button>
          )}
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
      {field("Название", "name", f.name, (v) => set({ name: v }), "ТОО или ИП", { required: true })}
      {field("БИН / ИИН", "tax_id", f.tax_id, (v) => set({ tax_id: opt(v) }), "12 цифр", { max: 12, mode: "numeric", check: taxIdError })}
      {field("Контактное лицо", "contact_name", f.contact_name, (v) => set({ contact_name: opt(v) }), "", { max: 80 })}
      {field("Телефон", "phone", f.phone, (v) => set({ phone: opt(v) }), "+7 701 123 45 67", { type: "tel", max: 20, mode: "tel", check: phoneError })}
      {field("WhatsApp", "whatsapp", f.whatsapp, (v) => set({ whatsapp: opt(v) }), "+7 701 123 45 67", { type: "tel", max: 20, mode: "tel", check: phoneError })}
      {field("Город", "city", f.city, (v) => set({ city: opt(v) }), "", { max: 60 })}
      {field("Адрес", "address", f.address, (v) => set({ address: opt(v) }), "", { max: 200 })}
      {!canEdit ? (
        <PanelValue label="Условия" value={text(f.delivery_terms) || "—"} />
      ) : (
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
      )}
      {asking && supplier && (
        <ConfirmDialog
          title={`Удалить поставщика «${supplier.name}»?`}
          text="Можно удалить, только если его нет в приходах и товарах — например, дубль."
          blocked={receipts ? `Нельзя удалить: у поставщика есть приходы (${receipts}). Удалить можно только дубль без приходов.` : undefined}
          okLabel="Удалить"
          pin={false}
          onConfirm={remove}
          onClose={() => setAsking(false)}
        />
      )}
      {supplier && (
        <a className="uk-sp__link" href={`${stockHref("receipts")}?supplier=${supplier.id}`}>
          Приходы этого поставщика ›
        </a>
      )}
    </SidePanel>
  );
}
