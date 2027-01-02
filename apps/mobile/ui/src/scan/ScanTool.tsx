import { useCallback, useRef, useState, type ReactNode } from "react";
import { sendScan, useScanTarget } from "@retail/ui-kit";
import { tr } from "../i18n";
import { Btn, IconBtn } from "../ui/parts";
import { CodeScanner } from "./CodeScanner";

/**
 * Экран ждёт код сканера — телефон даёт ему камеру: значок в шапке и сканер поверх. Экран открыл окно и код больше не
 * ждёт — камера закрывается.
 */
export function useScanTool(title: string): { button: ReactNode; view: ReactNode; open: () => void } {
  const target = useScanTarget();
  const [camera, setCamera] = useState<number | null>(null);
  const close = () => setCamera(null);
  const ready = useRef(target);
  ready.current = target;
  const open = useCallback(() => ready.current && setCamera(ready.current.id), []);
  return {
    button: target && <IconBtn icon="barcode" label={tr("m.scan")} onClick={open} />,
    open,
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
