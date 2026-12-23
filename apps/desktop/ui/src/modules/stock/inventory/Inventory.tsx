import { useCallback, useEffect, useState } from "react";
import { PageLead, Segmented } from "@retail/ui-kit";
import { api } from "../../../api/client";
import { tr } from "../../../i18n";
import { can, type StockEnv } from "../env";
import { hashParam, stockHref } from "../kinds";
import { InventoryList } from "./InventoryList";
import { ReviewList } from "./ReviewList";

/**
 * «Склад › Инвентаризация» (макет Inventory, ADR-0052): список инвентаризаций и раздел «На проверке» со счётчиком —
 * его видит только тот, кто сверяет и проводит. Раздел — в адресе, чтобы отчёт и карточка товара вели прямо на него.
 */
type Tab = "list" | "reviews";

const tabOf = (hash: string): Tab => (hashParam(hash, "tab") === "reviews" ? "reviews" : "list");

export const REVIEWS_HREF = `${stockHref("inventory")}?tab=reviews`;

export function Inventory({ env }: { env: StockEnv }) {
  const { session } = env;
  const decides = can(env, "stock.inventory.post");
  const [tab, setTab] = useState<Tab>(() => tabOf(window.location.hash));
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    const onHash = () => setTab(tabOf(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const count = useCallback((n: number) => setOpen(n), []);
  // Счётчик виден и на вкладке списка.
  useEffect(() => {
    if (!decides) return;
    let live = true;
    api
      .inventoryReviews(session)
      .then((r) => live && setOpen(r.count))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session, decides]);

  return (
    <>
      <PageLead>{tr("inventory.lead")}</PageLead>
      {decides && (
        <Segmented<Tab>
          label={tr("inventory.section")}
          value={tab}
          options={[
            ["list", tr("inventory.many")],
            ["reviews", open ? `${tr("inventory.reviews")} · ${open}` : tr("inventory.reviews")],
          ]}
          onChange={(t) => {
            window.location.hash = t === "reviews" ? REVIEWS_HREF : stockHref("inventory");
          }}
          noDirty
        />
      )}
      {decides && tab === "reviews" ? <ReviewList env={env} onCount={count} /> : <InventoryList env={env} />}
    </>
  );
}
