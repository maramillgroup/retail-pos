import { useEffect } from "react";
import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import type { Me } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { setHashQuietly } from "../../app/nav";
import { tr } from "../../i18n";
import { History } from "../history/History";
import { historyTab } from "../history/model";
import { CustomerScreen } from "../sales/CustomerScreen";
import { Customers } from "../sales/Customers";
import { KINDS } from "../stock/kinds";
import { Suppliers } from "../stock/suppliers/Suppliers";
import { PARTNERS_HASH, partnersHref } from "./links";

/** Вкладки раздела по правам — те же на телефоне и в общем поиске. */
export function partnersTabs({ permissions }: Pick<Me, "permissions">): (SectionTab & { href: string })[] {
  const any = (...codes: string[]) => codes.some((c) => permissions.includes(c));
  const tabs = [
    ...(any("sales.customers.view") ? [{ key: "customers", label: tr("common.customers"), href: partnersHref("customers") }] : []),
    // Поставщики — и тем, кто принимает товар, и тем, кто их ведёт (ADR-0081).
    ...(any(KINDS.receipts.draft, KINDS.receipts.post, "stock.suppliers.manage") ? [{ key: "suppliers", label: tr("common.suppliers"), href: partnersHref("suppliers") }] : []),
  ];
  return tabs.length ? [...tabs, historyTab("partners")] : tabs;
}

/**
 * Раздел «Контрагенты» (ADR-0143): «Покупатели» (ADR-0066), «Поставщики» (ADR-0016), «История». Адреса —
 * `#/partners/customers[/<id>]`, `#/partners/suppliers[?id=<id>]`, `#/partners/history`.
 */
export function PartnersSection({ session, me, hash, onLock }: { session: string; me: Me; hash: string; onLock: (reason: string | null) => void }) {
  const [, asked, id = null] = /^#\/partners\/(customers|suppliers|history)(?:\/([0-9a-f-]{36}))?/.exec(hash) ?? [];
  const tabs = partnersTabs(me);
  const tab = tabs.find((t) => t.key === asked) ?? tabs[0];
  const card = tab?.key === "customers" && asked === "customers" ? id : null;
  // Адрес называет открытую вкладку: по нему «История» записывает, что напечатали.
  const own = tab && tab.key !== asked ? tab.href : null;
  useEffect(() => {
    if (own) setHashQuietly(own);
  }, [own]);
  useCrumbs([{ label: tr("common.partners"), href: PARTNERS_HASH }, ...(tab ? [{ label: tab.label }] : [])], !card);
  if (!tab) return <EmptyState text={tr("common.closed_for_role")} />;
  const storeName = me.store_name;
  if (card) return <CustomerScreen key={card} session={session} storeName={storeName} id={card} permissions={me.permissions} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("partners.sections")} tabs={tabs} current={tab.key} />
      {tab.key === "history" ? (
        <History session={session} part="partners" title={tr("common.partners")} storeName={storeName} onLock={onLock} />
      ) : tab.key === "customers" ? (
        <Customers session={session} storeName={storeName} canSettings={me.permissions.includes("settings.company")} onLock={onLock} />
      ) : (
        <Suppliers env={{ session, me, onLock }} />
      )}
    </section>
  );
}
