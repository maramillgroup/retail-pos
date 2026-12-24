import { useEffect, useState } from "react";
import { Button, Dialog } from "@retail/ui-kit";
import { api } from "../../../api/client";
import { tr } from "../../../i18n";
import { can, type StockEnv } from "../env";
import { stockHref } from "../kinds";

/** В магазине нет ни одного места в работе. Не удалось узнать — считаем, что есть: сервер проверит при начале счёта. */
export function useNoPlaces(session: string, enabled = true): boolean {
  const [none, setNone] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api
      .locations(session)
      .then((zones) => live && setNone(zones.every((z) => z.locations.every((l) => l.disabled))))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session, enabled]);
  return none;
}

/** «Нет мест хранения» — до бейджа и PIN-кода, с переходом к созданию места (замечание 465). */
export function NoPlaces({ env, onClose }: { env: StockEnv; onClose: () => void }) {
  const creates = can(env, "stock.places.manage");
  return (
    <Dialog title={tr("inventory.no_places")} onClose={onClose}>
      <span>{tr(creates ? "inventory.no_places_create" : "inventory.no_places_ask")}</span>
      <div className="uk-dialog__actions">
        <Button variant="secondary" onClick={onClose}>
          {tr(creates ? "kit.cancel" : "kit.close")}
        </Button>
        {creates && (
          <Button
            variant="primary"
            onClick={() => {
              window.location.hash = `${stockHref("places")}?new=1`;
            }}
          >
            {tr("inventory.create_place")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
