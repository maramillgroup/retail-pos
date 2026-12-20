import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { ReceiptScreen } from "./ReceiptScreen";
import { Receipts } from "./Receipts";

/**
 * Раздел «Продажи» (макет Trade): «Чеки»; «Акции», «Клиенты», «Заказы онлайн», «Каналы» — «скоро» (В3, этап 2).
 * Адрес чека — `#/sales/checks/<id>`.
 */
export function SalesSection({ session, hash, permissions, onLock }: { session: string; hash: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const id = /^#\/sales\/checks\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const tabs: SectionTab[] = [
    { key: "checks", label: "Чеки", href: "#/sales" },
    { key: "promos", label: "Акции" },
    { key: "customers", label: "Клиенты" },
    { key: "orders", label: "Заказы онлайн" },
    { key: "channels", label: "Каналы" },
  ];
  useCrumbs([{ label: "Продажи" }, { label: "Чеки" }], !id);
  if (!permissions.includes("sales.receipts.view")) return <EmptyState text="Нет права «Продажи: список и карточка чеков». Обратитесь к владельцу" />;
  if (id) return <ReceiptScreen key={id} session={session} id={id} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label="Разделы продаж" tabs={tabs} current="checks" />
      <Receipts session={session} onLock={onLock} />
    </section>
  );
}
