import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import type { Me } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { ReceiptScreen } from "./ReceiptScreen";
import { Receipts } from "./Receipts";
import { PromoScreen } from "./promos/PromoScreen";
import { Promos } from "./promos/Promos";
import { tr } from "../../i18n";

/**
 * Раздел «Продажи» (макеты Trade, Promos): «Чеки», «Акции»; «Покупатели», «Заказы онлайн», «Каналы» — «скоро» (В3, этап 2).
 * Адреса — `#/sales/checks/<id>`, `#/sales/promos`, `#/sales/promos/<id>`.
 */
export function SalesSection({ session, me, hash, onLock }: { session: string; me: Me; hash: string; onLock: (reason: string | null) => void }) {
  const can = (code: string) => me.permissions.includes(code);
  const checks = can("sales.receipts.view");
  const promos = can("sales.promos.manage");
  const id = /^#\/sales\/(?:checks|promos)\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  // Нет права на чеки — раздел открывается на акциях.
  const tab = hash.startsWith("#/sales/promos") || (!checks && promos) ? "promos" : "checks";
  const tabs: SectionTab[] = [
    ...(checks ? [{ key: "checks", label: tr("sales.checks"), href: "#/sales" }] : []),
    ...(promos ? [{ key: "promos", label: tr("sales.promos"), href: "#/sales/promos" }] : []),
    { key: "customers", label: tr("common.customers") },
    { key: "orders", label: tr("sales.online_orders") },
    { key: "channels", label: tr("sales.channels") },
  ];
  useCrumbs([{ label: tr("common.sales") }, { label: tab === "promos" ? tr("sales.promos") : tr("sales.checks") }], !id);
  const env = { session, me, onLock };
  if (tab === "promos" ? !promos : !checks) return <EmptyState text={tab === "promos" ? tr("promos.no_right") : tr("sales.no_right_receipts")} />;
  if (id && tab === "promos") return <PromoScreen key={id} env={env} id={id} />;
  if (id) return <ReceiptScreen key={id} session={session} storeName={me.store_name} id={id} canReturn={can("pos.sell") && can("pos.return")} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("sales.sales_sections")} tabs={tabs} current={tab} />
      {tab === "promos" ? <Promos env={env} /> : <Receipts session={session} storeName={me.store_name} profit={can("money.profit.view")} onLock={onLock} />}
    </section>
  );
}
