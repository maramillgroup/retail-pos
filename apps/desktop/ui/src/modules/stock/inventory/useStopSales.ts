import { useEffect, useState } from "react";
import { api } from "../../../api/client";

/** Останавливает ли полная инвентаризация продажи (ADR-0147): от этого зависят только подписи, запрет проверяет сервер. */
export function useStopSales(session: string): boolean {
  const [stop, setStop] = useState(false);
  useEffect(() => {
    let live = true;
    api
      .inventorySettings(session)
      .then((s) => live && setStop(s.stop_sales))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session]);
  return stop;
}
