import { useState } from "react";
import { PanelRow, PanelSection, SidePanel } from "@retail/ui-kit";
import type { SupplierView } from "../../../api/client";
import { dmy, parseDmy } from "../pages/ReceiptList";
import { SupplierPanel } from "../suppliers/SupplierPanel";

export interface Head {
  doc_date: string;
  supplier_id: string | null;
  supplier_doc_no: string;
  supplier_doc_date: string;
  comment: string;
}

/**
 * Шапка прихода (ADR-0015 п. 1): поставщик, дата прихода, № и дата накладной, комментарий. Боковая панель
 * как у товара; в новом приходе открывается сама — поставщика выбирают первым.
 */
export function HeadPanel({
  session,
  title,
  head,
  suppliers,
  canCreateSupplier,
  onSupplierCreated,
  onSave,
  onClose,
}: {
  session: string;
  title: string;
  head: Head;
  suppliers: SupplierView[];
  canCreateSupplier: boolean;
  onSupplierCreated: (s: SupplierView) => void;
  onSave: (h: Head) => void;
  onClose: () => void;
}) {
  const [newSupplier, setNewSupplier] = useState(false);
  const [supplier, setSupplier] = useState(head.supplier_id ?? "");
  const [date, setDate] = useState(dmy(head.doc_date));
  const [docNo, setDocNo] = useState(head.supplier_doc_no);
  const [docDate, setDocDate] = useState(dmy(head.supplier_doc_date));
  const [comment, setComment] = useState(head.comment);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const d = parseDmy(date);
    const nd = parseDmy(docDate);
    if (!d) return setError("Дата прихода — в виде дд.мм.гггг");
    if (nd === null) return setError("Дата накладной — в виде дд.мм.гггг или пусто");
    onSave({ doc_date: d, supplier_id: supplier || null, supplier_doc_no: docNo.trim(), supplier_doc_date: nd, comment: comment.trim() });
  };

  return (
    <SidePanel
      title={title}
      subtitle="Поставщик, накладная и дата прихода"
      onClose={onClose}
      footer={
        <button type="button" className="uk-btn48 uk-btn48--primary" onClick={save}>
          Сохранить
        </button>
      }
    >
      {error && (
        <span className="uk-cf__error" role="alert">
          {error}
        </span>
      )}
      <PanelSection title="Поставщик">
        <PanelRow label="Поставщик">
          {(id) => (
            <select id={id} value={supplier} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">— не выбран —</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </PanelRow>
        {canCreateSupplier && (
          <button type="button" className="uk-sp__addchar" onClick={() => setNewSupplier(true)}>
            + Новый поставщик
          </button>
        )}
        <PanelRow label="№ накладной">
          {(id) => <input id={id} type="text" maxLength={60} placeholder="как в накладной поставщика" value={docNo} onChange={(e) => setDocNo(e.target.value)} />}
        </PanelRow>
        <PanelRow label="Дата накладной">
          {(id) => <input id={id} type="text" inputMode="numeric" placeholder="дд.мм.гггг" value={docDate} onChange={(e) => setDocDate(e.target.value)} />}
        </PanelRow>
      </PanelSection>
      <PanelSection title="Приход">
        <PanelRow label="Дата прихода" required>
          {(id) => <input id={id} type="text" inputMode="numeric" placeholder="дд.мм.гггг" value={date} onChange={(e) => setDate(e.target.value)} />}
        </PanelRow>
        <PanelRow label="Комментарий">
          {(id) => <input id={id} type="text" maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} />}
        </PanelRow>
      </PanelSection>
      {newSupplier && (
        <SupplierPanel
          session={session}
          supplier={null}
          canEdit
          onSaved={(s) => {
            onSupplierCreated(s);
            setSupplier(s.id);
            setNewSupplier(false);
          }}
          onClose={() => setNewSupplier(false)}
        />
      )}
    </SidePanel>
  );
}
