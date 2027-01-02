import { useEffect, useRef, useState } from "react";
import { ConfirmDialog, CountedInput, DateField, dateError, dmy, FormPanel, PanelFields, PanelRow, PanelSection, parseDmy, scrollToFirstError, todayIso } from "@retail/ui-kit";
import { tr } from "../../i18n";

export interface DocHead {
  doc_date: string;
  comment: string;
}

/**
 * Дата и комментарий списания и переоценки (замечания 244, 411). «Изменить» открывает поля на месте шапки документа;
 * в новом документе (`live`) они открыты сразу и сохраняются сами (ADR-0088). Поставщика и накладной у этих документов нет, причина — у строки (ADR-0037 п. 3).
 */
export function DocHeadPanel({ title, head, live = false, onSave, onClose }: { title: string; head: DocHead; live?: boolean; onSave: (h: DocHead) => void; onClose?: () => void }) {
  const [date, setDate] = useState(dmy(head.doc_date));
  const [comment, setComment] = useState(head.comment);
  const [err, setErr] = useState<string | null>(null);
  const [askOld, setAskOld] = useState(false);
  const oldChecked = useRef(false);

  // Те же правила, что у даты прихода: не в будущем; старше года — «Точно?».
  const today = todayIso();
  const d = parseDmy(date);
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const dateErr = (): string | null => {
    if (!date.trim()) return tr("stock.enter_doc_date");
    if (!d) return dateError(date) ?? tr("receipt.enter_date_format");
    return d > today ? tr("stock.doc_date_future") : null;
  };

  const save = () => {
    const e = dateErr();
    setErr(e);
    if (e || !d) return scrollToFirstError();
    if (d < yearAgo && !oldChecked.current) return setAskOld(true);
    oldChecked.current = false;
    onSave({ doc_date: d, comment: comment.trim() });
  };

  // Новый документ: верные значения уходят в документ сразу; с ошибкой — ждут исправления.
  const sent = useRef({ date, comment });
  useEffect(() => {
    if (!live || (sent.current.date === date && sent.current.comment === comment) || dateErr()) return;
    sent.current = { date, comment };
    save();
  });

  const fields = (
    <>
      <PanelSection title={tr("stock.head_short")}>
        <PanelRow label={tr("stock.doc_date")} required error={err} check={dateErr}>
          {(id) => (
            <DateField
              id={id}
              max={today}
              value={date}
              onChange={(v) => {
                setDate(v);
                setErr(null);
              }}
            />
          )}
        </PanelRow>
        <PanelRow label={tr("common.comment")}>{(id) => <CountedInput id={id} maxLength={500} value={comment} onChange={setComment} />}</PanelRow>
      </PanelSection>
      {askOld && d && (
        <ConfirmDialog
          title={tr("common.are_you_sure")}
          text={tr("stock.doc_date_old", { d: dmy(d) })}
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
    </>
  );
  if (live) return <PanelFields label={tr("stock.head_short")}>{fields}</PanelFields>;
  return (
    <FormPanel doc place="inline" title={title} subtitle={tr("stock.head_short")} onClose={onClose ?? (() => undefined)} dirty={date !== dmy(head.doc_date) || comment !== head.comment} primary={{ label: tr("kit.save"), onClick: save }}>
      {fields}
    </FormPanel>
  );
}
