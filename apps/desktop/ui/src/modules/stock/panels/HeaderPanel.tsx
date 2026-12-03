import { Button, DateField, Select, SidePanel, TextField } from "@retail/ui-kit";
import type { DocKind, SupplierView } from "../../../api/client";
import type { ReasonView } from "../../../api/generated/ReasonView";
import type { Header } from "../pages/DocPage";

/** Шапка документа: дата, поставщик и накладная (приход), причина (переоценка), комментарий. */
export function HeaderPanel({
  kind,
  header,
  suppliers,
  reasons,
  onChange,
  onClose,
}: {
  kind: DocKind;
  header: Header;
  suppliers: SupplierView[];
  reasons: ReasonView[];
  onChange: (patch: Partial<Header>) => void;
  onClose: () => void;
}) {
  return (
    <SidePanel title="Шапка документа" subtitle="Сохраняется сама через 2 секунды" onClose={onClose} footer={<Button onClick={onClose}>Готово</Button>}>
      <DateField label="Дата документа" value={header.doc_date} onChange={(v) => v && onChange({ doc_date: v })} />
      {kind === "receipts" && (
        <>
          <Select label="Поставщик" value={header.supplier_id ?? ""} onChange={(e) => onChange({ supplier_id: e.target.value || null })}>
            <option value="">Не указан</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <TextField label="№ накладной поставщика" value={header.supplier_doc_no} maxLength={40} onChange={(e) => onChange({ supplier_doc_no: e.target.value })} />
          <DateField label="Дата накладной" value={header.supplier_doc_date} onChange={(v) => onChange({ supplier_doc_date: v })} />
        </>
      )}
      {kind === "revaluations" && (
        <Select label="Причина переоценки" value={header.reason_id ?? ""} onChange={(e) => onChange({ reason_id: e.target.value || null })}>
          <option value="">Выберите причину</option>
          {reasons.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      )}
      <TextField label="Комментарий" value={header.comment} maxLength={1000} onChange={(e) => onChange({ comment: e.target.value })} />
    </SidePanel>
  );
}
