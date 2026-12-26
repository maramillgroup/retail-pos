import { formatDateTime } from "@retail/ui-kit";
import type { HistoryEntry } from "@desktop/api/client";
import { ACTION_TEXT, CONFIRM_TEXT, historyNote } from "@desktop/modules/stock/receipt/ReceiptDoc";
import type { RowView } from "../ui/Row";

/** Запись истории документа строкой: что сделано, когда, кем и чем подтверждено. */
export function historyRow(h: HistoryEntry): RowView {
  const parts = [formatDateTime(h.at), h.author, CONFIRM_TEXT[h.confirmed_by], historyNote(h)];
  return { title: ACTION_TEXT[h.action] ?? h.action, sub: parts.filter((t) => t && t !== "—").join(" · ") };
}
