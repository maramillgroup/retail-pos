import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { shareOnPhone } from "@retail/ui-kit";
import { tr } from "../i18n";
import { Btn, Sheet } from "./parts";

/** Чек готов сразу: надпись — только когда файл готовится дольше, мс. */
const BUSY_AFTER = 400;

/**
 * Документ на десятки страниц готовится несколько секунд — «Файл готовится…». «Файл готов» (ADR-0134): телефон открывает
 * своё меню «Поделиться» только сразу после нажатия; файл готовился дольше — меню открывает вторая кнопка; обычно этого окна не видно.
 */
export function ShareReady() {
  const [file, setFile] = useState<{ name: string; open: () => Promise<boolean>; done: (sent: boolean) => void } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let timer = 0;
    shareOnPhone(
      (name, open) => new Promise((done) => setFile({ name, open, done })),
      (on) => {
        window.clearTimeout(timer);
        if (on) timer = window.setTimeout(() => setBusy(true), BUSY_AFTER);
        else setBusy(false);
      },
    );
    return () => {
      window.clearTimeout(timer);
      shareOnPhone(null);
    };
  }, []);
  if (busy)
    return createPortal(
      <div className="m-veil">
        <div className="m-sheet" role="status">
          <div className="m-sheet__h">
            <h2>{tr("m.file_making")}</h2>
          </div>
        </div>
      </div>,
      document.body,
    );
  if (!file) return null;
  const close = (sent: boolean) => {
    setFile(null);
    file.done(sent);
  };
  return (
    <Sheet title={tr("m.file_ready")} sub={file.name} onClose={() => close(false)}>
      <p className="m-note">{tr("m.file_ready_text")}</p>
      <Btn kind="main" onClick={() => void file.open().then(close)}>{tr("kit.share")}</Btn>
    </Sheet>
  );
}
