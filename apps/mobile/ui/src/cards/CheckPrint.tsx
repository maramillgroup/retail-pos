import { dmy, formatDateTime, todayIso } from "@retail/ui-kit";
import type { CheckView } from "@desktop/api/client";
import { CheckTape } from "@desktop/modules/pos/CheckTape";
import { useReceiptLook } from "@desktop/modules/pos/receiptLook";
import { PrintExport } from "@desktop/modules/print/PrintExport";
import { receiptNo } from "@desktop/modules/sales/Receipts";
import { useEnv } from "../app/env";
import { tr } from "../i18n";

/** Печать чека и его копии на чековом принтере, в файл или через «Поделиться». */
export function CheckPrint({ check, onClose, onPrinted }: { check: CheckView; onClose: () => void; onPrinted: () => void }) {
  const env = useEnv();
  const [look] = useReceiptLook(env.session);
  const title = `${check.kind === "return" ? tr("common.return") : tr("kit.check")} ${receiptNo(check.kind, check.number)}`;
  const file = `${title} ${dmy(todayIso())}`;
  const tape = (copy: boolean) => <CheckTape check={check} store={env.me.store_name} look={look} copy={copy} fiscal={check.fiscal_number ?? ""} />;
  return (
    <PrintExport
      session={env.session}
      storeName={env.me.store_name}
      title={title}
      subtitle={formatDateTime(check.at)}
      forms={[
        { key: "check", title: tr("kit.check"), desc: tr("print.check_desc"), fileName: file, tape: tape(false) },
        { key: "copy", title: tr("print.check_copy"), desc: tr("print.check_copy_desc"), fileName: `${file} ${tr("print.copy_word")}`, tape: tape(true) },
      ]}
      onError={env.toast}
      onPrinted={onPrinted}
      onClose={onClose}
    />
  );
}
