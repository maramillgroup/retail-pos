import { EmptyState, SectionTabs, type SectionTab } from "@retail/ui-kit";
import { useCrumbs } from "../../app/crumbs";
import { ShiftScreen } from "./ShiftScreen";
import { Shifts } from "./Shifts";
import { tr } from "../../i18n";

/**
 * Раздел «Деньги» (макет Shifts): «Касса» — смены; «Расходы», «Прибыль» — «скоро» (В5). Адрес смены —
 * `#/money/shifts/<id>` (сюда же ведёт уведомление «Смена закрыта с расхождением»).
 */
export function MoneySection({ session, storeName, hash, permissions, onLock }: { session: string; storeName: string; hash: string; permissions: string[]; onLock: (reason: string | null) => void }) {
  const id = /^#\/money\/shifts\/([0-9a-f-]{36})/.exec(hash)?.[1] ?? null;
  const tabs: SectionTab[] = [
    { key: "cash", label: tr("kit.till"), href: "#/money" },
    { key: "expenses", label: tr("money.expenses") },
    { key: "profit", label: tr("money.profit") },
  ];
  useCrumbs([{ label: tr("common.money") }, { label: tr("kit.till") }], !id);
  if (!permissions.includes("money.cash.view")) return <EmptyState text={tr("money.no_right_money")} />;
  if (id) return <ShiftScreen key={id} session={session} storeName={storeName} id={id} onLock={onLock} />;
  return (
    <section className="uk-scr-page">
      <SectionTabs label={tr("money.money_sections")} tabs={tabs} current="cash" />
      <Shifts session={session} storeName={storeName} profit={permissions.includes("money.profit.view")} onLock={onLock} />
    </section>
  );
}
