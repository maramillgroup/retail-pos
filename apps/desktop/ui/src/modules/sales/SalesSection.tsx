import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { ReceiptScreen } from "./ReceiptScreen";
import { Receipts } from "./Receipts";
import { tr } from "../../i18n";

/**
 * Раздел «Продажи» (макет Trade): «Чеки»; «Акции», «Клиенты», «Заказы онлайн», «Каналы» — «скоро» (В3, этап 2).
 * Адрес чека — `#/sales/checks/<id>`.
 */
export function SalesSection({ session, storeName, hash, permissions, onLock }: { session: string; storeName: string; hash: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const id = /^#\/sales\/checks\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const tabs: SectionTab[] = [
    { key: "checks", label: tr("sales.checks"), href: "#/sales" },
    { key: "promos", label: tr("sales.promos") },
    { key: "customers", label: tr("common.customers") },
    { key: "orders", label: tr("sales.online_orders") },
    { key: "channels", label: tr("sales.channels") },
  ];
  useCrumbs([{ label: tr("common.sales") }, { label: tr("sales.checks") }], !id);
  if (!permissions.includes("sales.receipts.view")) return <EmptyState text={tr("sales.no_right_receipts")} />;
  if (id) return <ReceiptScreen key={id} session={session} storeName={storeName} id={id} canReturn={permissions.includes("pos.sell") && permissions.includes("pos.return")} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("sales.sales_sections")} tabs={tabs} current="checks" />
      <Receipts session={session} storeName={storeName} profit={permissions.includes("money.profit.view")} onLock={onLock} />
    </section>
  );
}
