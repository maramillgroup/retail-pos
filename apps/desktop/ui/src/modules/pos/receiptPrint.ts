import { printPage } from "@retail/ui-kit";
import { prefs } from "../../app/prefs";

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
    return "Чековый принтер не выбран — выберите его в «Настройки › Печать»";
  }
  try {
    await printPage(done, { widthMm: tape, heightMm: 200, marginsMm: [0, 0, 0, 0] }, printer);
    return null;
  } catch (e) {
    return `Чековый принтер «${printer ?? ""}» не отвечает: ${e instanceof Error ? e.message : String(e)}`;
  }
}
