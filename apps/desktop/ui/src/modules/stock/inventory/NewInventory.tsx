import { useState } from "react";
import { Banner, Button, ChoiceTile, ConfirmDialog, Dialog } from "@retail/ui-kit";
import { api } from "../../../api/client";
import { tr } from "../../../i18n";
import { stockHref } from "../kinds";
import { confirmation } from "./text";

/** «Новая инвентаризация» (макет Inventory): вид и «Начать счёт» — с бейджем или PIN-кодом. */
export function NewInventory({ session, onClose }: { session: string; onClose: () => void }) {
  const [kind, setKind] = useState<"partial" | "full">("partial");
  const [confirm, setConfirm] = useState(false);
  if (confirm)
    return (
      <ConfirmDialog
        variant="pin"
        title={tr(kind === "full" ? "inventory.start_full" : "inventory.start_partial")}
        text={kind === "full" ? tr("inventory.sales_stop") : undefined}
        okLabel={tr("inventory.start")}
        danger={false}
        onConfirm={async (by) => {
          const d = await api.startInventory(session, { kind, confirmation: confirmation(by) });
          window.location.hash = stockHref("inventory", d.id);
        }}
        onClose={() => setConfirm(false)}
      />
    );
  return (
    <Dialog title={tr("inventory.new")} onClose={onClose}>
      <div className="uk-inv-kinds" role="radiogroup" aria-label={tr("inventory.kind")}>
        <ChoiceTile title={tr("inventory.partial")} desc={tr("inventory.partial_hint")} selected={kind === "partial"} onClick={() => setKind("partial")} />
        <ChoiceTile title={tr("inventory.full")} desc={tr("inventory.full_hint")} selected={kind === "full"} onClick={() => setKind("full")} />
      </div>
      {kind === "full" && (
        <Banner kind="warn">
          <strong>{tr("inventory.sales_stop_strong")}</strong> {tr("inventory.sales_stop_note")}
        </Banner>
      )}
      <div className="uk-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          {tr("kit.cancel")}
        </Button>
        <Button variant="primary" onClick={() => setConfirm(true)}>
          {tr("inventory.start")}
        </Button>
      </div>
    </Dialog>
  );
}
