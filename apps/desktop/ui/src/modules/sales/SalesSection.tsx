import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import type { Me } from "../../api/client";
import { useCrumbs } from "../../app/crumbs";
import { History } from "../history/History";
import { historyTab } from "../history/model";
import { CustomerScreen } from "./CustomerScreen";
import { Customers } from "./Customers";
import { ReceiptScreen } from "./ReceiptScreen";
import { Receipts } from "./Receipts";
import { OrderScreen } from "./orders/OrderScreen";
import { Orders } from "./orders/Orders";
import { PromoScreen } from "./promos/PromoScreen";
import { Promos } from "./promos/Promos";
import { tr } from "../../i18n";

/**
 * Раздел «Продажи» (макеты Trade, Promos): «Чеки», «Акции» (ADR-0065), «Покупатели» (ADR-0066), «Заказы онлайн»
 * (ADR-0072); «Каналы» — «скоро» (этап 2). Адреса — `#/sales/checks/<id>`, `#/sales/promos[/<id>]`, `#/sales/customers[/<id>]`,
 * `#/sales/orders[/<id>]`.
 * Без права на чеки раздел открывается на первой доступной вкладке.
 */
export function SalesSection({ session, me, hash, onLock }: { session: string; me: Me; hash: string; onLock: (reason: string | null) => void }) {
  const can = (code: string) => me.permissions.includes(code);
  const [, asked, id = null] = /^#\/sales\/(checks|promos|customers|orders|history)(?:\/([0-9a-f-]{36}))?/.exec(hash) ?? [];
  const customers = can("sales.customers.view");
  const open: SectionTab[] = [
    ...(can("sales.receipts.view") ? [{ key: "checks", label: tr("sales.checks"), href: "#/sales" }] : []),
    ...(can("sales.promos.manage") ? [{ key: "promos", label: tr("sales.promos"), href: "#/sales/promos" }] : []),
    ...(customers ? [{ key: "customers", label: tr("common.customers"), href: "#/sales/customers" }] : []),
    ...(can("sales.orders.manage") ? [{ key: "orders", label: tr("sales.online_orders"), href: "#/sales/orders" }] : []),
  ];
  if (open.length) open.push(historyTab("sales"));
  const tab = open.find((t) => t.key === asked) ?? open[0];
  // Карточка — только своей вкладки: чужой адрес без права открывает доступный список.
  const card = tab?.key === asked ? id : null;
  useCrumbs([{ label: tr("common.sales") }, { label: tab?.label ?? tr("sales.checks") }], !card);
  if (!tab) return <EmptyState text={tr("sales.no_right_receipts")} />;
  const env = { session, me, onLock };
  const storeName = me.store_name;
  if (card && tab.key === "promos") return <PromoScreen key={card} env={env} id={card} />;
  if (card && tab.key === "customers") return <CustomerScreen key={card} session={session} storeName={storeName} id={card} permissions={me.permissions} onLock={onLock} />;
  if (card && tab.key === "orders") return <OrderScreen key={card} session={session} storeName={storeName} id={card} permissions={me.permissions} onLock={onLock} />;
  if (card && tab.key === "checks") return <ReceiptScreen key={card} session={session} storeName={storeName} id={card} permissions={me.permissions} onLock={onLock} />;
  const tabs: SectionTab[] = [...open.slice(0, -1), { key: "channels", label: tr("sales.channels") }, ...open.slice(-1)];
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("sales.sales_sections")} tabs={tabs} current={tab.key} />
      {tab.key === "history" ? (
        <History session={session} part="sales" title={tr("common.sales")} storeName={storeName} onLock={onLock} />
      ) : tab.key === "promos" ? (
        <Promos env={env} />
      ) : tab.key === "customers" ? (
        <Customers session={session} storeName={storeName} canSettings={can("settings.company")} onLock={onLock} />
      ) : tab.key === "orders" ? (
        <Orders session={session} storeName={storeName} onLock={onLock} />
      ) : (
        <Receipts session={session} storeName={storeName} profit={can("money.profit.view")} onLock={onLock} />
      )}
    </section>
  );
}
