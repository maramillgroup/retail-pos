import { PageLead } from "@retail/ui-kit";
import { tr } from "../../../i18n";
import type { StockEnv } from "../env";
import { InventoryList } from "./InventoryList";

/**
 * «Склад › Инвентаризация» (ADR-0052, ADR-0087): один список, как у других документов. Нерешённые расхождения частичной —
 * статусом «На проверке · N» в списке, решение по ним — в самой инвентаризации.
 */
export function Inventory({ env }: { env: StockEnv }) {
  return (
    <>
      <PageLead>{tr("inventory.lead")}</PageLead>
      <InventoryList env={env} />
    </>
  );
}
