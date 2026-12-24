import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { CustomerScreen } from "./CustomerScreen";
import { Customers } from "./Customers";
import { ReceiptScreen } from "./ReceiptScreen";
import { Receipts } from "./Receipts";
import { tr } from "../../i18n";

/**
 * Раздел «Продажи» (макет Trade): «Чеки», «Покупатели» (ADR-0066); «Акции», «Заказы онлайн», «Каналы» — «скоро» (В3,
 * этап 2). Адрес чека — `#/sales/checks/<id>`, покупателя — `#/sales/customers/<id>`. Без права на чеки раздел
 * открывается на покупателях.
 */
export function SalesSection({ session, storeName, hash, permissions, onLock }: { session: string; storeName: string; hash: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const id = /^#\/sales\/checks\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const customer = /^#\/sales\/customers\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const checks = permissions.includes("sales.receipts.view");
  const customers = permissions.includes("sales.customers.view");
  const current = customers && (!checks || hash.startsWith("#/sales/customers")) ? "customers" : "checks";
  const tabs: SectionTab[] = [
    ...(checks ? [{ key: "checks", label: tr("sales.checks"), href: "#/sales" }] : []),
    { key: "promos", label: tr("sales.promos") },
    ...(customers ? [{ key: "customers", label: tr("common.customers"), href: "#/sales/customers" }] : []),
    { key: "orders", label: tr("sales.online_orders") },
    { key: "channels", label: tr("sales.channels") },
  ];
  useCrumbs([{ label: tr("common.sales") }, { label: current === "customers" ? tr("common.customers") : tr("sales.checks") }], !id && !customer);
  if (customer && customers) return <CustomerScreen key={customer} session={session} storeName={storeName} id={customer} permissions={permissions} onLock={onLock} />;
  if (!checks && !customers) return <EmptyState text={tr("sales.no_right_receipts")} />;
  if (id && checks) return <ReceiptScreen key={id} session={session} storeName={storeName} id={id} canReturn={permissions.includes("pos.sell") && permissions.includes("pos.return")} customers={customers} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("sales.sales_sections")} tabs={tabs} current={current} />
      {current === "customers" ? (
        <Customers session={session} storeName={storeName} canSettings={permissions.includes("settings.company")} onLock={onLock} />
      ) : (
        <Receipts session={session} storeName={storeName} profit={permissions.includes("money.profit.view")} onLock={onLock} />
      )}
    </section>
  );
}
