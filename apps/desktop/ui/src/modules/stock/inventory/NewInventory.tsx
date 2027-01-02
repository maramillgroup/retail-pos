import { useState } from "react";
import { ActionRow, Banner, Button, ChoiceTile, Dialog, usePhone } from "@retail/ui-kit";
import { api, type Confirmation } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr } from "../../../i18n";
import { stockHref } from "../kinds";
import { errorText, type StockEnv } from "../env";
import { NoPlaces, useNoPlaces } from "./NoPlaces";
import { OpenRunning, useStartBlock } from "./StartBlocked";
import { ForceStart, registersOffline } from "./StartConfirm";
import { useStopSales } from "./useStopSales";

/** «Новая инвентаризация» (макет Inventory): вид и «Начать счёт» — сразу, без второго окна (замечание 1352). */
export function NewInventory({ env, onClose }: { env: StockEnv; onClose: () => void }) {
  const { session } = env;
  const phone = usePhone();
  const noPlaces = useNoPlaces(session);
  const [kind, setKind] = useState<"partial" | "full">("partial");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState<string | null>(null);
  // Телефон начинает с одного нажатия и заранее вид не знает: что мешает, спрашивает после отказа.
  const block = useStartBlock(session, kind, undefined, !phone || error !== null);
  const stops = useStopSales(session);
  if (noPlaces) return <NoPlaces env={env} onClose={onClose} />;
  const start = async (force: boolean, confirmation: Confirmation | null, which = kind) => {
    const d = await api.startInventory(session, { kind: which, force, confirmation });
    window.location.hash = stockHref("inventory", d.id);
  };
  if (offline) return <ForceStart message={offline} start={(by) => start(true, by)} onClose={() => setOffline(null)} />;
  const begin = async (which = kind) => {
    setKind(which);
    setBusy(true);
    setError(null);
    try {
      await start(false, null, which);
    } catch (e) {
      if (registersOffline(e, env.me.is_owner)) setOffline(e.message);
      else setError(errorText(env, e, tr("inventory.start_blocked")));
    }
    setBusy(false);
  };
  if (phone)
    return (
      <phone.Sheet title={tr("inventory.new")} onClose={onClose}>
        <div className="uk-inv-new">
          {(["partial", "full"] as const).map((k) => (
            <ActionRow key={k} icon={k === "full" ? "stock" : "barcode"} disabled={busy} onClick={() => void begin(k)}>
              <span>
                <b>{tr(k === "full" ? "inventory.full" : "inventory.partial")}</b>
                <small>{tr(k === "partial" ? "inventory.partial_hint" : stops ? "inventory.full_hint" : "inventory.full_hint_sell")}</small>
              </span>
            </ActionRow>
          ))}
          {error && <Banner kind="error">{error}</Banner>}
          {error && block?.document && (
            <ActionRow icon="forward" onClick={() => (window.location.hash = stockHref("inventory", block.document?.id))}>
              {tr("inventory.open_running", { n: noText(block.document.number) })}
            </ActionRow>
          )}
        </div>
      </phone.Sheet>
    );
  return (
    <Dialog title={tr("inventory.new")} onClose={onClose}>
      <div className="uk-inv-kinds" role="radiogroup" aria-label={tr("inventory.kind")}>
        <ChoiceTile title={tr("inventory.partial")} desc={tr("inventory.partial_hint")} selected={kind === "partial"} onClick={() => setKind("partial")} />
        <ChoiceTile title={tr("inventory.full")} desc={tr(stops ? "inventory.full_hint" : "inventory.full_hint_sell")} selected={kind === "full"} onClick={() => setKind("full")} />
      </div>
      {(block || error) && <Banner kind="error">{block?.message ?? error}</Banner>}
      {kind === "full" && stops && !block && (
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
          <Button variant="primary" disabled={busy} onClick={() => void begin()}>
            {tr("inventory.start")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
