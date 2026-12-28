import { useCallback, useState, type ReactNode } from "react";
import { BadgeCameraContext, sendBadge } from "@retail/ui-kit";
import { tr } from "../i18n";
import { CodeScanner } from "./CodeScanner";

/** Камера для бейджа поверх любого окна подтверждения (замечание 1113): код получает это окно. */
export function BadgeCamera({ children }: { children: ReactNode }) {
  const [on, setOn] = useState(false);
  const open = useCallback(() => setOn(true), []);
  const close = useCallback(() => setOn(false), []);
  return (
    <BadgeCameraContext.Provider value={open}>
      {children}
      {on && (
        <div className="m-over">
          <CodeScanner
            title={tr("app.scan_your_badge")}
            onCode={(code) => {
              close();
              sendBadge(code);
            }}
            onClose={close}
          />
        </div>
      )}
    </BadgeCameraContext.Provider>
  );
}
