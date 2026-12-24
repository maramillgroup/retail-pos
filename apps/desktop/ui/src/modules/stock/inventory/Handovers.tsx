import { DocSection } from "@retail/ui-kit";
import type { InventoryView } from "../../../api/client";
import { tr } from "../../../i18n";
import type { Units } from "../kinds";
import { turnText } from "./text";

/** «Смена сотрудника» (вопросы 119 и 124, ADR-0060): кто с какого по какое время считал место, которое освободили. */
export function Handovers({ doc, units }: { doc: InventoryView; units: Units }) {
  if (doc.handovers.length === 0) return null;
  return (
    <DocSection title={tr("inventory.handover")} label={tr("inventory.handover")}>
      <ul className="uk-inv-list">
        {doc.handovers.flatMap((h) => [
          ...h.turns.map((t) => (
            <li key={`${h.location_id}-${t.from}`}>
              <b>{h.code}</b> · {turnText(units, t)}
            </li>
          )),
          ...(doc.status === "counting" && h.turns.every((t) => t.released)
            ? [
                <li key={`${h.location_id}-next`}>
                  <b>{h.code}</b> · {tr("inventory.turn_waiting")}
                </li>,
              ]
            : []),
        ])}
      </ul>
    </DocSection>
  );
}
