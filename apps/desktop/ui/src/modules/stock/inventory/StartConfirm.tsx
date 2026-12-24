import { useState } from "react";
import { ConfirmDialog } from "@retail/ui-kit";
import { RequestError } from "../../../api/client";
import { tr } from "../../../i18n";
import { confirmation } from "./text";
import { ActionConfirm } from "../../../app/security";

/**
 * «Начать счёт» — с бейджем или PIN-кодом. Касса с открытой сменой без связи (ADR-0062): полную не начать, пока связь не
 * восстановят; владелец может начать под свою ответственность — вторым окном, с отметкой в документе.
 */
export function StartConfirm({ full, owner, start, onClose }: { full: boolean; owner: boolean; start: (force: boolean, by: ReturnType<typeof confirmation>) => Promise<void>; onClose: () => void }) {
  const [offline, setOffline] = useState<string | null>(null);
  if (offline)
    return (
      <ConfirmDialog
        key="force"
        title={tr("inventory.register_offline")}
        text={`${offline}. ${tr("inventory.force_text")}`}
        okLabel={tr("inventory.force")}
        onConfirm={(by) => start(true, confirmation(by))}
        onClose={onClose}
      />
    );
  return (
    <ActionConfirm group="inventory"
      key="start"
      variant="pin"
      title={tr(full ? "inventory.start_full" : "inventory.start_partial")}
      text={full ? tr("inventory.sales_stop") : undefined}
      okLabel={tr("inventory.start")}
      danger={false}
      onConfirm={async (by) => {
        try {
          await start(false, confirmation(by));
        } catch (e) {
          if (!(owner && e instanceof RequestError && e.code === "registers_offline")) throw e;
          setOffline(e.message);
        }
      }}
      onClose={onClose}
    />
  );
}
