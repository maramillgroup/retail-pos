import { useEffect, useState } from "react";
import { shareOnPhone } from "@retail/ui-kit";
import { tr } from "../i18n";
import { Btn, Sheet } from "./parts";

/**
 * «Файл готов» (ADR-0131): телефон открывает своё меню «Поделиться» только сразу после нажатия. Файл готовился дольше —
 * меню открывает вторая кнопка; обычно этого окна не видно.
 */
export function ShareReady() {
  const [file, setFile] = useState<{ name: string; open: () => Promise<boolean>; done: (sent: boolean) => void } | null>(null);
  useEffect(() => {
    shareOnPhone((name, open) => new Promise((done) => setFile({ name, open, done })));
    return () => shareOnPhone(null);
  }, []);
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
