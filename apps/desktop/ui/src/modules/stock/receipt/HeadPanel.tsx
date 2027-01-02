import { useEffect, useRef, useState } from "react";
import {
  ConfirmDialog,
  CountedInput,
  DateField,
  dateError,
  dmy,
  PanelRow,
  PanelSection,
  parseDmy,
  PickList,
  scrollToFirstError,
  FormPanel,
  PanelFields,
  todayIso,
  Button,
} from "@retail/ui-kit";
import type { SupplierView } from "../../../api/client";
import { SupplierPanel } from "../suppliers/SupplierPanel";
import { tr } from "../../../i18n";

export interface Head {
  doc_date: string;
  supplier_id: string | null;
  supplier_doc_no: string;
  supplier_doc_date: string;
  comment: string;
}

/**
 * Шапка прихода (ADR-0015 п. 1): поставщик, дата прихода, № и дата накладной, комментарий. «Изменить»
 * открывает поля на месте шапки документа; в новой приёмке они открыты сразу — поставщика выбирают первым (ADR-0088).
 */
export function HeadPanel({
  session,
  title,
  head,
  suppliers,
  canCreateSupplier,
  onSupplierCreated,
  onSave,
  live = false,
  onClose,
}: {
  session: string;
  title: string;
  head: Head;
  suppliers: SupplierView[];
  canCreateSupplier: boolean;
  onSupplierCreated: (s: SupplierView) => void;
  onSave: (h: Head) => void;
  /** Новая приёмка: поля открыты сразу и сохраняются сами (ADR-0088). */
  live?: boolean;
  onClose?: () => void;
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
  const lateInvoice = d && nd && nd > d ? tr("receipt.invoice_after_receipt") : null;

  // Одни правила — и при выходе из поля, и при «Сохранить» (замечание 12 к b1.5).
  const dateErr = (): string | null => {
    const v = parseDmy(date);
    if (!date.trim()) return tr("receipt.enter_receipt_date");
    if (!v) return dateError(date) ?? tr("receipt.enter_date_format");
    return v > today ? tr("receipt.receipt_date_future") : null;
  };
  // Накладная из будущего — ошибка у поля, как у даты прихода (замечание 235).
  const docDateErr = (): string | null => {
    const v = parseDmy(docDate);
    if (v === null) return dateError(docDate) ?? tr("receipt.enter_date_format");
    return v && v > today ? tr("receipt.invoice_date_future") : null;
  };

  const save = () => {
    const e: Record<string, string> = {};
    const de = dateErr();
    if (de) e.date = de;
    const dde = docDateErr();
    if (dde) e.docDate = dde;
    setErrs(e);
    if (Object.keys(e).length > 0 || !d) return scrollToFirstError();
    if (d < yearAgo && !oldChecked.current) return setAskOld(true);
    oldChecked.current = false;
    onSave({ doc_date: d, supplier_id: supplier || null, supplier_doc_no: docNo.trim(), supplier_doc_date: nd ?? "", comment: comment.trim() });
  };

  // Новая приёмка: верные значения уходят в документ сразу; с ошибкой — ждут исправления.
  const now = JSON.stringify([supplier, date, docNo, docDate, comment]);
  const sent = useRef(now);
  useEffect(() => {
    if (!live || sent.current === now || dateErr() || docDateErr()) return;
    sent.current = now;
    save();
  });

  const fields = (
    <>
      {/* Поставщик и накладная — одним рядом, под ними дата приёмки и комментарий (замечание 553). */}
      <PanelSection title={tr("receipt.head_title")}>
        {/* Список ui-kit с поиском, а не системный (замечание 16 к b1.3). */}
        <div className="uk-sp__with-act">
        <PanelRow label={tr("common.supplier")}>
          {() => <PickList label={tr("common.supplier")} value={supplier} search options={[["", tr("receipt.none_selected")], ...suppliers.map((s): [string, string] => [s.id, s.name])]} onChange={setSupplier} />}
        </PanelRow>
        {canCreateSupplier && (
          <Button variant="text" onClick={() => setNewSupplier(true)}>
            {tr("common.new_supplier_plus")}
          </Button>
        )}
        </div>
        <PanelRow label={tr("receipt.invoice_no")}>
          {(id) => <CountedInput id={id} maxLength={40} placeholder={tr("receipt.as_in_invoice")} value={docNo} onChange={setDocNo} />}
        </PanelRow>
        <PanelRow label={tr("receipt.invoice_date")} error={errs.docDate} hint={lateInvoice} check={docDateErr}>
          {(id) => (
            <DateField
              id={id}
              value={docDate}
              onChange={(v) => {
                setDocDate(v);
                clear("docDate");
              }}
            />
          )}
        </PanelRow>
        <PanelRow label={tr("receipt.receipt_date")} required error={errs.date} check={dateErr}>
          {(id) => (
            <DateField
              id={id}
              max={today}
              value={date}
              onChange={(v) => {
                setDate(v);
                clear("date");
              }}
            />
          )}
        </PanelRow>
        <PanelRow label={tr("common.comment")}>
          {(id) => <CountedInput id={id} maxLength={500} value={comment} onChange={setComment} />}
        </PanelRow>
      </PanelSection>
      {askOld && d && (
        <ConfirmDialog
          title={tr("common.are_you_sure")}
          text={tr("receipt.old_date", { d: dmy(d) })}
          okLabel={tr("receipt.date_correct")}
          danger={false}
          pin={false}
          onConfirm={async () => {
            setAskOld(false);
            oldChecked.current = true;
            save();
          }}
          onClose={() => {
            setAskOld(false);
            // Нажали «Отмена» — прежняя дата, а не неподтверждённая.
            if (live) setDate(dmy(head.doc_date));
          }}
        />
      )}
      {newSupplier && (
        <SupplierPanel
          inWindow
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
    </>
  );
  if (live) return <PanelFields label={tr("receipt.head_title")}>{fields}</PanelFields>;
  return (
    <FormPanel
      doc
      place="inline"
      title={title}
      subtitle={tr("receipt.head_title")}
      onClose={onClose ?? (() => undefined)}
      dirty={dirty}
      primary={{ label: tr("kit.save"), onClick: save }}
    >
      {fields}
    </FormPanel>
  );
}
