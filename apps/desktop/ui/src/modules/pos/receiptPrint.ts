import { printPage } from "@retail/ui-kit";
import { prefs } from "../../app/prefs";
import { tr } from "../../i18n";

/**
 * Чек и «Печать копии» — без окна, сразу на чековый принтер, выбранный один раз в «Настройки › Печать» (ADR-0044 п. 3,
 * замечание 329). Принтер не выбран или не отвечает — текст ошибки для «Повторить»; продажа не теряется. В браузере —
 * окно печати.
 */
export async function printReceipt(done: () => void): Promise<string | null> {
  const printer = prefs.receiptPrinter();
  const tape = prefs.receiptTape();
  const inApp = Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
  if (inApp && !printer) {
    done();
    return tr("pos.check_printer_missing");
  }
  try {
    await printPage(done, { widthMm: tape, heightMm: 200, marginsMm: [0, 0, 0, 0] }, printer);
    return null;
  } catch (e) {
    return tr("pos.check_printer_error", { printer: printer ?? "", e: e instanceof Error ? e.message : String(e) });
  }
}
