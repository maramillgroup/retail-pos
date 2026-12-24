import { useState } from "react";
import { Banner, Button, ChoiceTile, Dialog } from "@retail/ui-kit";
import { api } from "../../../api/client";
import { tr } from "../../../i18n";
import { stockHref } from "../kinds";
import type { StockEnv } from "../env";
import { NoPlaces, useNoPlaces } from "./NoPlaces";
import { OpenRunning, useStartBlock } from "./StartBlocked";
import { StartConfirm } from "./StartConfirm";

/** «Новая инвентаризация» (макет Inventory): вид и «Начать счёт» — с бейджем или PIN-кодом. */
export function NewInventory({ env, onClose }: { env: StockEnv; onClose: () => void }) {
  const { session } = env;
  const noPlaces = useNoPlaces(session);
  const [kind, setKind] = useState<"partial" | "full">("partial");
  const [confirm, setConfirm] = useState(false);
  const block = useStartBlock(session, kind);
  if (noPlaces) return <NoPlaces env={env} onClose={onClose} />;
  if (confirm)
    return (
      <StartConfirm
        full={kind === "full"}
        owner={env.me.is_owner}
        start={async (force, by) => {
          const d = await api.startInventory(session, { kind, force, confirmation: by });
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
      {block && <Banner kind="error">{block.message}</Banner>}
      {kind === "full" && !block && (
        <Banner kind="warn">
          <strong>{tr("inventory.sales_stop_strong")}</strong> {tr("inventory.sales_stop_note")}
        </Banner>
      )}
      <div className="uk-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          {tr("kit.cancel")}
        </Button>
        {block ? (
          <OpenRunning block={block} />
        ) : (
          <Button variant="primary" onClick={() => setConfirm(true)}>
            {tr("inventory.start")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
