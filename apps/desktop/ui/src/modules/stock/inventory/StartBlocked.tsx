import { useEffect, useState } from "react";
import { Button, Dialog } from "@retail/ui-kit";
import { api, type InventoryBlock } from "../../../api/client";
import { noText } from "../../../app/docNumber";
import { tr } from "../../../i18n";
import { stockHref } from "../kinds";

/** Что мешает начать счёт. Не удалось узнать — считаем, что ничего: сервер проверит при начале. */
export function useStartBlock(session: string, kind: string, except?: string, enabled = true): InventoryBlock | null {
  const [block, setBlock] = useState<InventoryBlock | null>(null);
  useEffect(() => {
    setBlock(null);
    if (!enabled) return;
    let live = true;
    api
      .inventoryBlock(session, kind, except)
      .then((b) => live && setBlock(b))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session, kind, except, enabled]);
  return block;
}

/** Кнопка перехода к незаконченной инвентаризации. */
export function OpenRunning({ block }: { block: InventoryBlock }) {
  const { document: doc } = block;
  if (!doc) return null;
  return (
    <Button
      variant="primary"
      onClick={() => {
        window.location.hash = stockHref("inventory", doc.id);
      }}
    >
      {tr("inventory.open_running", { n: noText(doc.number) })}
    </Button>
  );
}

/** «Начать счёт» сейчас нельзя — до бейджа и PIN-кода, со ссылкой на незаконченную (замечание 480). */
export function StartBlocked({ block, onClose, title = tr("inventory.start_blocked") }: { block: InventoryBlock; onClose: () => void; title?: string }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <span>{block.message}</span>
      <div className="uk-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          {tr("kit.close")}
        </Button>
        <OpenRunning block={block} />
      </div>
    </Dialog>
  );
}
