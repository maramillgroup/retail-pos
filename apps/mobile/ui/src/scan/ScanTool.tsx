import { useState, type ReactNode } from "react";
import { sendScan, useScanTarget } from "@retail/ui-kit";
import { tr } from "../i18n";
import { Btn, IconBtn } from "../ui/parts";
import { CodeScanner } from "./CodeScanner";

/**
 * Экран ждёт код сканера — телефон даёт ему камеру: значок в шапке и сканер поверх. Экран открыл окно и код больше не
 * ждёт — камера закрывается.
 */
export function useScanTool(title: string): { button: ReactNode; view: ReactNode } {
  const target = useScanTarget();
  const [camera, setCamera] = useState<number | null>(null);
  const close = () => setCamera(null);
  return {
    button: target && <IconBtn icon="barcode" label={tr("m.scan")} onClick={() => setCamera(target.id)} />,
    view: target && camera === target.id && (
      <CodeScanner
        title={title}
        many
        hint={target.says ?? undefined}
        tray={
          <Btn kind="main" onClick={close}>
            {tr("m.scan_done")}
          </Btn>
        }
        onCode={(code) => void sendScan(code)}
        onClose={close}
      />
    ),
  };
}
