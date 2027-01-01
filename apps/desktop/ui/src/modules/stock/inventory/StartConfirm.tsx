import { useState } from "react";
import { ConfirmDialog } from "@retail/ui-kit";
import { RequestError } from "../../../api/client";
import { tr } from "../../../i18n";
import { confirmation } from "./text";

/** Касса с открытой сменой без связи (ADR-0062): полную не начать, пока связь не восстановят, но владелец — может. */
export const registersOffline = (e: unknown, owner: boolean): e is RequestError => owner && e instanceof RequestError && e.code === "registers_offline";

/** Владелец начинает или проводит под свою ответственность — окном с PIN-кодом и отметкой в документе. */
export function ForceStart({ message, start, onClose, text = tr("inventory.force_text"), ok = tr("inventory.force") }: { text?: string; ok?: string; message: string; start: (by: ReturnType<typeof confirmation>) => Promise<void>; onClose: () => void }) {
  return (
    <ConfirmDialog
      key="force"
      title={tr("inventory.register_offline")}
      text={`${message}. ${text}`}
      okLabel={ok}
      onConfirm={(by) => start(confirmation(by))}
      onClose={onClose}
    />
  );
}

/** «Начать счёт» в черновике — без PIN-кода: остатки ещё не меняются (ADR-0119). */
export function StartConfirm({ full, stops, owner, start, onClose }: { full: boolean; stops: boolean; owner: boolean; start: (force: boolean, by: ReturnType<typeof confirmation>) => Promise<void>; onClose: () => void }) {
  const [offline, setOffline] = useState<string | null>(null);
  if (offline) return <ForceStart message={offline} start={(by) => start(true, by)} onClose={onClose} />;
  return (
    <ConfirmDialog
      key="start"
      pin={false}
      title={tr(full ? "inventory.start_full" : "inventory.start_partial")}
      text={full ? tr(stops ? "inventory.sales_stop" : "inventory.sales_go") : undefined}
      okLabel={tr("inventory.start")}
      danger={false}
      onConfirm={async (by) => {
        try {
          await start(false, confirmation(by));
        } catch (e) {
          if (!registersOffline(e, owner)) throw e;
          setOffline(e.message);
        }
      }}
      onClose={onClose}
    />
  );
}
