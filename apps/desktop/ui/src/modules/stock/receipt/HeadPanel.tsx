import { useRef, useState } from "react";
import { ConfirmDialog, CountedInput, PanelRow, PanelSection, SidePanel, dateError, dmy, normalizeDate, parseDmy, scrollToFirstError, todayIso } from "@retail/ui-kit";
import type { SupplierView } from "../../../api/client";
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
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [askOld, setAskOld] = useState(false);
  const oldChecked = useRef(false);
  const dirty = supplier !== (head.supplier_id ?? "") || date !== dmy(head.doc_date) || docNo !== head.supplier_doc_no || docDate !== dmy(head.supplier_doc_date) || comment !== head.comment;
  const clear = (k: string) => setErrs((e) => Object.fromEntries(Object.entries(e).filter(([x]) => x !== k)));

  // Правила дат (замечание 6 к b1.2): дата прихода не в будущем; старше года — «Точно?»; накладная позже прихода —
  // предупреждение.
  const today = todayIso();
  const d = parseDmy(date);
  const nd = parseDmy(docDate);
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const lateInvoice = d && nd && nd > d ? "Дата накладной позже даты прихода — проверьте" : null;

  const save = () => {
    const e: Record<string, string> = {};
    if (!date.trim()) e.date = "Введите дату прихода";
    else if (!d) e.date = dateError(date) ?? "Дата — в виде дд.мм.гггг";
    else if (d > today) e.date = "Дата прихода — не позже сегодняшней";
    if (nd === null) e.docDate = dateError(docDate) ?? "Дата — в виде дд.мм.гггг";
    setErrs(e);
    if (Object.keys(e).length > 0 || !d) return scrollToFirstError();
    if (d < yearAgo && !oldChecked.current) return setAskOld(true);
    oldChecked.current = false;
    onSave({ doc_date: d, supplier_id: supplier || null, supplier_doc_no: docNo.trim(), supplier_doc_date: nd ?? "", comment: comment.trim() });
  };

  return (
    <SidePanel
      title={title}
      subtitle="Поставщик, накладная и дата прихода"
      onClose={onClose}
      dirty={dirty}
      footer={
        <button type="button" className="uk-btn48 uk-btn48--primary" onClick={save}>
          Сохранить
        </button>
      }
    >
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
          {(id) => <CountedInput id={id} maxLength={40} placeholder="как в накладной поставщика" value={docNo} onChange={setDocNo} />}
        </PanelRow>
        <PanelRow label="Дата накладной" error={errs.docDate} hint={lateInvoice}>
          {(id) => (
            <input
              id={id}
              type="text"
              inputMode="numeric"
              placeholder="дд.мм.гггг"
              value={docDate}
              onChange={(e) => {
                setDocDate(e.target.value);
                clear("docDate");
              }}
              onBlur={() => setDocDate(normalizeDate(docDate))}
            />
          )}
        </PanelRow>
      </PanelSection>
      <PanelSection title="Приход">
        <PanelRow label="Дата прихода" required error={errs.date}>
          {(id) => (
            <input
              id={id}
              type="text"
              inputMode="numeric"
              placeholder="дд.мм.гггг"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                clear("date");
              }}
              onBlur={() => setDate(normalizeDate(date))}
            />
          )}
        </PanelRow>
        <PanelRow label="Комментарий">
          {(id) => <CountedInput id={id} maxLength={500} value={comment} onChange={setComment} />}
        </PanelRow>
      </PanelSection>
      {askOld && d && (
        <ConfirmDialog
          title="Точно?"
          text={`Дата прихода ${dmy(d)} — больше года назад. Проверьте дату.`}
          okLabel="Да, дата верная"
          danger={false}
          pin={false}
          onConfirm={async () => {
            setAskOld(false);
            oldChecked.current = true;
            save();
          }}
          onClose={() => setAskOld(false)}
        />
      )}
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
